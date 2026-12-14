import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { RedemptionsService } from "../src/issuer/redemptions/redemptions.service";
import { asDependencies, BURN_TX, customer, IssuerMocks, issuerMocks, RESERVE, WALLET } from "./support/issuer";

describe("RedemptionsService", () => {
  let mocks: IssuerMocks;
  let service: RedemptionsService;

  beforeEach(async () => {
    mocks = issuerMocks();
    service = new RedemptionsService(...asDependencies(mocks));
    await service.onModuleInit();
  });

  const failedPayout = async () => {
    mocks.fineract.transfer.mockRejectedValueOnce(new Error("bank offline"));
    await expect(service.settle(BURN_TX, "BANK")).rejects.toThrow("bank offline");
    const [record] = await service.list();
    expect(record).toMatchObject({ status: "PAYOUT_FAILED", error: "bank offline" });
    mocks.fineract.transfer.mockClear();
    return record;
  };

  it("pays the holder from the reserve after verifying the burn", async () => {
    const redemption = await service.settle(BURN_TX, "BANK");
    expect(mocks.stablecoin.verifyRedemption).toHaveBeenCalledWith(BURN_TX);
    expect(redemption).toMatchObject({ status: "PAID", walletAddress: WALLET, amount: "5000.0", payoutTransferId: 501 });
    expect(mocks.fineract.transfer).toHaveBeenCalledWith(
      expect.objectContaining({
        fromClientId: RESERVE.clientId,
        fromAccountId: RESERVE.accountId,
        toClientId: customer.bankClientId,
        toAccountId: customer.bankAccountId,
        amount: "5000.0",
      })
    );
  });

  it("attests the lower reserve once the payout is done", async () => {
    const redemption = await service.settle(BURN_TX, "BANK");
    expect(mocks.attestation.tryAttest).toHaveBeenCalledTimes(1);
    expect(mocks.attestation.tryAttest).toHaveBeenCalledWith(`Payout of redemption ${redemption._id}`);
    expect(mocks.attestation.tryAttest.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.fineract.transfer.mock.invocationCallOrder[0]
    );
  });

  it("does not attest without a payout or after a failed payout", async () => {
    await failedPayout();
    await service.settle(`0x${"cd".repeat(32)}`, "NONE");
    expect(mocks.attestation.tryAttest).not.toHaveBeenCalled();
  });

  it("never offers a retry when only the record update fails after the bank paid", async () => {
    jest.spyOn(mocks.db.repository("redemptions"), "findOneAndUpdate").mockRejectedValueOnce(new Error("database offline"));
    await expect(service.settle(BURN_TX, "BANK")).rejects.toThrow("database offline");
    const [record] = await service.list();
    expect(record.status).toBe("BURN_VERIFIED");
    await expect(service.retry(record._id)).rejects.toThrow("nothing to retry");
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("completes without a payout when no bank settlement is requested", async () => {
    await expect(service.settle(BURN_TX, "NONE")).resolves.toMatchObject({ status: "COMPLETED" });
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
  });

  it("requires a bank payout when free issuance is disabled", async () => {
    mocks.config.allowFreeIssuance = false;
    await expect(service.settle(BURN_TX, "NONE")).rejects.toThrow(ForbiddenException);
  });

  it("records and pays nothing when the burn cannot be verified", async () => {
    mocks.stablecoin.verifyRedemption.mockRejectedValue(new BadRequestException("not a redemption"));
    await expect(service.settle(BURN_TX, "BANK")).rejects.toThrow("not a redemption");
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
    expect(await service.list()).toHaveLength(0);
  });

  it("returns the existing record when the same burn is replayed", async () => {
    const first = await service.settle(BURN_TX, "BANK");
    const second = await service.settle(BURN_TX, "BANK");
    expect(second).toEqual(first);
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("treats the same burn hash in different letter case as a replay", async () => {
    const first = await service.settle(BURN_TX, "BANK");
    const second = await service.settle(`0x${BURN_TX.slice(2).toUpperCase()}`, "BANK");
    expect(second._id).toBe(first._id);
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("pays once when the same burn is submitted twice at the same time", async () => {
    const results = await Promise.allSettled([service.settle(BURN_TX, "BANK"), service.settle(BURN_TX, "BANK")]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed payout and pays it on retry", async () => {
    const failed = await failedPayout();
    const retried = await service.retry(failed._id);
    expect(retried).toMatchObject({ _id: failed._id, status: "PAID", payoutTransferId: 501 });
    expect(retried.error).toBeUndefined();
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("can be retried again when the retry also fails", async () => {
    const failed = await failedPayout();
    mocks.fineract.transfer.mockRejectedValueOnce(new Error("still offline"));
    await expect(service.retry(failed._id)).rejects.toThrow("still offline");
    await expect(service.retry(failed._id)).resolves.toMatchObject({ status: "PAID" });
  });

  it("pays once when two retries run at the same time", async () => {
    const failed = await failedPayout();
    await Promise.allSettled([service.retry(failed._id), service.retry(failed._id)]);
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
    expect((await service.list())[0].status).toBe("PAID");
  });

  it("refuses to retry a paid or unknown redemption", async () => {
    const paid = await service.settle(BURN_TX, "BANK");
    await expect(service.retry(paid._id)).rejects.toThrow("Redemption is PAID, nothing to retry");
    await expect(service.retry("missing")).rejects.toThrow(NotFoundException);
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
  });

  it("passes unexpected storage errors through without paying", async () => {
    jest.spyOn(mocks.db.repository("redemptions"), "insertOne").mockRejectedValue(new Error("database offline"));
    await expect(service.settle(BURN_TX, "BANK")).rejects.toThrow("database offline");
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
  });
});

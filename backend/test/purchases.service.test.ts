import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { PurchaseInput, PurchasesService } from "../src/issuer/purchases/purchases.service";
import { asDependencies, customer, IssuerMocks, issuerMocks, RESERVE, WALLET } from "./support/issuer";

describe("PurchasesService", () => {
  let mocks: IssuerMocks;
  let service: PurchasesService;

  beforeEach(async () => {
    mocks = issuerMocks();
    service = new PurchasesService(...asDependencies(mocks));
    await service.onModuleInit();
  });

  const input = (changes: Partial<PurchaseInput> = {}): PurchaseInput => ({
    walletAddress: WALLET,
    amount: "25000",
    method: "BANK",
    requestedBy: "service",
    ...changes,
  });

  const onlyRecord = async () => {
    const records = await service.list();
    expect(records).toHaveLength(1);
    return records[0];
  };

  const expectNothingMoved = async () => {
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
    expect(mocks.stablecoin.mint).not.toHaveBeenCalled();
    expect(await service.list()).toHaveLength(0);
  };

  it("mints a free purchase without touching the bank", async () => {
    const purchase = await service.purchase(input({ method: "FREE", amount: "100.50" }));
    expect(purchase).toMatchObject({ status: "COMPLETED", method: "FREE", tokenUnits: "100500000", mintTxHash: "0xmint" });
    expect(mocks.stablecoin.mint).toHaveBeenCalledWith(WALLET, 100_500_000n, purchase.reference);
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
  });

  it("mints a free purchase for a wallet that is not a customer yet", async () => {
    mocks.customers.findByWallet.mockResolvedValue(null);
    await expect(service.purchase(input({ method: "FREE" }))).resolves.toMatchObject({ status: "COMPLETED", customerId: null });
  });

  it("moves fiat into the reserve before minting a bank purchase", async () => {
    const purchase = await service.purchase(input());
    expect(purchase).toMatchObject({ status: "COMPLETED", fiatTransferId: 501, mintTxHash: "0xmint" });
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(1);
    expect(mocks.fineract.transfer).toHaveBeenCalledWith(
      expect.objectContaining({
        fromClientId: customer.bankClientId,
        fromAccountId: customer.bankAccountId,
        toClientId: RESERVE.clientId,
        toAccountId: RESERVE.accountId,
        amount: "25000",
      })
    );
    expect(mocks.fineract.transfer.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.stablecoin.mint.mock.invocationCallOrder[0]
    );
  });

  it("attests the new reserve after the transfer and before the mint", async () => {
    const purchase = await service.purchase(input());
    expect(mocks.attestation.tryAttest).toHaveBeenCalledTimes(1);
    expect(mocks.attestation.tryAttest).toHaveBeenCalledWith(`Bank funded purchase ${purchase._id}`);
    const [transferred] = mocks.fineract.transfer.mock.invocationCallOrder;
    const [attested] = mocks.attestation.tryAttest.mock.invocationCallOrder;
    const [minted] = mocks.stablecoin.mint.mock.invocationCallOrder;
    expect(transferred).toBeLessThan(attested);
    expect(attested).toBeLessThan(minted);
  });

  it("does not attest when no fiat moved", async () => {
    await service.purchase(input({ method: "FREE" }));
    mocks.fineract.transfer.mockRejectedValue(new Error("Insufficient account balance"));
    await expect(service.purchase(input())).rejects.toThrow();
    expect(mocks.attestation.tryAttest).not.toHaveBeenCalled();
  });

  it("attests again after a refund so the chain does not keep the higher reserve", async () => {
    mocks.stablecoin.mint.mockRejectedValue(new Error("mint reverted"));
    await expect(service.purchase(input())).rejects.toThrow("mint reverted");
    const { _id } = await onlyRecord();
    expect(mocks.attestation.tryAttest).toHaveBeenLastCalledWith(`Refund of purchase ${_id}`);
    expect(mocks.attestation.tryAttest.mock.invocationCallOrder[1]).toBeGreaterThan(
      mocks.fineract.transfer.mock.invocationCallOrder[1]
    );
  });

  it("does not mint when the bank rejects the transfer", async () => {
    mocks.fineract.transfer.mockRejectedValue(new Error("Insufficient account balance"));
    await expect(service.purchase(input())).rejects.toThrow("Insufficient account balance");
    expect(mocks.stablecoin.mint).not.toHaveBeenCalled();
    expect(await onlyRecord()).toMatchObject({ status: "FAILED", error: "Insufficient account balance" });
  });

  it("refunds the investor and ends REVERSED when the mint fails after the transfer", async () => {
    mocks.stablecoin.mint.mockRejectedValue(new Error("mint reverted"));
    mocks.fineract.transfer.mockResolvedValueOnce(501).mockResolvedValueOnce(502);
    await expect(service.purchase(input())).rejects.toThrow("mint reverted");
    expect(mocks.fineract.transfer).toHaveBeenCalledTimes(2);
    expect(mocks.fineract.transfer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fromAccountId: RESERVE.accountId,
        toClientId: customer.bankClientId,
        toAccountId: customer.bankAccountId,
        amount: "25000",
      })
    );
    expect(await onlyRecord()).toMatchObject({
      status: "REVERSED",
      fiatTransferId: 501,
      reversalTransferId: 502,
      error: "mint reverted",
    });
  });

  it("ends FAILED with both errors when the refund also fails", async () => {
    mocks.stablecoin.mint.mockRejectedValue(new Error("mint reverted"));
    mocks.fineract.transfer.mockResolvedValueOnce(501).mockRejectedValueOnce(new Error("bank offline"));
    await expect(service.purchase(input())).rejects.toThrow("mint reverted");
    const record = await onlyRecord();
    expect(record).toMatchObject({ status: "FAILED", error: "mint reverted; refund failed: bank offline" });
    expect(record.reversalTransferId).toBeUndefined();
  });

  it("ends FAILED without a refund when a free mint fails", async () => {
    mocks.stablecoin.mint.mockRejectedValue(new Error("token paused"));
    await expect(service.purchase(input({ method: "FREE" }))).rejects.toThrow("token paused");
    expect(mocks.fineract.transfer).not.toHaveBeenCalled();
    expect(await onlyRecord()).toMatchObject({ status: "FAILED", error: "token paused" });
  });

  it("rejects a frozen wallet before any money moves", async () => {
    mocks.stablecoin.isFrozen.mockResolvedValue(true);
    await expect(service.purchase(input())).rejects.toThrow("Wallet is frozen by the issuer");
    await expectNothingMoved();
  });

  it("rejects free issuance when it is disabled but still allows bank purchases", async () => {
    mocks.config.allowFreeIssuance = false;
    await expect(service.purchase(input({ method: "FREE" }))).rejects.toThrow(ForbiddenException);
    await expectNothingMoved();
    await expect(service.purchase(input())).resolves.toMatchObject({ status: "COMPLETED" });
  });

  it("rejects suspended customers and bank purchases without a linked account", async () => {
    mocks.customers.findByWallet.mockResolvedValueOnce({ ...customer, status: "SUSPENDED" });
    await expect(service.purchase(input())).rejects.toThrow("Customer is suspended");
    mocks.customers.findByWallet.mockResolvedValueOnce(null);
    await expect(service.purchase(input())).rejects.toThrow("registered customer");
    await expectNothingMoved();
  });

  it.each(["0", "-5", "1.005", "1000000.01"])("rejects amount %p", async (amount) => {
    await expect(service.purchase(input({ amount }))).rejects.toThrow(BadRequestException);
    await expectNothingMoved();
  });
});

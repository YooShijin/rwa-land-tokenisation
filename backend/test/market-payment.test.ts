import { Contract, HDNodeWallet, JsonRpcProvider, verifyTypedData } from "ethers";
import { AssetsService } from "../src/platform/assets/assets.service";
import { CustodyService } from "../src/platform/custody/custody.service";
import { InvestorsService } from "../src/platform/investors/investors.service";
import { MarketService } from "../src/platform/market/market.service";
import { signPermit } from "../src/platform/market/permit";
import { PlatformConfig } from "../src/platform/platform.config";
import { PlatformUser, UsersService } from "../src/platform/users/users.service";
import { ChainService, KeyedQueue } from "../src/libs/blockchain";

const MNEMONIC = "test test test test test test test test test test test junk";
const TOKEN = `0x${"11".repeat(20)}`;
const MARKET = `0x${"22".repeat(20)}`;
const CHAIN_TIME = 1_900_000_000;
const PRICE = 1_000_000_000n;

const types = {
  Permit: ["owner:address", "spender:address", "value:uint256", "nonce:uint256", "deadline:uint256"].map((field) => {
    const [name, type] = field.split(":");
    return { name, type };
  }),
};
const domain = { name: "Digital US Dollar", version: "1", chainId: 31337, verifyingContract: TOKEN };

function investorWallet(): HDNodeWallet {
  const provider = { getBlock: jest.fn(async () => ({ timestamp: CHAIN_TIME })) } as unknown as JsonRpcProvider;
  return HDNodeWallet.fromPhrase(MNEMONIC).connect(provider);
}

describe("signPermit", () => {
  it("signs the EIP-2612 message with the current nonce and a deadline based on chain time", async () => {
    const signer = investorWallet();
    const token = { nonces: jest.fn(async () => 7n) } as unknown as Contract;
    const [deadline, v, r, s] = await signPermit(signer, {
      token,
      tokenName: "Digital US Dollar",
      tokenAddress: TOKEN,
      chainId: 31337,
      spender: MARKET,
      value: 2_000n,
    });
    expect(deadline).toBe(CHAIN_TIME + 1200);
    const message = { owner: signer.address, spender: MARKET, value: 2_000n, nonce: 7n, deadline };
    expect(verifyTypedData(domain, types, message, { v, r, s })).toBe(signer.address);
    expect(verifyTypedData(domain, types, { ...message, value: 2_001n }, { v, r, s })).not.toBe(signer.address);
    expect(verifyTypedData({ ...domain, chainId: 1 }, types, message, { v, r, s })).not.toBe(signer.address);
  });
});

describe("MarketService payments", () => {
  const user = { _id: "alice" } as PlatformUser;
  let signer: HDNodeWallet;
  let price: bigint;
  let nonce: bigint;
  let balance: bigint;
  let sent: string[];
  let marketplace: Record<string, jest.Mock>;
  let stablecoin: Record<string, jest.Mock>;
  let config: { usePermit: boolean };
  let service: MarketService;

  beforeEach(() => {
    signer = investorWallet();
    price = PRICE;
    nonce = 0n;
    balance = 50_000_000_000n;
    sent = [];
    config = { usePermit: true };
    const record = async () => undefined;
    const spend = async () => {
      nonce += 1n;
    };
    const item = async () => ({ active: true, pricePerUnit: price, tokenId: 1n });
    marketplace = {
      getOffering: jest.fn(item),
      getListing: jest.fn(item),
      getRedemption: jest.fn(item),
      buyPrimary: jest.fn(record),
      buyListing: jest.fn(record),
      openRedemption: jest.fn(record),
      redeem: jest.fn(record),
      buyPrimaryWithPermit: jest.fn(spend),
      buyListingWithPermit: jest.fn(spend),
      openRedemptionWithPermit: jest.fn(spend),
    };
    stablecoin = {
      balanceOf: jest.fn(async () => balance),
      nonces: jest.fn(async () => nonce),
      approve: jest.fn(record),
    };
    const queue = new KeyedQueue();
    const chain = {
      stablecoinDecimals: 6,
      stablecoinSymbol: "USDX",
      deployment: { chainId: 31337, stablecoin: { stablecoinName: "Digital US Dollar" } },
      address: (name: string) => (name === "Stablecoin" ? TOKEN : MARKET),
      contract: (name: string) => (name === "Stablecoin" ? stablecoin : marketplace),
      send: (_: unknown, label: string, build: () => Promise<unknown>) =>
        queue.run("alice", async () => {
          await build();
          sent.push(label);
          return { txHash: `0x${sent.length}`, blockNumber: 1, events: [{ event: "RedemptionOpened", args: { windowId: 3 } }] };
        }),
    };
    service = new MarketService(
      chain as unknown as ChainService,
      { signerFor: () => signer, firmSigner: signer } as unknown as CustodyService,
      { record: async () => ({}) } as unknown as AssetsService,
      { requireVerified: async () => user } as unknown as InvestorsService,
      {} as UsersService,
      config as PlatformConfig
    );
  });

  const signerOf = (call: unknown[], value: bigint, usedNonce: bigint) => {
    const [deadline, v, r, s] = call.slice(2) as [number, 27 | 28, string, string];
    const message = { owner: signer.address, spender: MARKET, value, nonce: usedNonce, deadline };
    return verifyTypedData(domain, types, message, { v, r, s });
  };

  it("buys from the firm in one transaction with a permit for the exact cost", async () => {
    const receipt = await service.buyPrimary(user, 4, 20);
    expect(sent).toEqual(["Primary purchase"]);
    expect(receipt).toMatchObject({ txHash: "0x1", totalAmount: "20000.0", settlement: "DVP", settlementMode: "PERMIT_DVP" });
    expect(receipt.approvalTxHash).toBeUndefined();
    const [call] = marketplace.buyPrimaryWithPermit.mock.calls;
    expect(call.slice(0, 2)).toEqual([4, 20]);
    expect(signerOf(call, 20_000_000_000n, 0n)).toBe(signer.address);
    expect(stablecoin.approve).not.toHaveBeenCalled();
  });

  it("buys a listing and funds a redemption window the same way", async () => {
    await expect(service.buyListing(user, 2, 6)).resolves.toMatchObject({ settlementMode: "PERMIT_DVP" });
    await expect(service.openRedemption(1, "1050", 10)).resolves.toEqual({
      windowId: 3,
      txHash: "0x2",
      approvalTxHash: undefined,
      settlementMode: "PERMIT_DVP",
    });
    expect(sent).toEqual(["Secondary purchase", "Open redemption window"]);
    expect(marketplace.openRedemptionWithPermit.mock.calls[0].slice(0, 3)).toEqual([1, 1_050_000_000n, 10]);
  });

  it("signs each of two simultaneous purchases with its own nonce", async () => {
    await Promise.all([service.buyPrimary(user, 4, 1), service.buyPrimary(user, 4, 2)]);
    const [first, second] = marketplace.buyPrimaryWithPermit.mock.calls;
    expect(signerOf(first, PRICE, 0n)).toBe(signer.address);
    expect(signerOf(second, PRICE * 2n, 1n)).toBe(signer.address);
  });

  it("falls back to a separate approval when permits are switched off", async () => {
    config.usePermit = false;
    await expect(service.buyPrimary(user, 4, 20)).resolves.toMatchObject({
      txHash: "0x2",
      approvalTxHash: "0x1",
      settlementMode: "APPROVE_DVP",
    });
    expect(sent).toEqual(["Stablecoin payment approval", "Primary purchase"]);
    expect(stablecoin.approve).toHaveBeenCalledWith(MARKET, 20_000_000_000n);
    expect(marketplace.buyPrimaryWithPermit).not.toHaveBeenCalled();
  });

  it("signs nothing for a free allocation", async () => {
    price = 0n;
    const receipt = await service.buyPrimary(user, 4, 20);
    expect(receipt).toMatchObject({ settlement: "FREE_TRANSFER", totalAmount: "0.0" });
    expect(receipt.settlementMode).toBeUndefined();
    expect(marketplace.buyPrimary).toHaveBeenCalledWith(4, 20);
    expect(stablecoin.nonces).not.toHaveBeenCalled();
  });

  it("sends nothing when the wallet cannot pay", async () => {
    balance = 1n;
    await expect(service.buyPrimary(user, 4, 20)).rejects.toThrow("Insufficient USDX: need 20000.0, wallet holds 0.000001");
    expect(sent).toEqual([]);
  });

  it("does not claim a permit when units are redeemed, because the holder pays nothing", async () => {
    const receipt = await service.redeem(user, 1, 4);
    expect(receipt).toMatchObject({ settlement: "DVP", totalAmount: "4000.0" });
    expect(receipt.settlementMode).toBeUndefined();
  });
});

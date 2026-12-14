import { BadRequestException } from "@nestjs/common";
import {
  fiatToTokenUnits,
  fromUnits,
  normaliseAmount,
  tokenUnitsToFiat,
  toUnits,
  toUnitsAllowZero,
} from "../src/libs/common/money";

describe("normaliseAmount", () => {
  it.each([
    ["10", "10"],
    [" 10.50 ", "10.50"],
    ["007.5", "7.5"],
    [12.25, "12.25"],
    ["0.01", "0.01"],
  ])("normalises %p to %p", (input, expected) => {
    expect(normaliseAmount(input, 2)).toBe(expected);
  });

  it.each(["", "abc", "1,000", "1.", ".5", "1e3", "+5", "0x10", NaN, Infinity, 1e21])("rejects malformed value %p", (input) => {
    expect(() => normaliseAmount(input, 2)).toThrow("must be a positive decimal number");
  });

  it.each(["-1", -1, "-0.5"])("rejects negative value %p", (input) => {
    expect(() => normaliseAmount(input, 2)).toThrow(BadRequestException);
  });

  it.each(["0", "0.00", "000", 0])("rejects zero value %p", (input) => {
    expect(() => normaliseAmount(input, 2)).toThrow("must be greater than zero");
  });

  it("enforces the decimals limit and names the field", () => {
    expect(() => normaliseAmount("1.234", 2, "price")).toThrow("price supports at most 2 decimal places");
    expect(normaliseAmount("1.234567", 6)).toBe("1.234567");
  });
});

describe("token unit conversion", () => {
  it("converts decimal amounts to integer units and back", () => {
    expect(toUnits("1.5", 6)).toBe(1_500_000n);
    expect(fromUnits(1_500_000n, 6)).toBe("1.5");
  });

  it("keeps precision above the safe integer range", () => {
    expect(toUnits("9007199254740993.000001", 6)).toBe(9_007_199_254_740_993_000_001n);
  });

  it("allows zero only where a free price is valid", () => {
    expect(toUnitsAllowZero("0", 6)).toBe(0n);
    expect(toUnitsAllowZero("0.00", 6)).toBe(0n);
    expect(toUnitsAllowZero("2", 6)).toBe(2_000_000n);
    expect(() => toUnits("0", 6)).toThrow("must be greater than zero");
    expect(() => toUnitsAllowZero("-1", 6)).toThrow(BadRequestException);
  });
});

describe("fiat conversion", () => {
  it("converts fiat to token units with at most two decimals", () => {
    expect(fiatToTokenUnits("25000.75", 6)).toBe(25_000_750_000n);
    expect(() => fiatToTokenUnits("1.001", 6)).toThrow("at most 2 decimal places");
  });

  it("converts whole cents back to fiat", () => {
    expect(tokenUnitsToFiat(5_000_000_000n, 6)).toBe("5000.0");
    expect(tokenUnitsToFiat(10_000n, 6)).toBe("0.01");
  });

  it.each([1n, 9_999n, 1_000_001n])("rejects %p units because it holds a fraction of a cent", (units) => {
    expect(() => tokenUnitsToFiat(units, 6)).toThrow("whole cents");
  });
});

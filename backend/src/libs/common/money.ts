import { BadRequestException } from "@nestjs/common";
import { formatUnits, parseUnits } from "ethers";

const DECIMAL = /^\d+(\.\d+)?$/;

export function normaliseAmount(value: string | number, maxDecimals: number, field = "amount"): string {
  const text = typeof value === "number" ? value.toString() : String(value).trim();
  if (!DECIMAL.test(text)) throw new BadRequestException(`${field} must be a positive decimal number`);
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > maxDecimals) {
    throw new BadRequestException(`${field} supports at most ${maxDecimals} decimal places`);
  }
  if (/^0*$/.test(whole) && /^0*$/.test(fraction)) throw new BadRequestException(`${field} must be greater than zero`);
  return fraction ? `${BigInt(whole)}.${fraction}` : `${BigInt(whole)}`;
}

export function toUnits(value: string | number, decimals: number, field = "amount"): bigint {
  return parseUnits(normaliseAmount(value, decimals, field), decimals);
}

export function toUnitsAllowZero(value: string | number, decimals: number, field = "amount"): bigint {
  const text = String(value).trim();
  if (/^0+(\.0+)?$/.test(text)) return 0n;
  return toUnits(text, decimals, field);
}

export function fromUnits(value: bigint, decimals: number): string {
  return formatUnits(value, decimals);
}

export function fiatToTokenUnits(fiat: string, decimals: number): bigint {
  return parseUnits(normaliseAmount(fiat, 2), decimals);
}

export function tokenUnitsToFiat(units: bigint, decimals: number): string {
  const fiatCents = (units * 100n) / 10n ** BigInt(decimals);
  const remainder = (units * 100n) % 10n ** BigInt(decimals);
  if (remainder !== 0n) throw new BadRequestException("Amount must be expressible in whole cents for fiat settlement");
  return formatUnits(fiatCents, 2);
}

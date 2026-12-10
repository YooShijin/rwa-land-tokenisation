import { existsSync } from "fs";
import { resolve } from "path";

export const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..");

export function loadEnvFile(): void {
  const candidates = [process.env.ENV_FILE, resolve(REPO_ROOT, ".env")].filter(Boolean) as string[];
  for (const file of candidates) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return;
    }
  }
}

export function env(name: string, fallback?: string): string {
  const value = process.env[name];
  if (value !== undefined && value !== "") return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

export function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) throw new Error(`Environment variable ${name} must be an integer`);
  return parsed;
}

export function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

export function repoPath(...segments: string[]): string {
  return resolve(REPO_ROOT, ...segments);
}

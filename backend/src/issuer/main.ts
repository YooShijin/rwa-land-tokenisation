import "reflect-metadata";
import { loadEnvFile } from "../libs/config/env";

async function main() {
  loadEnvFile();
  const { createApp } = await import("../libs/common/bootstrap");
  const { IssuerModule } = await import("./issuer.module");
  const { IssuerConfig } = await import("./issuer.config");
  const config = new IssuerConfig();
  await createApp(IssuerModule, {
    name: "Stablecoin Issuer API",
    description: "Issue, redeem and regulate the USD backed stablecoin. Fiat settlement runs through Apache Fineract.",
    port: config.port,
    staticDir: config.staticDir,
  });
}

void main();

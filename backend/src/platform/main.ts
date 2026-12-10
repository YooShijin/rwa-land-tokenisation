import "reflect-metadata";
import { loadEnvFile } from "../libs/config/env";

async function main() {
  loadEnvFile();
  const { createApp } = await import("../libs/common/bootstrap");
  const { PlatformModule } = await import("./platform.module");
  const { PlatformConfig } = await import("./platform.config");
  const config = new PlatformConfig();
  await createApp(PlatformModule, {
    name: "Land Tokenisation Platform API",
    description: "Tokenise land parcels, run primary offerings, secondary trading and DvP redemptions.",
    port: config.port,
    staticDir: config.staticDir,
  });
}

void main();

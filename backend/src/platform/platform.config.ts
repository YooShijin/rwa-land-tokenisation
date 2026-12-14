import { env, envBool, envInt, repoPath } from "../libs/config/env";

export class PlatformConfig {
  readonly port = envInt("PLATFORM_PORT", 4000);
  readonly jwtSecret = env("PLATFORM_JWT_SECRET", "platform-dev-secret-change-me");
  readonly issuerApiUrl = env("ISSUER_API_URL", "http://localhost:4100/api");
  readonly issuerServiceApiKey = env("ISSUER_SERVICE_API_KEY", "platform-to-issuer-dev-key");
  readonly platformKeyIndex = envInt("PLATFORM_KEY_INDEX", 0);
  readonly firmKeyIndex = envInt("FIRM_KEY_INDEX", 1);
  readonly investorKeyOffset = envInt("INVESTOR_KEY_OFFSET", 100);
  readonly gasTopUpEth = env("GAS_TOP_UP_ETH", "1");
  readonly usePermit = envBool("USE_PERMIT", true);
  readonly firmUsername = env("FIRM_ADMIN_USERNAME", "firm.admin");
  readonly firmPassword = env("FIRM_ADMIN_PASSWORD", "firm123");
  readonly firmName = env("FIRM_NAME", "Horizon Land & Realty");
  readonly publicBaseUrl = env("PLATFORM_PUBLIC_URL", "http://localhost:4000");
  readonly bankProductName = env("FINERACT_PRODUCT_NAME", "Digital Asset Settlement Account");
  readonly bankProductShortName = env("FINERACT_PRODUCT_SHORT_NAME", "DASA");
  readonly cashPaymentTypeName = env("FINERACT_CASH_PAYMENT_TYPE", "Cash Deposit");
  readonly staticDir = env("PLATFORM_WEB_DIST", repoPath("apps", "platform-web", "dist"));
  readonly indexerIntervalMs = envInt("INDEXER_INTERVAL_MS", 2000);
}

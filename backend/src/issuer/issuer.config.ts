import { env, envBool, envInt, repoPath } from "../libs/config/env";

export class IssuerConfig {
  readonly port = envInt("ISSUER_PORT", 4100);
  readonly jwtSecret = env("ISSUER_JWT_SECRET", "issuer-dev-secret-change-me");
  readonly serviceApiKey = env("ISSUER_SERVICE_API_KEY", "platform-to-issuer-dev-key");
  readonly signerPrivateKey = process.env.ISSUER_PRIVATE_KEY;
  readonly signerIndex = envInt("ISSUER_KEY_INDEX", 2);
  readonly allowFreeIssuance = envBool("ALLOW_FREE_ISSUANCE", true);
  readonly maxPurchaseAmount = Number(env("MAX_PURCHASE_AMOUNT", "1000000"));
  readonly adminUsername = env("ISSUER_ADMIN_USERNAME", "issuer.admin");
  readonly adminPassword = env("ISSUER_ADMIN_PASSWORD", "issuer123");
  readonly reserveExternalId = env("ISSUER_RESERVE_EXTERNAL_ID", "STABLECOIN-ISSUER-RESERVE");
  readonly reserveAttestationIntervalMs = envInt("RESERVE_ATTESTATION_INTERVAL_MS", 60000);
  readonly bankProductName = env("FINERACT_PRODUCT_NAME", "Digital Asset Settlement Account");
  readonly bankProductShortName = env("FINERACT_PRODUCT_SHORT_NAME", "DASA");
  readonly paymentTypeName = env("FINERACT_PAYMENT_TYPE", "Stablecoin Settlement");
  readonly staticDir = env("ISSUER_WEB_DIST", repoPath("apps", "issuer-web", "dist"));
  readonly indexerIntervalMs = envInt("INDEXER_INTERVAL_MS", 2000);
}

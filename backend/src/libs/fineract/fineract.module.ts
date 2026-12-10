import { DynamicModule, Global, Module } from "@nestjs/common";
import { env, envBool } from "../config/env";
import { FineractClient } from "./fineract.client";

@Global()
@Module({})
export class FineractModule {
  static forRoot(): DynamicModule {
    return {
      module: FineractModule,
      providers: [
        {
          provide: FineractClient,
          useFactory: () =>
            new FineractClient({
              baseUrl: env("FINERACT_URL", "https://localhost:8443/fineract-provider/api/v1"),
              tenantId: env("FINERACT_TENANT", "default"),
              username: env("FINERACT_USERNAME", "mifos"),
              password: env("FINERACT_PASSWORD", "password"),
              timezone: env("FINERACT_TIMEZONE", "Asia/Kolkata"),
              currency: env("FIAT_CURRENCY", "USD"),
              allowSelfSignedTls: envBool("FINERACT_ALLOW_SELF_SIGNED", true),
            }),
        },
      ],
      exports: [FineractClient],
    };
  }
}

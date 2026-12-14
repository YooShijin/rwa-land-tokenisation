import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { AUTH_OPTIONS, AuthGuard } from "../libs/auth/auth";
import { BlockchainModule } from "../libs/blockchain";
import { DatabaseModule } from "../libs/database";
import { env } from "../libs/config/env";
import { FineractModule } from "../libs/fineract";
import { IssuerAuthController } from "./auth/auth.controller";
import { IssuerAuthService } from "./auth/auth.service";
import { ComplianceController } from "./compliance/compliance.controller";
import { ComplianceService } from "./compliance/compliance.service";
import { CustomersController } from "./customers/customers.controller";
import { CustomersService } from "./customers/customers.service";
import { IssuerConfig } from "./issuer.config";
import { OverviewController } from "./overview/overview.controller";
import { PurchasesController } from "./purchases/purchases.controller";
import { PurchasesService } from "./purchases/purchases.service";
import { RedemptionsController } from "./redemptions/redemptions.controller";
import { RedemptionsService } from "./redemptions/redemptions.service";
import { ReserveAttestationController } from "./reserve-attestation/reserve-attestation.controller";
import { ReserveAttestationService } from "./reserve-attestation/reserve-attestation.service";
import { ReserveController } from "./reserve/reserve.controller";
import { ReserveService } from "./reserve/reserve.service";
import { StablecoinService } from "./token/stablecoin.service";

const config = new IssuerConfig();

@Module({
  imports: [
    DatabaseModule.forRoot(env("ISSUER_DB_NAME", "stablecoin_issuer")),
    BlockchainModule.forRoot(),
    FineractModule.forRoot(),
    JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: "12h" } }),
  ],
  controllers: [
    IssuerAuthController,
    OverviewController,
    CustomersController,
    PurchasesController,
    RedemptionsController,
    ComplianceController,
    ReserveController,
    ReserveAttestationController,
  ],
  providers: [
    { provide: IssuerConfig, useValue: config },
    { provide: AUTH_OPTIONS, useValue: { serviceApiKey: config.serviceApiKey } },
    { provide: APP_GUARD, useClass: AuthGuard },
    IssuerAuthService,
    StablecoinService,
    ReserveService,
    CustomersService,
    PurchasesService,
    RedemptionsService,
    ComplianceService,
    ReserveAttestationService,
  ],
})
export class IssuerModule {}

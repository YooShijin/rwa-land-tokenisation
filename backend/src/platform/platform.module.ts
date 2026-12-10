import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { AUTH_OPTIONS, AuthGuard } from "../libs/auth/auth";
import { BlockchainModule } from "../libs/blockchain";
import { env } from "../libs/config/env";
import { DatabaseModule } from "../libs/database";
import { FineractModule } from "../libs/fineract";
import { AssetsController } from "./assets/assets.controller";
import { AssetsService } from "./assets/assets.service";
import { BankingService } from "./banking/banking.service";
import { CustodyService } from "./custody/custody.service";
import { AuthController, InvestorsController } from "./investors/investors.controller";
import { InvestorsService } from "./investors/investors.service";
import { IssuerClient } from "./issuer-client/issuer.client";
import { PlatformConfig } from "./platform.config";
import { UsersService } from "./users/users.service";

const config = new PlatformConfig();

@Module({
  imports: [
    DatabaseModule.forRoot(env("PLATFORM_DB_NAME", "rwa_platform")),
    BlockchainModule.forRoot(),
    FineractModule.forRoot(),
    JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: "12h" } }),
  ],
  controllers: [AuthController, InvestorsController, AssetsController],
  providers: [
    { provide: PlatformConfig, useValue: config },
    { provide: AUTH_OPTIONS, useValue: {} },
    { provide: APP_GUARD, useClass: AuthGuard },
    UsersService,
    CustodyService,
    BankingService,
    IssuerClient,
    InvestorsService,
    AssetsService,
  ],
})
export class PlatformModule {}

import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { IsEthereumAddress, IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { AuthUser, CurrentUser, Roles, SERVICE_ROLE } from "../../libs/auth/auth";
import { PurchaseMethod, PurchasesService } from "./purchases.service";

const AMOUNT = /^\d+(\.\d{1,2})?$/;

class PurchaseDto {
  @IsEthereumAddress()
  walletAddress: string;

  @Matches(AMOUNT, { message: "amount must be a positive number with up to 2 decimals" })
  amount: string;

  @IsIn(["FREE", "BANK"])
  method: PurchaseMethod;
}

class ManualMintDto {
  @IsEthereumAddress()
  walletAddress: string;

  @Matches(AMOUNT, { message: "amount must be a positive number with up to 2 decimals" })
  amount: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

@ApiTags("purchases")
@ApiBearerAuth()
@ApiSecurity("service-key")
@Controller()
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Roles(SERVICE_ROLE, "ISSUER_ADMIN")
  @Post("purchases")
  purchase(@Body() body: PurchaseDto, @CurrentUser() user: AuthUser) {
    return this.purchases.purchase({ ...body, requestedBy: user.username });
  }

  @Roles("ISSUER_ADMIN", SERVICE_ROLE)
  @Get("purchases")
  list(@Query("walletAddress") walletAddress?: string) {
    return this.purchases.list(walletAddress ? { walletAddress } : {});
  }

  @Roles("ISSUER_ADMIN")
  @Post("treasury/mint")
  manualMint(@Body() body: ManualMintDto, @CurrentUser() user: AuthUser) {
    return this.purchases.purchase({ ...body, method: "FREE", requestedBy: user.username });
  }
}

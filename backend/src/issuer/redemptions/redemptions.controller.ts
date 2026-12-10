import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { IsIn, Matches } from "class-validator";
import { Roles, SERVICE_ROLE } from "../../libs/auth/auth";
import { PayoutMethod, RedemptionsService } from "./redemptions.service";

class RedemptionDto {
  @Matches(/^0x[0-9a-fA-F]{64}$/, { message: "txHash must be a transaction hash" })
  txHash: string;

  @IsIn(["NONE", "BANK"])
  method: PayoutMethod;
}

@ApiTags("redemptions")
@ApiBearerAuth()
@ApiSecurity("service-key")
@Controller("redemptions")
export class RedemptionsController {
  constructor(private readonly redemptions: RedemptionsService) {}

  @Roles(SERVICE_ROLE, "ISSUER_ADMIN")
  @Post()
  settle(@Body() body: RedemptionDto) {
    return this.redemptions.settle(body.txHash, body.method);
  }

  @Roles("ISSUER_ADMIN", SERVICE_ROLE)
  @Get()
  list(@Query("walletAddress") walletAddress?: string) {
    return this.redemptions.list(walletAddress ? { walletAddress } : {});
  }

  @Roles("ISSUER_ADMIN")
  @Post(":id/retry")
  retry(@Param("id") id: string) {
    return this.redemptions.retry(id);
  }
}

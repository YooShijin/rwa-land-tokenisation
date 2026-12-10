import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsEthereumAddress, IsString, MaxLength, MinLength } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "../../libs/auth/auth";
import { ComplianceService } from "./compliance.service";

class ReasonDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason: string;
}

class AccountActionDto extends ReasonDto {
  @IsEthereumAddress()
  walletAddress: string;
}

@ApiTags("compliance")
@ApiBearerAuth()
@Roles("ISSUER_ADMIN")
@Controller("compliance")
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get("actions")
  list() {
    return this.compliance.list();
  }

  @Post("freeze")
  freeze(@Body() body: AccountActionDto, @CurrentUser() user: AuthUser) {
    return this.compliance.execute("FREEZE", user.username, body.reason, body.walletAddress);
  }

  @Post("unfreeze")
  unfreeze(@Body() body: AccountActionDto, @CurrentUser() user: AuthUser) {
    return this.compliance.execute("UNFREEZE", user.username, body.reason, body.walletAddress);
  }

  @Post("wipe")
  wipe(@Body() body: AccountActionDto, @CurrentUser() user: AuthUser) {
    return this.compliance.execute("WIPE", user.username, body.reason, body.walletAddress);
  }

  @Post("pause")
  pause(@Body() body: ReasonDto, @CurrentUser() user: AuthUser) {
    return this.compliance.execute("PAUSE", user.username, body.reason);
  }

  @Post("unpause")
  unpause(@Body() body: ReasonDto, @CurrentUser() user: AuthUser) {
    return this.compliance.execute("UNPAUSE", user.username, body.reason);
  }
}

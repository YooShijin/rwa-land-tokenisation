import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "../../libs/auth/auth";
import { ReserveAttestationService } from "./reserve-attestation.service";

class AttestDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason: string;
}

class EnforcementDto {
  @IsBoolean()
  enforced: boolean;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason?: string;
}

@ApiTags("reserve")
@ApiBearerAuth()
@Roles("ISSUER_ADMIN")
@Controller("reserve")
export class ReserveAttestationController {
  constructor(private readonly attestation: ReserveAttestationService) {}

  @Get("attestations")
  attestations() {
    return this.attestation.listAttestations();
  }

  @Get("reconciliations")
  reconciliations() {
    return this.attestation.listReconciliations();
  }

  @Post("attest")
  attest(@Body() body: AttestDto) {
    return this.attestation.attestNow(body.reason);
  }

  @Post("enforcement")
  enforcement(@Body() body: EnforcementDto, @CurrentUser() user: AuthUser) {
    const reason = body.reason ?? (body.enforced ? "Reserve limit switched on" : "Reserve limit switched off");
    return this.attestation.setEnforcement(body.enforced, user.username, reason);
  }
}

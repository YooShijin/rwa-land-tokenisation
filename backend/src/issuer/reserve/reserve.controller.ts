import { Controller, Get } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Roles } from "../../libs/auth/auth";
import { ReserveService } from "./reserve.service";

@ApiTags("reserve")
@ApiBearerAuth()
@Roles("ISSUER_ADMIN")
@Controller("reserve")
export class ReserveController {
  constructor(private readonly reserve: ReserveService) {}

  @Get()
  details() {
    return this.reserve.details();
  }
}

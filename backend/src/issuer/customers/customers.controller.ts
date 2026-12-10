import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiSecurity, ApiTags } from "@nestjs/swagger";
import { IsEthereumAddress, IsInt, IsPositive, IsString, MinLength } from "class-validator";
import { Roles, SERVICE_ROLE } from "../../libs/auth/auth";
import { CustomersService } from "./customers.service";

class RegisterCustomerDto {
  @IsString()
  @MinLength(1)
  externalRef: string;

  @IsString()
  @MinLength(1)
  name: string;

  @IsEthereumAddress()
  walletAddress: string;

  @IsInt()
  @IsPositive()
  bankClientId: number;

  @IsInt()
  @IsPositive()
  bankAccountId: number;
}

@ApiTags("customers")
@ApiBearerAuth()
@ApiSecurity("service-key")
@Controller("customers")
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Roles(SERVICE_ROLE, "ISSUER_ADMIN")
  @Post()
  register(@Body() body: RegisterCustomerDto) {
    return this.customers.register(body);
  }

  @Roles("ISSUER_ADMIN")
  @Get()
  list() {
    return this.customers.list();
  }

  @Roles(SERVICE_ROLE, "ISSUER_ADMIN")
  @Get("wallet/:address")
  byWallet(@Param("address") address: string) {
    return this.customers.byWallet(address);
  }
}

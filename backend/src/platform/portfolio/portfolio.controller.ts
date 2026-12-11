import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsIn, Matches } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "../../libs/auth/auth";
import { UsersService } from "../users/users.service";
import { FundingMethod, PayoutMethod, PortfolioService } from "./portfolio.service";

const FIAT = /^\d+(\.\d{1,2})?$/;

class AmountDto {
  @Matches(FIAT, { message: "amount must be a positive amount with up to 2 decimals" })
  amount: string;
}

class BuyStablecoinDto extends AmountDto {
  @IsIn(["FREE", "BANK"])
  method: FundingMethod;
}

class SellStablecoinDto extends AmountDto {
  @IsIn(["NONE", "BANK"])
  method: PayoutMethod;
}

@ApiTags("portfolio")
@ApiBearerAuth()
@Controller()
export class PortfolioController {
  constructor(
    private readonly portfolio: PortfolioService,
    private readonly users: UsersService
  ) {}

  @Get("portfolio")
  async get(@CurrentUser() user: AuthUser) {
    return this.portfolio.portfolio(await this.users.byId(user.sub));
  }

  @Roles("INVESTOR")
  @Post("wallet/stablecoin/buy")
  async buy(@Body() body: BuyStablecoinDto, @CurrentUser() user: AuthUser) {
    return this.portfolio.buyStablecoin(await this.users.byId(user.sub), body.amount, body.method);
  }

  @Roles("INVESTOR")
  @Post("wallet/stablecoin/sell")
  async sell(@Body() body: SellStablecoinDto, @CurrentUser() user: AuthUser) {
    return this.portfolio.sellStablecoin(await this.users.byId(user.sub), body.amount, body.method);
  }

  @Roles("INVESTOR")
  @Get("wallet/stablecoin/history")
  async history(@CurrentUser() user: AuthUser) {
    return this.portfolio.stablecoinHistory(await this.users.byId(user.sub));
  }

  @Roles("INVESTOR")
  @Post("bank/deposit")
  async deposit(@Body() body: AmountDto, @CurrentUser() user: AuthUser) {
    return this.portfolio.bankDeposit(await this.users.byId(user.sub), body.amount);
  }

  @Roles("INVESTOR")
  @Get("bank/statement")
  async statement(@CurrentUser() user: AuthUser) {
    return this.portfolio.bankStatement(await this.users.byId(user.sub));
  }
}

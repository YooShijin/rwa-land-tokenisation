import { Body, Controller, Get, Param, ParseIntPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsInt, Matches, Min } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "../../libs/auth/auth";
import { UsersService } from "../users/users.service";
import { MarketService } from "./market.service";

const PRICE = /^\d+(\.\d{1,6})?$/;

class UnitsDto {
  @IsInt()
  @Min(1)
  units: number;
}

class OfferingDto extends UnitsDto {
  @IsInt()
  @Min(1)
  tokenId: number;

  @Matches(PRICE, { message: "pricePerUnit must be zero or a positive amount" })
  pricePerUnit: string;
}

class RedemptionWindowDto {
  @IsInt()
  @Min(1)
  tokenId: number;

  @Matches(PRICE, { message: "pricePerUnit must be zero or a positive amount" })
  pricePerUnit: string;

  @IsInt()
  @Min(1)
  maxUnits: number;
}

@ApiTags("market")
@ApiBearerAuth()
@Controller("market")
export class MarketController {
  constructor(
    private readonly market: MarketService,
    private readonly users: UsersService
  ) {}

  @Get("offerings")
  offerings() {
    return this.market.offerings();
  }

  @Roles("FIRM_ADMIN")
  @Post("offerings")
  createOffering(@Body() body: OfferingDto) {
    return this.market.createOffering(body.tokenId, body.units, body.pricePerUnit);
  }

  @Roles("FIRM_ADMIN")
  @Post("offerings/:id/close")
  closeOffering(@Param("id", ParseIntPipe) id: number) {
    return this.market.closeOffering(id);
  }

  @Roles("INVESTOR")
  @Post("offerings/:id/buy")
  async buyPrimary(@Param("id", ParseIntPipe) id: number, @Body() body: UnitsDto, @CurrentUser() user: AuthUser) {
    return this.market.buyPrimary(await this.users.byId(user.sub), id, body.units);
  }

  @Get("listings")
  listings() {
    return this.market.listings();
  }

  @Roles("INVESTOR")
  @Post("listings")
  async createListing(@Body() body: OfferingDto, @CurrentUser() user: AuthUser) {
    return this.market.createListing(await this.users.byId(user.sub), body.tokenId, body.units, body.pricePerUnit);
  }

  @Roles("INVESTOR")
  @Post("listings/:id/buy")
  async buyListing(@Param("id", ParseIntPipe) id: number, @Body() body: UnitsDto, @CurrentUser() user: AuthUser) {
    return this.market.buyListing(await this.users.byId(user.sub), id, body.units);
  }

  @Roles("INVESTOR")
  @Post("listings/:id/cancel")
  async cancelListing(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.market.cancelListing(await this.users.byId(user.sub), id);
  }

  @Get("redemptions")
  redemptions() {
    return this.market.redemptionWindows();
  }

  @Roles("FIRM_ADMIN")
  @Post("redemptions")
  openRedemption(@Body() body: RedemptionWindowDto) {
    return this.market.openRedemption(body.tokenId, body.pricePerUnit, body.maxUnits);
  }

  @Roles("FIRM_ADMIN")
  @Post("redemptions/:id/close")
  closeRedemption(@Param("id", ParseIntPipe) id: number) {
    return this.market.closeRedemption(id);
  }

  @Roles("INVESTOR")
  @Post("redemptions/:id/redeem")
  async redeem(@Param("id", ParseIntPipe) id: number, @Body() body: UnitsDto, @CurrentUser() user: AuthUser) {
    return this.market.redeem(await this.users.byId(user.sub), id, body.units);
  }
}

import { Body, Controller, Get, Param, ParseIntPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, IsUrl, Matches, Max, MaxLength, Min, MinLength } from "class-validator";
import { Public, Roles } from "../../libs/auth/auth";
import { AssetsService } from "./assets.service";

class IssueAssetDto {
  @Matches(/^[A-Za-z0-9-]{3,40}$/, { message: "parcelId must be 3 to 40 letters, digits or dashes" })
  parcelId: string;

  @IsString()
  @MinLength(3)
  @MaxLength(80)
  name: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  location: string;

  @IsInt()
  @Min(1)
  areaSqm: number;

  @Matches(/^\d+(\.\d{1,2})?$/, { message: "valuation must be a positive amount" })
  valuation: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  totalUnits: number;

  @IsString()
  @MaxLength(1000)
  description: string;

  @IsOptional()
  @IsUrl()
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  titleDeedReference?: string;
}

@ApiTags("assets")
@Controller("assets")
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @ApiBearerAuth()
  @Roles("FIRM_ADMIN")
  @Post()
  issue(@Body() body: IssueAssetDto) {
    return this.assets.issue(body);
  }

  @ApiBearerAuth()
  @Get()
  list() {
    return this.assets.list();
  }

  @Public()
  @Get("metadata/:parcelId")
  metadata(@Param("parcelId") parcelId: string) {
    return this.assets.metadata(parcelId);
  }

  @ApiBearerAuth()
  @Get(":tokenId")
  detail(@Param("tokenId", ParseIntPipe) tokenId: number) {
    return this.assets.detail(tokenId);
  }
}

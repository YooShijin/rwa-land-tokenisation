import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, Length, Matches, MinLength } from "class-validator";
import { AuthUser, CurrentUser, Public, Roles } from "../../libs/auth/auth";
import { UsersService, toPublicUser } from "../users/users.service";
import { InvestorsService } from "./investors.service";

class LoginDto {
  @IsString()
  username: string;

  @IsString()
  password: string;
}

class RegisterDto {
  @Matches(/^[a-z0-9._]{3,32}$/, { message: "username must be 3 to 32 lowercase letters, digits, dots or underscores" })
  username: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsString()
  @MinLength(3)
  fullName: string;

  @IsString()
  @Length(2, 2)
  country: string;
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly investors: InvestorsService
  ) {}

  @Public()
  @Post("login")
  login(@Body() body: LoginDto) {
    return this.users.login(body.username, body.password);
  }

  @Public()
  @Post("register")
  register(@Body() body: RegisterDto) {
    return this.investors.register(body);
  }

  @ApiBearerAuth()
  @Get("me")
  async me(@CurrentUser() user: AuthUser) {
    return toPublicUser(await this.users.byId(user.sub));
  }
}

@ApiTags("investors")
@ApiBearerAuth()
@Roles("FIRM_ADMIN")
@Controller("investors")
export class InvestorsController {
  constructor(private readonly investors: InvestorsService) {}

  @Get()
  list() {
    return this.investors.list();
  }

  @Post(":id/approve")
  approve(@Param("id") id: string) {
    return this.investors.approve(id);
  }
}

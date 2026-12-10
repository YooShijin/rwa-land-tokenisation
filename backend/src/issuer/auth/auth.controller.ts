import { Body, Controller, Get, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { AuthUser, CurrentUser, Public } from "../../libs/auth/auth";
import { IssuerAuthService } from "./auth.service";

class LoginDto {
  @IsString()
  username: string;

  @IsString()
  @MinLength(3)
  password: string;
}

@ApiTags("auth")
@Controller("auth")
export class IssuerAuthController {
  constructor(private readonly auth: IssuerAuthService) {}

  @Public()
  @Post("login")
  login(@Body() body: LoginDto) {
    return this.auth.login(body.username, body.password);
  }

  @Get("me")
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}

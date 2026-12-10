import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { timingSafeEqual } from "crypto";

export interface AuthUser {
  sub: string;
  username: string;
  role: string;
}

export interface AuthOptions {
  serviceApiKey?: string;
}

export const AUTH_OPTIONS = Symbol("AUTH_OPTIONS");
export const SERVICE_ROLE = "SERVICE";
const ROLES_KEY = "roles";
const PUBLIC_KEY = "public";

export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
export const Public = () => SetMetadata(PUBLIC_KEY, true);
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => context.switchToHttp().getRequest().user
);

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers["x-api-key"];
    let user: AuthUser | undefined;

    if (typeof apiKey === "string" && this.options.serviceApiKey && safeEqual(apiKey, this.options.serviceApiKey)) {
      user = { sub: "service", username: "service", role: SERVICE_ROLE };
    } else {
      const header: string | undefined = request.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
      if (!token) throw new UnauthorizedException("Missing bearer token");
      try {
        user = await this.jwt.verifyAsync<AuthUser>(token);
      } catch {
        throw new UnauthorizedException("Invalid or expired token");
      }
    }

    request.user = user;
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets);
    if (roles && roles.length > 0 && !roles.includes(user!.role)) {
      throw new ForbiddenException(`This action requires one of the roles: ${roles.join(", ")}`);
    }
    return true;
  }
}

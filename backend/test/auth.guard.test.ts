import { ExecutionContext, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { AuthGuard, Public, Roles, SERVICE_ROLE } from "../src/libs/auth/auth";

const API_KEY = "service-key-for-tests";

class OpenController {
  @Public()
  open() {}

  anyUser() {}

  @Roles("FIRM_ADMIN")
  firmOnly() {}

  @Roles(SERVICE_ROLE)
  serviceOnly() {}
}

@Roles("ISSUER_ADMIN")
class IssuerController {
  inherited() {}
}

describe("AuthGuard", () => {
  const jwt = new JwtService({ secret: "test-secret" });
  const guard = new AuthGuard(jwt, new Reflector(), { serviceApiKey: API_KEY });
  const routes = OpenController.prototype;

  const request = (headers: Record<string, string> = {}) => ({ headers, user: undefined as unknown });
  const context = (target: object, handler: () => void, req: object) =>
    ({
      getHandler: () => handler,
      getClass: () => target,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as unknown as ExecutionContext;
  const bearer = (role: string) => ({
    authorization: `Bearer ${jwt.sign({ sub: "user-1", username: "alice", role })}`,
  });

  it("lets anyone use a public route", async () => {
    await expect(guard.canActivate(context(OpenController, routes.open, request()))).resolves.toBe(true);
  });

  it.each([{}, { authorization: "Basic abc" }])("rejects a request without a bearer token: %p", async (headers) => {
    await expect(
      guard.canActivate(context(OpenController, routes.anyUser, request(headers as Record<string, string>)))
    ).rejects.toThrow("Missing bearer token");
  });

  it("rejects malformed, foreign and expired tokens", async () => {
    const claims = { sub: "user-1", username: "alice", role: "FIRM_ADMIN" };
    const tokens = [
      "not-a-token",
      new JwtService({ secret: "other-secret" }).sign(claims),
      jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 60 }),
    ];
    for (const token of tokens) {
      const req = request({ authorization: `Bearer ${token}` });
      await expect(guard.canActivate(context(OpenController, routes.firmOnly, req))).rejects.toThrow(UnauthorizedException);
      expect(req.user).toBeUndefined();
    }
  });

  it("attaches the user for a valid token", async () => {
    const req = request(bearer("INVESTOR"));
    await expect(guard.canActivate(context(OpenController, routes.anyUser, req))).resolves.toBe(true);
    expect(req.user).toMatchObject({ sub: "user-1", username: "alice", role: "INVESTOR" });
  });

  it("enforces roles set on the route and on the controller", async () => {
    const issuerRoute = IssuerController.prototype.inherited;
    await expect(guard.canActivate(context(OpenController, routes.firmOnly, request(bearer("FIRM_ADMIN"))))).resolves.toBe(true);
    await expect(guard.canActivate(context(OpenController, routes.firmOnly, request(bearer("INVESTOR"))))).rejects.toThrow(
      "This action requires one of the roles: FIRM_ADMIN"
    );
    await expect(guard.canActivate(context(IssuerController, issuerRoute, request(bearer("INVESTOR"))))).rejects.toThrow(
      ForbiddenException
    );
  });

  it("accepts the service API key as the service role only", async () => {
    const req = request({ "x-api-key": API_KEY });
    await expect(guard.canActivate(context(OpenController, routes.serviceOnly, req))).resolves.toBe(true);
    expect(req.user).toMatchObject({ role: SERVICE_ROLE });
    await expect(
      guard.canActivate(context(OpenController, routes.firmOnly, request({ "x-api-key": API_KEY })))
    ).rejects.toThrow(ForbiddenException);
  });

  it("rejects a wrong API key, and any key when none is configured", async () => {
    const withoutKey = new AuthGuard(jwt, new Reflector(), {});
    for (const key of ["wrong", "service-key-for-testz"]) {
      const req = request({ "x-api-key": key });
      await expect(guard.canActivate(context(OpenController, routes.serviceOnly, req))).rejects.toThrow(UnauthorizedException);
    }
    await expect(
      withoutKey.canActivate(context(OpenController, routes.serviceOnly, request({ "x-api-key": API_KEY })))
    ).rejects.toThrow(UnauthorizedException);
  });
});

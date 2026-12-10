import { HttpException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { PlatformConfig } from "../platform.config";

@Injectable()
export class IssuerClient {
  constructor(private readonly config: PlatformConfig) {}

  get<T = any>(path: string): Promise<T> {
    return this.call<T>("GET", path);
  }

  post<T = any>(path: string, body: unknown): Promise<T> {
    return this.call<T>("POST", path, body);
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.config.issuerApiUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json", "x-api-key": this.config.issuerServiceApiKey },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new ServiceUnavailableException(`Stablecoin issuer is unreachable: ${error.message}`);
    }
    const payload: any = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = Array.isArray(payload.message) ? payload.message.join("; ") : payload.message;
      throw new HttpException({ statusCode: response.status, message: `Issuer: ${message ?? response.statusText}` }, response.status);
    }
    return payload as T;
  }
}

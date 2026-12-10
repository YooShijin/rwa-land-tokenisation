import { ArgumentsHost, Catch, ExceptionFilter, Logger } from "@nestjs/common";
import { FineractError } from "../fineract/fineract.types";

@Catch(FineractError)
export class FineractExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("CoreBanking");

  catch(exception: FineractError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse();
    const status = exception.status >= 500 || exception.status === 0 ? 503 : 400;
    this.logger.warn(`Fineract ${exception.status}: ${exception.message}`);
    response.status(status).json({
      statusCode: status,
      error: status === 503 ? "Core Banking Unavailable" : "Core Banking Rejected",
      message: `Core banking: ${exception.message}`,
    });
  }
}

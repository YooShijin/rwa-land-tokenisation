import { INestApplication, Logger, Type, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { existsSync } from "fs";
import { join } from "path";
import { FineractExceptionFilter } from "./fineract-exception.filter";

export interface BootstrapOptions {
  name: string;
  port: number;
  staticDir?: string;
  description: string;
}

export async function createApp(module: Type<unknown>, options: BootstrapOptions): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(module, { logger: ["log", "warn", "error"] });
  app.setGlobalPrefix("api");
  app.enableCors();
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new FineractExceptionFilter());

  const swagger = new DocumentBuilder()
    .setTitle(options.name)
    .setDescription(options.description)
    .setVersion("1.0.0")
    .addBearerAuth()
    .addApiKey({ type: "apiKey", name: "x-api-key", in: "header" }, "service-key")
    .build();
  SwaggerModule.setup("api/docs", app, SwaggerModule.createDocument(app, swagger));

  if (options.staticDir && existsSync(join(options.staticDir, "index.html"))) {
    app.useStaticAssets(options.staticDir);
    const indexFile = join(options.staticDir, "index.html");
    app.use((req: any, res: any, next: () => void) => {
      if (req.method === "GET" && !req.path.startsWith("/api")) return res.sendFile(indexFile);
      next();
    });
  }

  await app.listen(options.port);
  Logger.log(`${options.name} listening on http://localhost:${options.port} (docs at /api/docs)`, "Bootstrap");
  return app;
}

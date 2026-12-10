import { DynamicModule, Global, Module } from "@nestjs/common";
import { env } from "../config/env";
import { DatabaseService } from "./database.service";

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(defaultDbName: string): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DatabaseService,
          useFactory: async () => {
            const service = new DatabaseService({
              driver: env("DB_DRIVER", "mongo") === "memory" ? "memory" : "mongo",
              uri: env("MONGO_URI", "mongodb://127.0.0.1:27017"),
              dbName: defaultDbName,
            });
            await service.connect();
            return service;
          },
        },
      ],
      exports: [DatabaseService],
    };
  }
}

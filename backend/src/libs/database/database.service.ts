import { Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { Db, MongoClient } from "mongodb";
import { MemoryRepository } from "./memory.repository";
import { MongoRepository } from "./mongo.repository";
import { BaseDocument, Repository } from "./repository";

export interface DatabaseOptions {
  driver: "mongo" | "memory";
  uri: string;
  dbName: string;
}

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly repositories = new Map<string, Repository<BaseDocument>>();
  private client?: MongoClient;
  private db?: Db;

  constructor(private readonly options: DatabaseOptions) {}

  async connect(): Promise<void> {
    if (this.options.driver === "memory") {
      this.logger.warn("Using the in-memory document store. Data is lost on restart. Set DB_DRIVER=mongo for MongoDB.");
      return;
    }
    this.client = new MongoClient(this.options.uri);
    await this.client.connect();
    this.db = this.client.db(this.options.dbName);
    this.logger.log(`Connected to MongoDB database ${this.options.dbName}`);
  }

  repository<T extends BaseDocument>(name: string): Repository<T> {
    let repo = this.repositories.get(name);
    if (!repo) {
      repo = this.db ? new MongoRepository<BaseDocument>(this.db, name) : new MemoryRepository<BaseDocument>();
      this.repositories.set(name, repo);
    }
    return repo as unknown as Repository<T>;
  }

  get driver(): string {
    return this.options.driver;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client?.close();
  }
}

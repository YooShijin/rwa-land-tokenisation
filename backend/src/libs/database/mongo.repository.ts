import { Collection, Db, MongoServerError } from "mongodb";
import { BaseDocument, DuplicateKeyError, Filter, FindOptions, Repository, Sort, Update } from "./repository";

function rethrow(error: unknown): never {
  if (error instanceof MongoServerError && error.code === 11000) throw new DuplicateKeyError(error.message);
  throw error;
}

export class MongoRepository<T extends BaseDocument> implements Repository<T> {
  private readonly collection: Collection<T>;

  constructor(db: Db, name: string) {
    this.collection = db.collection<T>(name);
  }

  async insertOne(doc: T): Promise<T> {
    try {
      await this.collection.insertOne(doc as never);
      return doc;
    } catch (error) {
      rethrow(error);
    }
  }

  async findOne(filter: Filter): Promise<T | null> {
    return (await this.collection.findOne(filter as never)) as T | null;
  }

  async find(filter: Filter = {}, options: FindOptions = {}): Promise<T[]> {
    let cursor = this.collection.find(filter as never);
    if (options.sort) cursor = cursor.sort(options.sort);
    if (options.limit) cursor = cursor.limit(options.limit);
    return (await cursor.toArray()) as T[];
  }

  async updateOne(filter: Filter, update: Update, options: { upsert?: boolean } = {}): Promise<number> {
    try {
      const result = await this.collection.updateOne(filter as never, update as never, { upsert: options.upsert });
      return result.matchedCount + (result.upsertedCount ?? 0);
    } catch (error) {
      rethrow(error);
    }
  }

  async findOneAndUpdate(filter: Filter, update: Update, options: { upsert?: boolean } = {}): Promise<T | null> {
    try {
      return (await this.collection.findOneAndUpdate(filter as never, update as never, {
        upsert: options.upsert,
        returnDocument: "after",
      })) as T | null;
    } catch (error) {
      rethrow(error);
    }
  }

  async countDocuments(filter: Filter = {}): Promise<number> {
    return this.collection.countDocuments(filter as never);
  }

  async createIndex(keys: Sort, options: { unique?: boolean; name?: string } = {}): Promise<void> {
    await this.collection.createIndex(keys, options);
  }
}

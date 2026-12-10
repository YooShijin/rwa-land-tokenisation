export type Filter = Record<string, unknown>;
export type Update = Record<string, object>;
export type Sort = Record<string, 1 | -1>;

export interface BaseDocument {
  _id: string;
}

export interface FindOptions {
  sort?: Sort;
  limit?: number;
}

export interface Repository<T extends BaseDocument> {
  insertOne(doc: T): Promise<T>;
  findOne(filter: Filter): Promise<T | null>;
  find(filter?: Filter, options?: FindOptions): Promise<T[]>;
  updateOne(filter: Filter, update: Update, options?: { upsert?: boolean }): Promise<number>;
  findOneAndUpdate(filter: Filter, update: Update, options?: { upsert?: boolean }): Promise<T | null>;
  countDocuments(filter?: Filter): Promise<number>;
  createIndex(keys: Sort, options?: { unique?: boolean; name?: string }): Promise<void>;
}

export class DuplicateKeyError extends Error {
  constructor(message = "Duplicate key") {
    super(message);
    this.name = "DuplicateKeyError";
  }
}

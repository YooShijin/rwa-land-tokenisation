import { Query, update as applyOperator } from "mingo";
import { BaseDocument, DuplicateKeyError, Filter, FindOptions, Repository, Sort, Update } from "./repository";

interface UniqueIndex {
  fields: string[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function readPath(doc: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], doc);
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  return a < b ? -1 : 1;
}

export class MemoryRepository<T extends BaseDocument> implements Repository<T> {
  private readonly docs = new Map<string, T>();
  private readonly uniqueIndexes: UniqueIndex[] = [];

  private matches(filter: Filter): T[] {
    const query = new Query(filter);
    return [...this.docs.values()].filter((doc) => query.test(doc as never));
  }

  private assertUnique(candidate: T): void {
    for (const index of this.uniqueIndexes) {
      const key = index.fields.map((field) => JSON.stringify(readPath(candidate as never, field))).join("|");
      for (const doc of this.docs.values()) {
        if (doc._id === candidate._id) continue;
        const other = index.fields.map((field) => JSON.stringify(readPath(doc as never, field))).join("|");
        if (other === key) throw new DuplicateKeyError(`Duplicate key on ${index.fields.join(",")}`);
      }
    }
  }

  private apply(target: T, update: Update, inserting: boolean): T {
    const next = clone(target);
    for (const [operator, value] of Object.entries(update)) {
      if (operator === "$setOnInsert") {
        if (inserting) applyOperator(next as never, { $set: value } as never);
        continue;
      }
      applyOperator(next as never, { [operator]: value } as never);
    }
    return next;
  }

  async insertOne(doc: T): Promise<T> {
    if (this.docs.has(doc._id)) throw new DuplicateKeyError(`Duplicate _id ${doc._id}`);
    const copy = clone(doc);
    this.assertUnique(copy);
    this.docs.set(copy._id, copy);
    return clone(copy);
  }

  async findOne(filter: Filter): Promise<T | null> {
    const [first] = this.matches(filter);
    return first ? clone(first) : null;
  }

  async find(filter: Filter = {}, options: FindOptions = {}): Promise<T[]> {
    let results = this.matches(filter);
    if (options.sort) {
      const entries = Object.entries(options.sort);
      results = results.sort((left, right) => {
        for (const [field, direction] of entries) {
          const delta = compare(readPath(left as never, field), readPath(right as never, field));
          if (delta !== 0) return delta * direction;
        }
        return 0;
      });
    }
    if (options.limit) results = results.slice(0, options.limit);
    return results.map(clone);
  }

  async updateOne(filter: Filter, update: Update, options: { upsert?: boolean } = {}): Promise<number> {
    const updated = await this.findOneAndUpdate(filter, update, options);
    return updated ? 1 : 0;
  }

  async findOneAndUpdate(filter: Filter, update: Update, options: { upsert?: boolean } = {}): Promise<T | null> {
    const [existing] = this.matches(filter);
    if (existing) {
      const next = this.apply(existing, update, false);
      this.assertUnique(next);
      this.docs.set(next._id, next);
      return clone(next);
    }
    if (!options.upsert) return null;
    const seed = Object.fromEntries(
      Object.entries(filter).filter(([key, value]) => !key.startsWith("$") && (typeof value !== "object" || value === null))
    ) as Partial<T>;
    const base = { _id: crypto.randomUUID(), ...seed } as T;
    const created = this.apply(base, update, true);
    this.assertUnique(created);
    this.docs.set(created._id, created);
    return clone(created);
  }

  async countDocuments(filter: Filter = {}): Promise<number> {
    return this.matches(filter).length;
  }

  async createIndex(keys: Sort, options: { unique?: boolean } = {}): Promise<void> {
    if (options.unique) this.uniqueIndexes.push({ fields: Object.keys(keys) });
  }
}

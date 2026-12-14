import { DuplicateKeyError } from "../src/libs/database";
import { MemoryRepository } from "../src/libs/database/memory.repository";

interface Doc {
  _id: string;
  name?: string | null;
  score?: number;
  tags?: string[];
  createdAt?: Date;
  meta?: { country?: string };
}

describe("MemoryRepository", () => {
  let repository: MemoryRepository<Doc>;

  beforeEach(async () => {
    repository = new MemoryRepository<Doc>();
    await repository.insertOne({ _id: "a", name: "Alice", score: 10, tags: ["x"], meta: { country: "IN" } });
    await repository.insertOne({ _id: "b", name: "Bob", score: 30, meta: { country: "US" } });
    await repository.insertOne({ _id: "c", name: "Carol", score: 20, meta: { country: "IN" } });
  });

  const ids = (docs: Doc[]) => docs.map((doc) => doc._id);

  it("finds by field, nested field and operator", async () => {
    expect((await repository.findOne({ name: "Bob" }))?._id).toBe("b");
    expect(ids(await repository.find({ "meta.country": "IN" }))).toEqual(["a", "c"]);
    expect(ids(await repository.find({ score: { $gte: 20 } }))).toEqual(["b", "c"]);
    expect(await repository.findOne({ name: "Nobody" })).toBeNull();
    expect(await repository.countDocuments()).toBe(3);
    expect(await repository.countDocuments({ "meta.country": "IN" })).toBe(2);
  });

  it("sorts in both directions and applies the limit after sorting", async () => {
    expect(ids(await repository.find({}, { sort: { score: 1 } }))).toEqual(["a", "c", "b"]);
    expect(ids(await repository.find({}, { sort: { score: -1 }, limit: 2 }))).toEqual(["b", "c"]);
    expect(ids(await repository.find({}, { sort: { "meta.country": 1, score: -1 } }))).toEqual(["c", "a", "b"]);
  });

  it("sorts dates by time and missing values first", async () => {
    await repository.updateOne({ _id: "a" }, { $set: { createdAt: new Date("2026-02-01") } });
    await repository.updateOne({ _id: "b" }, { $set: { createdAt: new Date("2026-01-01") } });
    expect(ids(await repository.find({}, { sort: { createdAt: 1 } }))).toEqual(["c", "b", "a"]);
    expect(ids(await repository.find({}, { sort: { createdAt: -1 } }))).toEqual(["a", "b", "c"]);
  });

  it("returns copies, so callers cannot change stored data", async () => {
    const found = (await repository.findOne({ _id: "a" }))!;
    found.meta!.country = "XX";
    expect((await repository.findOne({ _id: "a" }))?.meta?.country).toBe("IN");
  });

  it("applies $set, $inc and $push", async () => {
    const updated = await repository.findOneAndUpdate(
      { _id: "a" },
      { $set: { "meta.country": "GB" }, $inc: { score: 5 }, $push: { tags: "y" } }
    );
    expect(updated).toMatchObject({ score: 15, tags: ["x", "y"], meta: { country: "GB" } });
    expect(await repository.findOne({ _id: "a" })).toEqual(updated);
  });

  it("does nothing when no document matches and upsert is off", async () => {
    expect(await repository.updateOne({ _id: "z" }, { $set: { name: "Zed" } })).toBe(0);
    expect(await repository.countDocuments()).toBe(3);
  });

  it("upserts with the filter values and applies $setOnInsert only on insert", async () => {
    const update = (name: string) => ({ $set: { name }, $setOnInsert: { score: 1 } });
    expect(await repository.updateOne({ _id: "d" }, update("Dan"), { upsert: true })).toBe(1);
    expect(await repository.findOne({ _id: "d" })).toEqual({ _id: "d", name: "Dan", score: 1 });

    await repository.updateOne({ _id: "d" }, { $set: { score: 99 } });
    await repository.updateOne({ _id: "d" }, update("Daniel"), { upsert: true });
    expect(await repository.findOne({ _id: "d" })).toEqual({ _id: "d", name: "Daniel", score: 99 });
  });

  it("generates an id on upsert and ignores operator filters in the new document", async () => {
    const created = await repository.findOneAndUpdate({ name: "Eve", score: { $gt: 500 } }, { $set: { tags: [] } }, { upsert: true });
    expect(created?._id).toEqual(expect.any(String));
    expect(created).toMatchObject({ name: "Eve", tags: [] });
    expect(created).not.toHaveProperty("score");
  });

  it("rejects a duplicate _id", async () => {
    await expect(repository.insertOne({ _id: "a" })).rejects.toThrow(DuplicateKeyError);
  });

  it("enforces unique indexes on insert, update and upsert", async () => {
    await repository.createIndex({ name: 1 }, { unique: true });
    await expect(repository.insertOne({ _id: "d", name: "Alice" })).rejects.toThrow(DuplicateKeyError);
    await expect(repository.updateOne({ _id: "b" }, { $set: { name: "Alice" } })).rejects.toThrow(DuplicateKeyError);
    await expect(repository.updateOne({ _id: "d" }, { $set: { name: "Alice" } }, { upsert: true })).rejects.toThrow(DuplicateKeyError);
    expect((await repository.findOne({ _id: "b" }))?.name).toBe("Bob");
    expect(await repository.countDocuments()).toBe(3);
  });

  it("allows a document to keep its own unique value and only checks the full compound key", async () => {
    await repository.createIndex({ name: 1, score: 1 }, { unique: true });
    await expect(repository.updateOne({ _id: "a" }, { $set: { name: "Alice" } })).resolves.toBe(1);
    await expect(repository.insertOne({ _id: "d", name: "Alice", score: 11 })).resolves.toBeDefined();
    await expect(repository.insertOne({ _id: "e", name: "Alice", score: 10 })).rejects.toThrow("Duplicate key on name,score");
  });

  it("does not enforce uniqueness for plain indexes", async () => {
    await repository.createIndex({ name: 1 });
    await expect(repository.insertOne({ _id: "d", name: "Alice" })).resolves.toBeDefined();
  });
});

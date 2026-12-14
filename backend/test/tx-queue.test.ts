import { KeyedQueue } from "../src/libs/blockchain/tx-queue";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("KeyedQueue", () => {
  it("runs tasks for the same key one at a time and in order", async () => {
    const queue = new KeyedQueue();
    const gate = deferred();
    const log: string[] = [];
    const first = queue.run("alice", async () => {
      log.push("first start");
      await gate.promise;
      log.push("first end");
    });
    const second = queue.run("alice", async () => {
      log.push("second");
    });
    const third = queue.run("alice", async () => {
      log.push("third");
    });

    await settle();
    expect(log).toEqual(["first start"]);
    gate.resolve();
    await Promise.all([first, second, third]);
    expect(log).toEqual(["first start", "first end", "second", "third"]);
  });

  it("runs different keys in parallel", async () => {
    const queue = new KeyedQueue();
    const gate = deferred();
    const blocked = queue.run("alice", () => gate.promise);
    await expect(queue.run("bob", async () => "done")).resolves.toBe("done");
    gate.resolve();
    await blocked;
  });

  it("reports a failure to its caller without blocking the next task", async () => {
    const queue = new KeyedQueue();
    const failing = queue.run("alice", async () => {
      throw new Error("nonce too low");
    });
    const next = queue.run("alice", async () => "sent");
    await expect(failing).rejects.toThrow("nonce too low");
    await expect(next).resolves.toBe("sent");
  });

  it("forgets a key once its queue is empty", async () => {
    const queue = new KeyedQueue();
    await queue.run("alice", async () => undefined);
    await settle();
    expect((queue as unknown as { tails: Map<string, unknown> }).tails.size).toBe(0);
  });
});

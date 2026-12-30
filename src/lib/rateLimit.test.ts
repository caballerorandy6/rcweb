import { beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock is hoisted above the imports, so the mocks it uses must be too
const { db, captureException } = vi.hoisted(() => ({
  db: {
    count: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
  captureException: vi.fn(),
}));

const executeRaw = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => {
  const tx = { rateLimitHit: db, $executeRaw: executeRaw };
  return {
    prisma: {
      rateLimitHit: db,
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});
vi.mock("@sentry/nextjs", () => ({ captureException }));

import { createLimiter } from "./rateLimit";

const limiter = createLimiter({ prefix: "test", limit: 3, windowMs: 60_000 });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Math, "random").mockReturnValue(0.5); // never run the cleanup
});

describe("createLimiter", () => {
  it("records the hit and allows while under the limit", async () => {
    db.count.mockResolvedValue(1);

    const result = await limiter.limit("1.2.3.4");

    expect(result.success).toBe(true);
    expect(result.remaining).toBe(1);
    expect(db.create).toHaveBeenCalledWith({ data: { key: "test:1.2.3.4" } });
  });

  it("blocks without recording once the limit is reached", async () => {
    db.count.mockResolvedValue(3);
    db.findFirst.mockResolvedValue({ createdAt: new Date(1_000) });

    const result = await limiter.limit("1.2.3.4");

    expect(result.success).toBe(false);
    expect(result.reset).toBe(61_000);
    expect(db.create).not.toHaveBeenCalled();
  });

  it("counts and records under an advisory lock on the key", async () => {
    db.count.mockResolvedValue(0);

    await limiter.limit("k");

    const [strings, key] = executeRaw.mock.calls[0];
    expect(strings.join("?")).toContain("pg_advisory_xact_lock");
    expect(key).toBe("test:k");
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(db.count.mock.invocationCallOrder[0]);
  });

  it("only looks at hits inside the window", async () => {
    db.count.mockResolvedValue(0);
    const before = Date.now();

    await limiter.limit("k");

    const where = db.count.mock.calls[0][0].where;
    expect(where.key).toBe("test:k");
    expect(where.createdAt.gt.getTime()).toBeGreaterThanOrEqual(before - 60_000);
  });

  it("allows the request and reports when the database fails", async () => {
    db.count.mockRejectedValue(new Error("db down"));

    const result = await limiter.limit("k");

    expect(result.success).toBe(true);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("take records a hit that can be given back without touching the others", async () => {
    db.count.mockResolvedValue(2);
    db.create.mockResolvedValue({ id: "hit-1" });

    const giveBack = await limiter.take("k");
    expect(db.create).toHaveBeenCalledWith({ data: { key: "test:k" } });

    await giveBack!();
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: "hit-1" } });
  });

  it("take records nothing once the limit is reached", async () => {
    db.count.mockResolvedValue(3);

    expect(await limiter.take("k")).toBeNull();
    expect(db.create).not.toHaveBeenCalled();
  });

  it("take allows the attempt and reports when the database fails", async () => {
    db.count.mockRejectedValue(new Error("db down"));

    expect(await limiter.take("k")).toBeTypeOf("function");
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("reset forgets every hit of the key", async () => {
    await limiter.reset("k");
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { key: "test:k" } });
  });
});

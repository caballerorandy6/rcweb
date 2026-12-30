import { beforeEach, describe, expect, it, vi } from "vitest";

// The table of hits, in memory: the limits are tested as they add up
const { rows } = vi.hoisted(() => ({ rows: [] as { id: string; key: string; createdAt: Date }[] }));

vi.mock("@/lib/prisma", () => {
  type Where = { id?: string; key?: string; createdAt?: { gt?: Date; lt?: Date } };
  const matches = (row: (typeof rows)[number], { id, key, createdAt }: Where) =>
    (id === undefined || row.id === id) &&
    (key === undefined || row.key === key) &&
    (!createdAt?.gt || row.createdAt > createdAt.gt) &&
    (!createdAt?.lt || row.createdAt < createdAt.lt);
  const rateLimitHit = {
    count: async ({ where }: { where: Where }) => rows.filter((row) => matches(row, where)).length,
    create: async ({ data }: { data: { key: string } }) => {
      const row = { id: crypto.randomUUID(), key: data.key, createdAt: new Date() };
      rows.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: Where }) => {
      const kept = rows.filter((row) => !matches(row, where));
      rows.splice(0, rows.length, ...kept);
    },
  };
  const tx = { rateLimitHit, $executeRaw: async () => 0 };
  // One transaction at a time, like the advisory lock on the key
  let queue: Promise<unknown> = Promise.resolve();
  const $transaction = <T>(run: (client: typeof tx) => Promise<T>) => {
    const result = queue.then(() => run(tx));
    queue = result.catch(() => {});
    return result;
  };
  return { prisma: { rateLimitHit, $transaction } };
});
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import { DEVICE_MAX_AGE_S, issueDeviceToken, networkOf, readDeviceToken, startLoginAttempt } from "./loginGuard";

const ADMIN = "admin@rcweb.test";
const HOME = "203.0.113.7";

/** `times` wrong passwords; how many of them were allowed to be checked */
async function fail(times: number, attempt: { email?: string; ip?: string; deviceId?: string | null } = {}) {
  let checked = 0;
  for (let i = 0; i < times; i++) {
    if (await startLoginAttempt({ email: ADMIN, ip: HOME, deviceId: null, ...attempt })) checked++;
  }
  return checked;
}

beforeEach(() => {
  rows.length = 0;
  vi.useRealTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

describe("startLoginAttempt", () => {
  it("allows five wrong passwords from one place and refuses the sixth", async () => {
    expect(await fail(8)).toBe(5);
  });

  it("does not lock the admin out when someone else fails with their email", async () => {
    await fail(30, { ip: "198.51.100.1" });
    expect(await startLoginAttempt({ email: ADMIN, ip: HOME, deviceId: null })).not.toBeNull();
  });

  it("opens again 15 minutes after the first failures, however much they insist", async () => {
    vi.useFakeTimers();
    await fail(5);
    vi.advanceTimersByTime(14 * 60_000);
    expect(await fail(10)).toBe(0);
    vi.advanceTimersByTime(61_000);
    expect(await fail(1)).toBe(1);
  });

  it("stops one place that tries many emails", async () => {
    let checked = 0;
    for (let i = 0; i < 40; i++) checked += await fail(1, { email: `user${i}@rcweb.test` });
    expect(checked).toBe(20);
  });

  it("stops a guess spread over many places at 50 in 15 minutes", async () => {
    let checked = 0;
    for (let i = 1; i <= 30; i++) checked += await fail(5, { ip: `198.51.100.${i}` });
    expect(checked).toBe(50);
  });

  it("a known device still gets in during that attack, with its own five tries", async () => {
    for (let i = 1; i <= 30; i++) await fail(5, { ip: `198.51.100.${i}` });
    expect(await fail(1)).toBe(0); // a new browser waits
    expect(await fail(8, { deviceId: "device-1" })).toBe(5);
  });

  it("a right password clears the typos before it and does not use up the shared limits", async () => {
    await fail(4);
    const attempt = await startLoginAttempt({ email: ADMIN, ip: HOME, deviceId: null });
    await attempt!.succeeded();

    expect(rows.filter((row) => row.key.startsWith("login-pair:"))).toHaveLength(0);
    expect(rows.filter((row) => row.key.startsWith("login-account:"))).toHaveLength(4);
    expect(await fail(5)).toBe(5);
  });

  it("a refused attempt leaves nothing recorded", async () => {
    for (let i = 0; i < 20; i++) await fail(1, { email: `user${i}@rcweb.test` });
    const before = rows.length;
    expect(await fail(1)).toBe(0);
    expect(rows).toHaveLength(before);
  });

  it("attempts sent at once cannot pass the limit together", async () => {
    const attempts = await Promise.all(
      Array.from({ length: 25 }, () => startLoginAttempt({ email: ADMIN, ip: HOME, deviceId: null }))
    );
    expect(attempts.filter(Boolean)).toHaveLength(5);
  });
});

describe("device token", () => {
  it("is accepted only for the email that signed in", () => {
    const token = issueDeviceToken(ADMIN);
    expect(readDeviceToken(token, ADMIN)).toBe(token.split(".")[0]);
    expect(readDeviceToken(token, "other@rcweb.test")).toBeNull();
  });

  it("is refused when forged, changed, expired or missing", () => {
    const now = Date.now();
    const token = issueDeviceToken(ADMIN, now);
    const [id, issuedAt, signature] = token.split(".");
    expect(readDeviceToken(`${crypto.randomUUID()}.${issuedAt}.${signature}`, ADMIN, now)).toBeNull();
    expect(readDeviceToken(`${id}.${Number(issuedAt) + 1}.${signature}`, ADMIN, now)).toBeNull();
    expect(readDeviceToken(token, ADMIN, now + DEVICE_MAX_AGE_S * 1000 + 1)).toBeNull();
    for (const value of [undefined, null, "", "a.b.c", `${id}.${issuedAt}.`]) {
      expect(readDeviceToken(value, ADMIN, now)).toBeNull();
    }
  });
});

describe("networkOf", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["anonymous", "anonymous"],
  ])("%s → %s", (ip, network) => {
    expect(networkOf(ip)).toBe(network);
  });
});

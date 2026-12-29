import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  phone: string;
  smsConsent: "none" | "granted" | "stopped";
  smsConsentAt: Date | null;
  smsConsentSource: string | null;
};
type Where = { id?: { in: string[] }; smsConsent?: string | { not?: string; in?: string[] } };

// The two tables in memory: only the filters this module uses on them
const { db, prisma } = vi.hoisted(() => {
  const db = { rows: [] as Row[], texts: [] as { phoneNumber: string; message: string; createdAt: Date }[] };
  const matches = (row: Row, where: Where) => {
    if (where.id && !where.id.in.includes(row.id)) return false;
    const consent = where.smsConsent;
    if (typeof consent === "string") return row.smsConsent === consent;
    if (consent?.not) return row.smsConsent !== consent.not;
    if (consent?.in) return consent.in.includes(row.smsConsent);
    return true;
  };
  return {
    db,
    prisma: {
      contactPhone: {
        findMany: async ({ where }: { where: Where }) => db.rows.filter((row) => matches(row, where)),
        updateMany: async ({ where, data }: { where: Where; data: Partial<Row> }) => {
          for (const row of db.rows) if (matches(row, where)) Object.assign(row, data);
        },
      },
      smsLog: {
        findMany: async ({ where }: { where: { phoneNumber: string } }) =>
          db.texts
            .filter((text) => text.phoneNumber === where.phoneNumber)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      },
    },
  };
});
vi.mock("@/lib/prisma", () => ({ prisma }));

import { findPhoneRows, getSmsRecipients, grantSms, isSmsStopped, startSms, stopSms, withdrawSms } from "./consent";

const NUMBER = "+13465550100";
const OTHER = "+13465550199";
const row = (id: string, phone: string, smsConsent: Row["smsConsent"] = "none"): Row => ({
  id,
  phone,
  smsConsent,
  smsConsentAt: smsConsent === "none" ? null : new Date("2026-01-01T00:00:00Z"),
  smsConsentSource: smsConsent === "none" ? null : smsConsent === "granted" ? "start_sms" : "stop_sms",
});
const text = (message: string, day: number) =>
  db.texts.push({ phoneNumber: NUMBER, message, createdAt: new Date(Date.UTC(2026, 5, day)) });
const consents = () => Object.fromEntries(db.rows.map(({ id, smsConsent }) => [id, smsConsent]));

beforeEach(() => {
  db.rows = [];
  db.texts = [];
});

describe("findPhoneRows", () => {
  it("finds the number in every format it was saved in", async () => {
    db.rows = [row("a", NUMBER), row("b", "(346) 555-0100"), row("c", "13465550100"), row("d", OTHER)];
    expect((await findPhoneRows(NUMBER)).map(({ id }) => id)).toEqual(["a", "b", "c"]);
  });
});

describe("grantSms", () => {
  it("grants only that number, with its origin", async () => {
    db.rows = [row("a", NUMBER), row("b", OTHER)];
    expect(await grantSms(NUMBER, "contact_form")).toBe("granted");
    expect(db.rows[0]).toMatchObject({ smsConsent: "granted", smsConsentSource: "contact_form" });
    expect(db.rows[0].smsConsentAt).toBeInstanceOf(Date);
    expect(consents().b).toBe("none");
  });

  it("keeps the first date and origin of a permission that already exists", async () => {
    db.rows = [row("a", NUMBER, "granted")];
    expect(await grantSms(NUMBER, "admin")).toBe("granted");
    expect(db.rows[0]).toEqual(row("a", NUMBER, "granted"));
  });

  it.each(["contact_form", "admin"] as const)("never reactivates a number that texted STOP (%s)", async (source) => {
    db.rows = [row("a", NUMBER, "stopped")];
    expect(await grantSms(NUMBER, source)).toBe("stopped");
    expect(db.rows[0]).toEqual(row("a", NUMBER, "stopped"));
  });

  it("remembers the STOP of a number whose contact was deleted and added again", async () => {
    text("START", 1);
    text("Stop.", 2);
    text("who is this?", 3);
    db.rows = [row("a", NUMBER)];
    expect(await isSmsStopped(NUMBER)).toBe(true);
    expect(await grantSms(NUMBER, "admin")).toBe("stopped");
    expect(db.rows[0]).toMatchObject({ smsConsent: "stopped", smsConsentAt: new Date(Date.UTC(2026, 5, 2)) });
  });

  it("does not take a YES as the end of a STOP", async () => {
    text("STOP", 1);
    text("YES", 2);
    db.rows = [row("a", NUMBER)];
    expect(await grantSms(NUMBER, "admin")).toBe("stopped");
  });

  it("can grant again once the number texted START after the STOP", async () => {
    text("STOP", 1);
    text("START", 2);
    db.rows = [row("a", NUMBER)];
    expect(await grantSms(NUMBER, "admin")).toBe("granted");
  });
});

describe("STOP and START", () => {
  it("STOP reaches every copy of the number, START brings them back", async () => {
    db.rows = [row("a", NUMBER, "granted"), row("b", "346-555-0100"), row("c", OTHER, "granted")];
    await stopSms(await findPhoneRows(NUMBER), "stop_sms");
    expect(consents()).toEqual({ a: "stopped", b: "stopped", c: "granted" });
    await startSms(await findPhoneRows(NUMBER));
    expect(consents()).toEqual({ a: "granted", b: "granted", c: "granted" });
  });

  it("a Twilio block keeps the date of an earlier STOP", async () => {
    db.rows = [row("a", NUMBER, "stopped")];
    await stopSms(await findPhoneRows(NUMBER), "twilio_block");
    expect(db.rows[0]).toEqual(row("a", NUMBER, "stopped"));
  });
});

describe("withdrawSms", () => {
  it("takes back a permission but does not turn a STOP into a plain no", async () => {
    db.rows = [row("a", NUMBER, "granted"), row("b", OTHER, "stopped")];
    await withdrawSms(NUMBER);
    await withdrawSms(OTHER);
    expect(consents()).toEqual({ a: "none", b: "stopped" });
  });
});

describe("getSmsRecipients", () => {
  it("lists only numbers with permission, once each, in E.164", async () => {
    db.rows = [
      row("a", NUMBER, "granted"),
      row("b", "(346) 555-0100", "granted"),
      row("c", OTHER),
      row("d", "+17135550111", "stopped"),
      row("e", "713-555-0111", "granted"), // the same number texted STOP under another format
      row("f", "12345", "granted"),
      row("g", "+525512345678", "granted"),
    ];
    expect(await getSmsRecipients()).toEqual([NUMBER, "+525512345678"]);
  });
});

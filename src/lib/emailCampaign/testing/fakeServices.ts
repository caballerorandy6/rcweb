// Test support: an in-memory database and an in-memory Resend, just large
// enough for the campaign code to run whole (claims, quota, audience, notices).

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));

function matchesField(actual: unknown, wanted: unknown): boolean {
  if (wanted === null || typeof wanted !== "object" || wanted instanceof Date) return plain(actual) === plain(wanted);
  return Object.entries(wanted as Where).every(([operator, value]) => {
    const [left, right] = [plain(actual), plain(value)];
    switch (operator) {
      case "in":
        return (value as unknown[]).some((item) => plain(item) === left);
      case "not":
        return left !== right;
      case "equals":
        return String(left).toLowerCase() === String(right).toLowerCase();
      case "mode":
        return true;
      case "lt":
        return left !== null && left! < right!;
      case "lte":
        return left !== null && left! <= right!;
      case "gte":
        return left !== null && left! >= right!;
      default:
        throw new Error(`fake database: operator ${operator}`);
    }
  });
}

const matches = (row: Row, where: Where = {}): boolean =>
  Object.entries(where).every(([key, wanted]) => {
    if (key === "OR") return (wanted as Where[]).some((option) => matches(row, option));
    if (key === "emailLogs") return true;
    if (key === "emails" || key === "phones") {
      const count = ((row[key] as unknown[]) ?? []).length;
      return "none" in (wanted as Where) ? count === 0 : count > 0;
    }
    return matchesField(row[key], wanted);
  });

function apply(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const change = value as { increment?: number; decrement?: number } | null;
    if (change && typeof change === "object" && change.increment !== undefined) row[key] = (row[key] as number) + change.increment;
    else if (change && typeof change === "object" && change.decrement !== undefined) row[key] = (row[key] as number) - change.decrement;
    else row[key] = value;
  }
}

let nextId = 0;

function table(defaults: () => Row = () => ({}), unique?: string) {
  const rows: Row[] = [];
  const add = (data: Row) => {
    const row = { id: `row-${++nextId}`, ...defaults(), ...data };
    rows.push(row);
    return row;
  };
  const removeWhere = (where?: Where) => {
    const gone = rows.filter((row) => matches(row, where));
    for (const row of gone) rows.splice(rows.indexOf(row), 1);
    return { count: gone.length };
  };
  const find = (where?: Where) => rows.filter((row) => matches(row, where));
  return {
    rows,
    add,
    findMany: async ({ where, orderBy }: { where?: Where; orderBy?: Row } = {}) => {
      const found = find(where).map((row) => ({ ...row }));
      const direction = orderBy?.createdAt;
      if (direction) {
        found.sort((a: Row, b: Row) => (plain(a.createdAt) as number) - (plain(b.createdAt) as number));
        if (direction === "desc") found.reverse();
      }
      return found;
    },
    findFirst: async ({ where }: { where?: Where }) => find(where)[0] ?? null,
    findUnique: async ({ where }: { where: Where }) => {
      const [row] = find(where);
      return row ? { ...row } : null;
    },
    create: async ({ data }: { data: Row }) => add(data),
    createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
      for (const row of data) {
        if (skipDuplicates && unique && rows.some((other) => plain(other[unique]) === plain(row[unique]))) continue;
        add(row);
      }
      return { count: data.length };
    },
    update: async ({ where, data }: { where: Where; data: Row }) => {
      const [row] = find(where);
      if (!row) throw new Error("fake database: record not found");
      apply(row, data);
      return row;
    },
    // Check and write in one go, like one SQL statement
    updateMany: async ({ where, data }: { where?: Where; data: Row }) => {
      const found = find(where);
      for (const row of found) apply(row, data);
      return { count: found.length };
    },
    delete: async ({ where }: { where: Where }) => removeWhere(where),
    deleteMany: async ({ where }: { where?: Where }) => removeWhere(where),
    groupBy: async ({ by, where }: { by: string[]; where?: Where }) => {
      const groups = new Map<string, Row & { _count: { _all: number } }>();
      for (const row of find(where)) {
        const key = by.map((field) => row[field]).join("|");
        const group = groups.get(key) ?? { ...Object.fromEntries(by.map((field) => [field, row[field]])), _count: { _all: 0 } };
        group._count._all++;
        groups.set(key, group);
      }
      return [...groups.values()];
    },
  };
}

export function fakeDatabase() {
  const db = {
    emailCampaign: table(() => ({
      createdAt: new Date(),
      status: "pending",
      emailsSent: 0,
      totalEmails: 0,
      lastBatchSentAt: null,
      autoSend: false,
      sendDespiteBounces: false,
      pauseReason: null,
      pausedAt: null,
      bouncesAcceptedFor: null,
      pendingNotice: null,
      skippedAt: null,
      skipReason: null,
      completedAt: null,
    })),
    campaignEmailLog: table(() => ({ sentAt: new Date(), status: "sent", resendId: null })),
    contact: table(() => ({ locale: "en", marketingConsent: true, phones: [] })),
    emailSuppression: table(() => ({}), "email"),
    dailyEmailQuota: table(() => ({ emailsSent: 0 }), "date"),
    contactEmail: {
      findMany: async ({ where }: { where: Where }) =>
        db.contact.rows.flatMap((contact) =>
          (contact.emails as Row[])
            .filter((email) => matches(email, where))
            .map((email) => ({ ...email, contactId: contact.id, contact: { ...contact } }))
        ),
    },
    $transaction: async (work: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) =>
      typeof work === "function" ? work(db) : Promise.all(work),
  };
  return db;
}

type Email = { to: string; subject: string; html: string; from: string; replyTo?: string; headers?: Record<string, string> };

/** Resend's side: what it accepted, how each email ended, and how it answers */
export function fakeResend() {
  const accepted: (Email & { id: string; last_event: string; created_at: string })[] = [];
  const byKey = new Map<string, { data: { data: { id: string }[] }; error: null }>();
  const state = {
    accepted,
    /** Emails sent one by one: the notices to the admin */
    single: [] as Email[],
    keys: [] as string[],
    suppressed: [] as { id: string; email: string; origin: string; source_id: string | null; created_at: string }[],
    /** Reads (bounces) fail */
    down: false,
    /** The answer to a batch: "lost" sends the emails but the connection drops */
    batch: "ok" as "ok" | "lost" | "lost once" | "refused",
    /** Single emails fail */
    noticesFail: false,
    end(to: string, last_event: string) {
      const email = accepted.findLast((item) => item.to === to);
      if (!email) throw new Error(`never sent to ${to}`);
      email.last_event = last_event;
      if (last_event === "bounced" || last_event === "complained") {
        const origin = last_event === "bounced" ? "bounce" : "complaint";
        state.suppressed.push({ id: `s-${email.id}`, email: to, origin, source_id: email.id, created_at: email.created_at });
      }
    },
    recipients: (subject?: string) => accepted.filter((email) => !subject || email.subject === subject).map(({ to }) => to),
  };
  const lost = { data: null, error: { name: "application_error", statusCode: null, message: "Unable to fetch data" } };
  const client = {
    batch: {
      send: async (emails: Email[], { idempotencyKey }: { idempotencyKey: string }) => {
        state.keys.push(idempotencyKey);
        if (state.batch === "refused") {
          return { data: null, error: { name: "validation_error", statusCode: 422, message: "Invalid batch" } };
        }
        let answer = byKey.get(idempotencyKey);
        if (!answer) {
          const created = emails.map((email) => {
            const row = { ...email, id: `re_${accepted.length + 1}`, last_event: "sent", created_at: new Date().toISOString() };
            accepted.push(row);
            return { id: row.id };
          });
          answer = { data: { data: created }, error: null };
          byKey.set(idempotencyKey, answer);
        }
        if (state.batch === "lost") return lost;
        if (state.batch === "lost once") {
          state.batch = "ok";
          return lost;
        }
        return answer;
      },
    },
    emails: {
      send: async (email: Email) => {
        if (state.noticesFail) return { data: null, error: { name: "application_error", message: "down" } };
        state.single.push(email);
        return { data: { id: "single" }, error: null };
      },
      list: async ({ after }: { after?: string } = {}) => {
        if (state.down) return lost;
        const newestFirst = accepted.toReversed();
        const start = after ? newestFirst.findIndex(({ id }) => id === after) + 1 : 0;
        const data = newestFirst.slice(start, start + 100);
        return { data: { has_more: start + 100 < newestFirst.length, data }, error: null };
      },
    },
    suppressions: {
      list: async () => (state.down ? lost : { data: { has_more: false, data: state.suppressed }, error: null }),
    },
  };
  return { state, client };
}

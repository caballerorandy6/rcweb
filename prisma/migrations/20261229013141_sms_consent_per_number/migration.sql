-- Permission to text, per phone number. Contact.marketingConsent stays for
-- email only and no row of it changes here.

-- CreateEnum
CREATE TYPE "SmsConsent" AS ENUM ('none', 'granted', 'stopped');

-- CreateEnum
CREATE TYPE "SmsConsentSource" AS ENUM ('start_sms', 'contact_form', 'admin', 'stop_sms', 'twilio_block');

-- AlterTable
ALTER TABLE "ContactPhone" ADD COLUMN     "smsConsent" "SmsConsent" NOT NULL DEFAULT 'none',
ADD COLUMN     "smsConsentAt" TIMESTAMP(3),
ADD COLUMN     "smsConsentSource" "SmsConsentSource";

-- CreateIndex
CREATE INDEX "ContactPhone_smsConsent_idx" ON "ContactPhone"("smsConsent");

-- Data. Nothing is deleted or merged: a number that cannot be read, or that
-- another contact also has in a different format, keeps its text as it is.

-- Same rules as toE164() in src/lib/phone.ts; NULL when it is not a number
CREATE FUNCTION pg_temp.ran275_e164(raw TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN raw LIKE '%(0)%' THEN NULL
    WHEN compact ~ '^(\+1|1)?[2-9][0-9]{2}[2-9][0-9]{6}$' THEN '+1' || right(compact, 10)
    WHEN compact ~ '^\+[2-9][0-9]{7,14}$' THEN compact
  END
  FROM (SELECT regexp_replace(raw, '[[:space:]().\/\xa0\xad\x200b-\x200f\x2010-\x2015\x202a-\x202f\x2060-\x2069\xfeff-]', '', 'g') AS compact) c
$$;

-- 1. The last opt-in or opt-out word each number texted decides. The word is
-- read from the message, as smsCommand() in src/lib/sms/keywords.ts does:
-- until 2026-12-13 "command" missed UNSTOP, STOPALL, REVOKE, OPTOUT and "Stop."
-- YES does not count: people text it to confirm an appointment
WITH words AS (
  SELECT
    pg_temp.ran275_e164("phoneNumber") AS number,
    "createdAt" AS at,
    CASE
      WHEN word IN ('START', 'UNSTOP', 'SUBSCRIBE') THEN 'granted'
      WHEN word IN ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT') THEN 'stopped'
    END AS consent
  FROM "SmsLog",
    LATERAL (SELECT regexp_replace(upper(message), '^[^A-Z]+|[^A-Z]+$', '', 'g') AS word) w
  WHERE direction = 'received'
), latest AS (
  SELECT DISTINCT ON (number) number, consent, at
  FROM words
  WHERE number IS NOT NULL AND consent IS NOT NULL
  -- At the same instant, the opt-out wins
  ORDER BY number, at DESC, consent DESC
)
UPDATE "ContactPhone" p
SET "smsConsent" = latest.consent::"SmsConsent",
    "smsConsentAt" = latest.at,
    "smsConsentSource" = (CASE latest.consent WHEN 'granted' THEN 'start_sms' ELSE 'stop_sms' END)::"SmsConsentSource"
FROM latest
WHERE pg_temp.ran275_e164(p.phone) = latest.number;

-- 2. Contacts the SMS webhook created whose text is missing from SmsLog (a
-- failed log write was swallowed). Only the webhook writes type 'mobile', so
-- the row itself proves the START or the STOP. With an email on the contact,
-- marketingConsent may come from the newsletter, and with a YES in the log it
-- may come from that YES: those get no permission.
UPDATE "ContactPhone" p
SET "smsConsent" = (CASE WHEN c."marketingConsent" THEN 'granted' ELSE 'stopped' END)::"SmsConsent",
    "smsConsentAt" = CASE WHEN c."marketingConsent" THEN c."createdAt" ELSE c."updatedAt" END,
    "smsConsentSource" = (CASE WHEN c."marketingConsent" THEN 'start_sms' ELSE 'stop_sms' END)::"SmsConsentSource"
FROM "Contact" c
WHERE c.id = p."contactId"
  AND p."smsConsentAt" IS NULL
  AND p.type = 'mobile'
  AND (c.source = 'sms_opt_in' OR (c.source = 'sms_opt_out' AND NOT c."marketingConsent"))
  AND NOT (c."marketingConsent" AND EXISTS (
    SELECT 1 FROM "SmsLog" l
    WHERE l.direction = 'received'
      AND regexp_replace(upper(l.message), '^[^A-Z]+|[^A-Z]+$', '', 'g') = 'YES'
      AND pg_temp.ran275_e164(l."phoneNumber") = pg_temp.ran275_e164(p.phone)
  ))
  AND NOT EXISTS (SELECT 1 FROM "ContactEmail" e WHERE e."contactId" = c.id);

-- 3. E.164, except numbers that two rows share in different formats
UPDATE "ContactPhone" p
SET phone = n.number
FROM (
  SELECT id, number, count(*) OVER (PARTITION BY number) AS rows
  FROM (SELECT id, pg_temp.ran275_e164(phone) AS number FROM "ContactPhone") all_phones
) n
WHERE n.id = p.id AND n.number IS NOT NULL AND n.rows = 1 AND p.phone <> n.number;

DROP FUNCTION pg_temp.ran275_e164(TEXT);

-- Read-only. What the migration sms_consent_per_number does to the data of a
-- database, without changing anything: the transaction is READ ONLY, so
-- PostgreSQL refuses any write. Run it before the migration.
--   psql "<connection string>" -f scripts/sql/sms-consent-preview.sql
BEGIN TRANSACTION READ ONLY;

-- 1. How many numbers keep, lose or never had the permission to be texted
WITH phones AS (
  SELECT p.id, p.type, number, c.id AS contact, c.source, c."marketingConsent" AS consent
  FROM "ContactPhone" p
  JOIN "Contact" c ON c.id = p."contactId",
    LATERAL (SELECT regexp_replace(p.phone, '[[:space:]().\/\xa0\xad\x200b-\x200f\x2010-\x2015\x202a-\x202f\x2060-\x2069\xfeff-]', '', 'g') AS compact) x,
    LATERAL (SELECT CASE
      WHEN p.phone LIKE '%(0)%' THEN NULL
      WHEN compact ~ '^(\+1|1)?[2-9][0-9]{2}[2-9][0-9]{6}$' THEN '+1' || right(compact, 10)
      WHEN compact ~ '^\+[2-9][0-9]{7,14}$' THEN compact
    END AS number) n
), words AS (
  SELECT number, l."createdAt" AS at, word,
    CASE
      WHEN word IN ('START', 'UNSTOP', 'SUBSCRIBE') THEN 'granted'
      WHEN word IN ('STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT') THEN 'stopped'
    END AS decision
  FROM "SmsLog" l,
    LATERAL (SELECT regexp_replace(l."phoneNumber", '[[:space:]().\/\xa0\xad\x200b-\x200f\x2010-\x2015\x202a-\x202f\x2060-\x2069\xfeff-]', '', 'g') AS compact) x,
    LATERAL (SELECT CASE
      WHEN l."phoneNumber" LIKE '%(0)%' THEN NULL
      WHEN compact ~ '^(\+1|1)?[2-9][0-9]{2}[2-9][0-9]{6}$' THEN '+1' || right(compact, 10)
      WHEN compact ~ '^\+[2-9][0-9]{7,14}$' THEN compact
    END AS number) n,
    LATERAL (SELECT regexp_replace(upper(l.message), '^[^A-Z]+|[^A-Z]+$', '', 'g') AS word) w
  WHERE l.direction = 'received'
), latest AS (
  SELECT DISTINCT ON (number) number, decision, word
  FROM words
  WHERE number IS NOT NULL AND decision IS NOT NULL
  ORDER BY number, at DESC, decision DESC
), last_word AS (
  -- The last word with YES counted as an opt-in, as before this change
  SELECT DISTINCT ON (number) number, word AS last
  FROM words
  WHERE number IS NOT NULL AND (decision IS NOT NULL OR word = 'YES')
  ORDER BY number, at DESC, decision DESC NULLS LAST
), result AS (
  SELECT phones.*, latest.word, last_word.last,
    CASE
      WHEN latest.decision IS NOT NULL THEN latest.decision
      WHEN type = 'mobile'
        AND (source = 'sms_opt_in' OR (source = 'sms_opt_out' AND NOT consent))
        AND NOT EXISTS (SELECT 1 FROM "ContactEmail" e WHERE e."contactId" = contact)
        AND NOT (consent AND EXISTS (SELECT 1 FROM words w WHERE w.number = phones.number AND w.word = 'YES'))
        THEN CASE WHEN consent THEN 'granted' ELSE 'stopped' END
      ELSE 'none'
    END AS decision
  FROM phones LEFT JOIN latest USING (number) LEFT JOIN last_word USING (number)
)
SELECT
  count(*) AS phones,
  count(*) FILTER (WHERE consent) AS texted_today,
  count(*) FILTER (WHERE decision = 'granted') AS with_permission,
  count(*) FILTER (WHERE consent AND decision <> 'granted') AS lose_it,
  count(*) FILTER (WHERE decision = 'stopped') AS sent_stop,
  count(*) FILTER (WHERE decision = 'granted' AND word IS NULL) AS permission_without_sms_log,
  -- Their last word was YES and no START backs it: they get no permission
  count(*) FILTER (WHERE last = 'YES' AND decision <> 'granted') AS without_permission_by_yes,
  count(*) FILTER (WHERE number IS NULL) AS unreadable_numbers
FROM result;

-- 2. The same number in different formats. The migration leaves these rows as
-- they are; the app reads them as one number (a STOP reaches all of them)
SELECT number, count(*) AS rows, array_agg(p.phone ORDER BY p.phone) AS saved_as,
  array_agg(c.id || ' ' || c.name ORDER BY p.phone) AS contacts
FROM "ContactPhone" p
JOIN "Contact" c ON c.id = p."contactId",
    LATERAL (SELECT regexp_replace(p.phone, '[[:space:]().\/\xa0\xad\x200b-\x200f\x2010-\x2015\x202a-\x202f\x2060-\x2069\xfeff-]', '', 'g') AS compact) x,
    LATERAL (SELECT CASE
      WHEN p.phone LIKE '%(0)%' THEN NULL
      WHEN compact ~ '^(\+1|1)?[2-9][0-9]{2}[2-9][0-9]{6}$' THEN '+1' || right(compact, 10)
      WHEN compact ~ '^\+[2-9][0-9]{7,14}$' THEN compact
    END AS number) n
WHERE number IS NOT NULL
GROUP BY number
HAVING count(*) > 1
ORDER BY number;

ROLLBACK;

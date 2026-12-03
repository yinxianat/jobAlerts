-- CreateEnum
CREATE TYPE "RunSourceState" AS ENUM ('PENDING', 'DONE');

-- AlterTable
ALTER TABLE "CompanySource" ADD COLUMN     "lastDropFrom" INTEGER,
ADD COLUMN     "lastDropTo" INTEGER;

-- AlterTable
ALTER TABLE "SourceCheck" ADD COLUMN     "workItemId" TEXT;

-- CreateTable
CREATE TABLE "CheckRunSource" (
    "runId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "state" "RunSourceState" NOT NULL DEFAULT 'PENDING',
    "workItemId" TEXT,
    "sourceCheckId" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckRunSource_pkey" PRIMARY KEY ("runId","sourceId")
);

-- CreateTable
CREATE TABLE "MatchLink" (
    "matchItemId" TEXT NOT NULL,
    "checkItemId" TEXT,
    "runId" TEXT,

    CONSTRAINT "MatchLink_pkey" PRIMARY KEY ("matchItemId")
);

-- CreateIndex
CREATE INDEX "CheckRunSource_workItemId_idx" ON "CheckRunSource"("workItemId");

-- CreateIndex
CREATE INDEX "MatchLink_checkItemId_idx" ON "MatchLink"("checkItemId");

-- CreateIndex
CREATE INDEX "MatchLink_runId_idx" ON "MatchLink"("runId");

-- CreateIndex
CREATE INDEX "SourceCheck_workItemId_idx" ON "SourceCheck"("workItemId");

-- AddForeignKey
ALTER TABLE "CheckRunSource" ADD CONSTRAINT "CheckRunSource_runId_fkey" FOREIGN KEY ("runId") REFERENCES "CheckRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckRunSource" ADD CONSTRAINT "CheckRunSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CompanySource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchLink" ADD CONSTRAINT "MatchLink_matchItemId_fkey" FOREIGN KEY ("matchItemId") REFERENCES "WorkItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchLink" ADD CONSTRAINT "MatchLink_runId_fkey" FOREIGN KEY ("runId") REFERENCES "CheckRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Backfill (V1-4, ENG-P2-4) ───────────────────────────────────────────────────────────────
-- Unfinished runs were tracked in WorkItem.payload.runIds. Give them their CheckRunSource rows
-- and MatchLinks, so the new finish rule (rows = sourcesTotal, none PENDING, no pending linked
-- match item) never sees an in-flight run as finished. The old JSON fields stay, unused.
-- Deploy with the worker stopped (docs/deploy.md, S-1 step).

-- 1. DONE rows from the SourceChecks an unfinished run already has (the latest per source).
INSERT INTO "CheckRunSource" ("runId", "sourceId", "state", "sourceCheckId", "settledAt", "createdAt")
SELECT DISTINCT ON (c."runId", c."sourceId") c."runId", c."sourceId", 'DONE'::"RunSourceState", c."id", c."createdAt", (now() AT TIME ZONE 'UTC')
FROM "SourceCheck" c
JOIN "CheckRun" r ON r."id" = c."runId"
WHERE r."finishedAt" IS NULL
ORDER BY c."runId", c."sourceId", c."createdAt" DESC
ON CONFLICT DO NOTHING;

-- 2. PENDING rows from the active source.check items that list the run in payload.runIds.
INSERT INTO "CheckRunSource" ("runId", "sourceId", "state", "workItemId", "createdAt")
SELECT DISTINCT ON (x."runId", s."id") x."runId", s."id", 'PENDING'::"RunSourceState", w."id", (now() AT TIME ZONE 'UTC')
FROM "WorkItem" w
CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) AS x("runId")
JOIN "CheckRun" r ON r."id" = x."runId" AND r."finishedAt" IS NULL
JOIN "CompanySource" s ON s."id" = w."payload"->>'sourceId'
WHERE w."type" = 'source.check' AND w."status" IN ('QUEUED', 'RUNNING')
ORDER BY x."runId", s."id", w."createdAt" DESC
ON CONFLICT DO NOTHING;

-- 3. MatchLinks for active match.* items, from their payload.runIds. A MatchLink holds one run:
--    an old item that listed several unfinished runs is linked to the first one (only possible
--    for items queued before the deploy; see the S-1 build report).
INSERT INTO "MatchLink" ("matchItemId", "runId")
SELECT w."id", first_run."runId"
FROM "WorkItem" w
CROSS JOIN LATERAL (
  SELECT x."runId"
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(w."payload"->'runIds') = 'array' THEN w."payload"->'runIds' ELSE '[]'::jsonb END) WITH ORDINALITY AS x("runId", n)
  JOIN "CheckRun" r ON r."id" = x."runId" AND r."finishedAt" IS NULL
  ORDER BY x.n
  LIMIT 1
) AS first_run
WHERE w."type" IN ('match.posting', 'match.watch', 'match.rescore') AND w."status" IN ('QUEUED', 'RUNNING')
ON CONFLICT DO NOTHING;

-- 4. S-2: the last suspicious drop moves from the "drop:a->b" text into columns.
UPDATE "CompanySource"
SET "lastDropFrom" = (regexp_match("lastErrorDetail", '^drop:(\d+)->(\d+)$'))[1]::int,
    "lastDropTo" = (regexp_match("lastErrorDetail", '^drop:(\d+)->(\d+)$'))[2]::int
WHERE "lastErrorDetail" ~ '^drop:\d{1,9}->\d{1,9}$';

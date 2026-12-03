-- DropIndex
DROP INDEX "Company_domain_key";

-- AlterTable
ALTER TABLE "AiCall" ADD COLUMN     "subjectId" TEXT;

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "ein" TEXT,
ADD COLUMN     "factsPrevJson" JSONB,
ADD COLUMN     "factsProposalJson" JSONB,
ADD COLUMN     "factsRecheckAt" TIMESTAMP(3),
ADD COLUMN     "foundingPlatform" "Platform";

-- AlterTable
ALTER TABLE "CompanySource" ADD COLUMN     "lastAiExtractAt" TIMESTAMP(3),
ADD COLUMN     "lastContentHash" TEXT,
ADD COLUMN     "lastExtractJson" JSONB;

-- AlterTable
ALTER TABLE "JobMatch" ADD COLUMN     "aiFit" INTEGER,
ADD COLUMN     "aiProfileHash" TEXT,
ADD COLUMN     "aiReasons" JSONB,
ADD COLUMN     "ruleScore" INTEGER;

-- AlterTable
ALTER TABLE "SourceWatch" ADD COLUMN     "replacedBySourceId" TEXT;

-- CreateTable
CREATE TABLE "AiMatchCache" (
    "postingContentHash" TEXT NOT NULL,
    "profileHash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "resultJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiMatchCache_pkey" PRIMARY KEY ("postingContentHash","profileHash","model","promptVersion")
);

-- CreateIndex
CREATE INDEX "AiMatchCache_createdAt_idx" ON "AiMatchCache"("createdAt");

-- CreateIndex
CREATE INDEX "AiCall_feature_subjectId_createdAt_idx" ON "AiCall"("feature", "subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "Company_domain_idx" ON "Company"("domain");

-- V1-7 / SEC-P2-3: backfill foundingPlatform from each existing company's earliest source.
UPDATE "Company" c SET "foundingPlatform" = s."platform"
FROM (SELECT DISTINCT ON ("companyId") "companyId", "platform" FROM "CompanySource" ORDER BY "companyId", "createdAt") s
WHERE s."companyId" = c."id" AND c."foundingPlatform" IS NULL;
-- F6 (V1-25): existing rule scores become ruleScore.
UPDATE "JobMatch" SET "ruleScore" = "score" WHERE "ruleScore" IS NULL;

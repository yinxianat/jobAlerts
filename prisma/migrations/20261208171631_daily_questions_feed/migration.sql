-- CreateEnum
CREATE TYPE "FeedItemStatus" AS ENUM ('NEW', 'SAVED', 'ANSWERED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "FeedRelevance" AS ENUM ('RELEVANT', 'SOMEWHAT', 'NOT_RELEVANT');

-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "questionText" TEXT,
ADD COLUMN     "sourceQuestionId" TEXT;

-- CreateTable
CREATE TABLE "FeedPreference" (
    "userId" TEXT NOT NULL,
    "kinds" "QuestionKind"[] DEFAULT ARRAY['BEHAVIORAL', 'TECHNICAL']::"QuestionKind"[],
    "themes" TEXT[],
    "techStack" TEXT[],
    "level" "Seniority",
    "industries" TEXT[],
    "roles" TEXT[],
    "perDay" INTEGER NOT NULL DEFAULT 3,
    "guidance" TEXT,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "FeedDay" (
    "userId" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "extraUsed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedDay_pkey" PRIMARY KEY ("userId","localDate")
);

-- CreateTable
CREATE TABLE "FeedQuestion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "batch" INTEGER NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL,
    "kind" "QuestionKind" NOT NULL,
    "text" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "tags" TEXT[],
    "level" TEXT,
    "whyAsked" TEXT,
    "steps" JSONB NOT NULL,
    "exampleAnswer" TEXT,
    "followUps" JSONB NOT NULL,
    "status" "FeedItemStatus" NOT NULL DEFAULT 'NEW',
    "storyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedFeedback" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "relevance" "FeedRelevance" NOT NULL,
    "reasons" TEXT[],
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FeedQuestion_userId_localDate_idx" ON "FeedQuestion"("userId", "localDate");

-- CreateIndex
CREATE UNIQUE INDEX "FeedQuestion_userId_textHash_key" ON "FeedQuestion"("userId", "textHash");

-- CreateIndex
CREATE UNIQUE INDEX "FeedFeedback_questionId_key" ON "FeedFeedback"("questionId");

-- CreateIndex
CREATE INDEX "FeedFeedback_userId_createdAt_idx" ON "FeedFeedback"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "FeedPreference" ADD CONSTRAINT "FeedPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedDay" ADD CONSTRAINT "FeedDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedQuestion" ADD CONSTRAINT "FeedQuestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedFeedback" ADD CONSTRAINT "FeedFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedFeedback" ADD CONSTRAINT "FeedFeedback_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "FeedQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

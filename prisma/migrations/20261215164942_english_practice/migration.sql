-- CreateTable
CREATE TABLE "StoryPractice" (
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "helpLang" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sentences" JSONB NOT NULL,
    "phrases" JSONB NOT NULL,
    "newClaims" TEXT[],
    "progress" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryPractice_pkey" PRIMARY KEY ("storyId")
);

-- CreateTable
CREATE TABLE "PhraseCard" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storyId" TEXT,
    "en" TEXT NOT NULL,
    "help" TEXT NOT NULL,
    "note" TEXT,
    "enKey" TEXT NOT NULL,
    "easeFactor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "intervalDays" INTEGER NOT NULL DEFAULT 0,
    "repetitions" INTEGER NOT NULL DEFAULT 0,
    "reviewCount" INTEGER NOT NULL DEFAULT 0,
    "nextReviewAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhraseCard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoryPractice_userId_idx" ON "StoryPractice"("userId");

-- CreateIndex
CREATE INDEX "PhraseCard_userId_nextReviewAt_idx" ON "PhraseCard"("userId", "nextReviewAt");

-- CreateIndex
CREATE UNIQUE INDEX "PhraseCard_userId_enKey_key" ON "PhraseCard"("userId", "enKey");

-- AddForeignKey
ALTER TABLE "StoryPractice" ADD CONSTRAINT "StoryPractice_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryPractice" ADD CONSTRAINT "StoryPractice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhraseCard" ADD CONSTRAINT "PhraseCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

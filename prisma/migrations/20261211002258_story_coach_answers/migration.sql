-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "coachQuestions" JSONB;

-- CreateTable
CREATE TABLE "StoryAnswer" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "originalAnswer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoryAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoryAnswer_storyId_createdAt_idx" ON "StoryAnswer"("storyId", "createdAt");

-- CreateIndex
CREATE INDEX "StoryAnswer_userId_idx" ON "StoryAnswer"("userId");

-- AddForeignKey
ALTER TABLE "StoryAnswer" ADD CONSTRAINT "StoryAnswer_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoryAnswer" ADD CONSTRAINT "StoryAnswer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

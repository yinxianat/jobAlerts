-- AlterTable
ALTER TABLE "StoryPractice" ADD COLUMN     "generation" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "tips" JSONB NOT NULL DEFAULT '[]';

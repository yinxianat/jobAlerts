-- AlterTable
ALTER TABLE "Story" ADD COLUMN     "aiPolishedAt" TIMESTAMP(3),
ADD COLUMN     "polishSession" JSONB,
ADD COLUMN     "prevStarJson" JSONB;

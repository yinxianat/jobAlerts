-- AlterTable
ALTER TABLE "CompanySource" ADD COLUMN     "adminPausedAt" TIMESTAMP(3),
ADD COLUMN     "adminPausedById" TEXT;

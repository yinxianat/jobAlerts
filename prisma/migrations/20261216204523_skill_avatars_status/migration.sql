-- AlterTable
ALTER TABLE "SkillAvatarSet" ADD COLUMN     "errorCode" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ready',
ALTER COLUMN "avatars" SET DEFAULT '[]';

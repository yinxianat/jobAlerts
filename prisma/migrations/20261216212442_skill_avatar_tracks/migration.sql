/*
  Warnings:

  - The primary key for the `SkillAvatarSet` table will be changed. If it partially fails, the table could be left without primary key constraint.

*/
-- AlterTable
ALTER TABLE "SkillAvatarSet" DROP CONSTRAINT "SkillAvatarSet_pkey",
ADD COLUMN     "track" TEXT NOT NULL DEFAULT 'me',
ADD CONSTRAINT "SkillAvatarSet_pkey" PRIMARY KEY ("userId", "track");

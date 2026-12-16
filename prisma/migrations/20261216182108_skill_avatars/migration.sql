-- CreateTable
CREATE TABLE "SkillAvatarSet" (
    "userId" TEXT NOT NULL,
    "goal" TEXT,
    "avatars" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SkillAvatarSet_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "SkillAvatarSet" ADD CONSTRAINT "SkillAvatarSet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

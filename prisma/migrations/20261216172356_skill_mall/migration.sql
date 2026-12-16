-- CreateTable
CREATE TABLE "SkillCartItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SkillCartItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SkillSample" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardKey" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "angle" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "basedOn" TEXT[],
    "followUps" JSONB NOT NULL DEFAULT '[]',
    "generic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SkillSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SkillCartItem_userId_cardKey_key" ON "SkillCartItem"("userId", "cardKey");

-- CreateIndex
CREATE UNIQUE INDEX "SkillSample_userId_cardKey_key" ON "SkillSample"("userId", "cardKey");

-- AddForeignKey
ALTER TABLE "SkillCartItem" ADD CONSTRAINT "SkillCartItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillSample" ADD CONSTRAINT "SkillSample_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

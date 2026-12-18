-- CreateTable
CREATE TABLE "JobPrep" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'New job prep',
    "company" TEXT,
    "jdText" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'generating',
    "errorCode" TEXT,
    "job" JSONB,
    "analysis" JSONB,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "candidates" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobPrep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobPrep_userId_createdAt_idx" ON "JobPrep"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "JobPrep" ADD CONSTRAINT "JobPrep_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

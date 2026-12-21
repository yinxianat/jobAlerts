-- CreateTable
CREATE TABLE "TalkRoom" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT,
    "product" TEXT,
    "details" TEXT,
    "role" TEXT,
    "level" TEXT,
    "stack" TEXT,
    "useWork" BOOLEAN NOT NULL DEFAULT false,
    "lastOpenedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TalkRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Talk" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "topic" TEXT,
    "speakers" JSONB NOT NULL DEFAULT '[]',
    "messages" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'generating',
    "errorCode" TEXT,
    "job" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Talk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TalkRoom_userId_idx" ON "TalkRoom"("userId");

-- CreateIndex
CREATE INDEX "TalkRoom_lastOpenedAt_idx" ON "TalkRoom"("lastOpenedAt");

-- CreateIndex
CREATE INDEX "Talk_userId_createdAt_idx" ON "Talk"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Talk_roomId_localDate_key" ON "Talk"("roomId", "localDate");

-- AddForeignKey
ALTER TABLE "TalkRoom" ADD CONSTRAINT "TalkRoom_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Talk" ADD CONSTRAINT "Talk_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "TalkRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Talk" ADD CONSTRAINT "Talk_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

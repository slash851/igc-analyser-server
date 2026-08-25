ALTER TABLE "User" ADD COLUMN "revenueCatAppUserId" TEXT;
CREATE UNIQUE INDEX "User_revenueCatAppUserId_key" ON "User"("revenueCatAppUserId");

CREATE TABLE "RevenueCatWebhookEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "appUserId" TEXT,
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    CONSTRAINT "RevenueCatWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RevenueCatWebhookEvent_appUserId_idx" ON "RevenueCatWebhookEvent"("appUserId");
ALTER TABLE "RevenueCatWebhookEvent"
  ADD CONSTRAINT "RevenueCatWebhookEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

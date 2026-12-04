CREATE TABLE "WataStarsOrder" (
  "id" UUID PRIMARY KEY,
  "checkoutId" UUID NOT NULL,
  "ownerHash" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "count" INTEGER NOT NULL CHECK ("count" BETWEEN 50 AND 50000),
  "amountKopecks" INTEGER NOT NULL CHECK ("amountKopecks" > 0),
  "state" TEXT NOT NULL,
  "paymentUrl" TEXT,
  "nextSyncAt" TIMESTAMP(3),
  "reviewAction" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "WataStarsOrder_nextSyncAt_idx" ON "WataStarsOrder"("nextSyncAt");
CREATE UNIQUE INDEX "WataStarsOrder_ownerHash_checkoutId_key" ON "WataStarsOrder"("ownerHash", "checkoutId");
CREATE INDEX "WataStarsOrder_ownerHash_createdAt_idx" ON "WataStarsOrder"("ownerHash", "createdAt");

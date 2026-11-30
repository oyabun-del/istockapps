ALTER TABLE "Order"
  ADD COLUMN "digitalRequest" JSONB,
  ADD COLUMN "digitalState" TEXT,
  ADD COLUMN "digitalRef" TEXT,
  ADD COLUMN "digitalNextAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Order_digitalRef_key" ON "Order"("digitalRef");
CREATE INDEX "Order_status_digitalState_digitalNextAt_idx"
  ON "Order"("status", "digitalState", "digitalNextAt");

ALTER TABLE "Order"
  ADD COLUMN "starsInvoiceVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextPaymentSyncAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Order" SET "nextPaymentSyncAt" = COALESCE("paymentSyncedAt" + interval '15 seconds', "createdAt");
CREATE INDEX "Order_nextPaymentSyncAt_id_idx" ON "Order"("nextPaymentSyncAt", "id");
CREATE INDEX "Order_userId_id_idx" ON "Order"("userId", "id");

ALTER TABLE "OrderEvent" ADD COLUMN "eventKey" TEXT;
CREATE UNIQUE INDEX "OrderEvent_eventKey_key" ON "OrderEvent"("eventKey");
UPDATE "OrderEvent" e SET "eventKey" = 'refund:' || e."orderId"
FROM (SELECT MIN(id) AS id FROM "OrderEvent" WHERE type = 'refunded' GROUP BY "orderId") first_event
WHERE first_event.id = e.id;

-- Recover missing legacy events using the last known order update.
INSERT INTO "OrderEvent" ("orderId", type, "eventKey", "createdAt", data)
SELECT id, 'refunded', 'refund:' || id, "updatedAt", '{"timeSource":"legacyOrderUpdatedAt"}'
FROM "Order" WHERE status = 'refunded' ON CONFLICT ("eventKey") DO NOTHING;

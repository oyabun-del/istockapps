CREATE TABLE "AdminGrant" (
    "tokenHash" TEXT NOT NULL,
    "adminId" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdminGrant_pkey" PRIMARY KEY ("tokenHash")
);

CREATE INDEX "AdminGrant_expiresAt_idx" ON "AdminGrant"("expiresAt");

CREATE TABLE "AdminPriceRevision" (
    "version" INTEGER NOT NULL,
    "actor" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rules" JSONB NOT NULL,
    "changes" JSONB NOT NULL,
    CONSTRAINT "AdminPriceRevision_pkey" PRIMARY KEY ("version")
);

ALTER TABLE "Order" ADD COLUMN "adminDigitalIssue" TEXT;
ALTER TABLE "Order" ADD COLUMN "adminDeliveryIssue" TEXT;
ALTER TABLE "WataStarsOrder" ADD COLUMN "adminIssue" TEXT;
CREATE INDEX "WataStarsOrder_createdAt_id_idx" ON "WataStarsOrder"("createdAt", "id");

CREATE TABLE "WataAdminEvent" (
    "id" SERIAL NOT NULL,
    "orderId" UUID NOT NULL REFERENCES "WataStarsOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WataAdminEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WataAdminEvent_orderId_createdAt_id_idx" ON "WataAdminEvent"("orderId", "createdAt", "id");

CREATE FUNCTION record_wata_admin_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR OLD."state" IS DISTINCT FROM NEW."state" THEN
        INSERT INTO "WataAdminEvent" ("orderId", "type") VALUES (NEW."id", 'wata_' || NEW."state");
    END IF;
    IF NEW."adminIssue" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."adminIssue" IS DISTINCT FROM NEW."adminIssue") THEN
        INSERT INTO "WataAdminEvent" ("orderId", "type") VALUES (NEW."id", NEW."adminIssue");
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER wata_admin_event AFTER INSERT OR UPDATE OF "state", "adminIssue" ON "WataStarsOrder"
    FOR EACH ROW EXECUTE FUNCTION record_wata_admin_event();

CREATE FUNCTION record_fazer_admin_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."digitalState" IS NOT NULL AND OLD."digitalState" IS DISTINCT FROM NEW."digitalState" THEN
        INSERT INTO "OrderEvent" ("orderId", "type") VALUES (NEW."id", 'fazer_' || NEW."digitalState");
    END IF;
    IF NEW."adminDigitalIssue" IS NOT NULL AND OLD."adminDigitalIssue" IS DISTINCT FROM NEW."adminDigitalIssue" THEN
        INSERT INTO "OrderEvent" ("orderId", "type") VALUES (NEW."id", NEW."adminDigitalIssue");
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER fazer_admin_event AFTER UPDATE OF "digitalState", "adminDigitalIssue" ON "Order"
    FOR EACH ROW EXECUTE FUNCTION record_fazer_admin_event();

CREATE FUNCTION record_installios_admin_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."adminDeliveryIssue" IS NOT NULL AND OLD."adminDeliveryIssue" IS DISTINCT FROM NEW."adminDeliveryIssue" THEN
        INSERT INTO "OrderEvent" ("orderId", "type") VALUES (NEW."id", NEW."adminDeliveryIssue");
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER installios_admin_event AFTER UPDATE OF "adminDeliveryIssue" ON "Order"
    FOR EACH ROW EXECUTE FUNCTION record_installios_admin_event();

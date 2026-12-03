ALTER TABLE "dining_tables" ADD COLUMN "qr_revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "orders" ADD COLUMN "qr_transfer_grants" JSONB NOT NULL DEFAULT '[]';

CREATE FUNCTION public.advance_table_qr_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.qr_token IS DISTINCT FROM OLD.qr_token THEN
        NEW.qr_revision := OLD.qr_revision + 1;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "advance_table_qr_revision"
    BEFORE UPDATE OF "qr_token" ON "dining_tables"
    FOR EACH ROW EXECUTE FUNCTION public.advance_table_qr_revision();

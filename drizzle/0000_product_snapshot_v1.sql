ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "tenant_id" text;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "schema_version" text;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "snapshot_id" text;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "source_platform" text;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "source_item_id" text;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "captured_at" timestamp with time zone;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "snapshot" jsonb;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "normalized" jsonb;
ALTER TABLE "product_import_snapshot_uploads" ADD COLUMN IF NOT EXISTS "diagnostics" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "product_import_preview_items" ADD COLUMN IF NOT EXISTS "snapshot_upload_id" uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_snapshot_uploads_tenant') THEN
    ALTER TABLE "product_import_snapshot_uploads"
      ADD CONSTRAINT "fk_snapshot_uploads_tenant"
      FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_preview_snapshot_upload') THEN
    ALTER TABLE "product_import_preview_items"
      ADD CONSTRAINT "fk_preview_snapshot_upload"
      FOREIGN KEY ("snapshot_upload_id") REFERENCES "product_import_snapshot_uploads"("id") ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_product_import_snapshot_uploads_tenant_snapshot"
  ON "product_import_snapshot_uploads" ("tenant_id", "snapshot_id")
  WHERE "snapshot_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_product_import_snapshot_uploads_tenant_created"
  ON "product_import_snapshot_uploads" ("tenant_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_product_import_snapshot_uploads_source_item"
  ON "product_import_snapshot_uploads" ("source_platform", "source_item_id");
CREATE INDEX IF NOT EXISTS "idx_product_import_preview_snapshot_upload"
  ON "product_import_preview_items" ("snapshot_upload_id");

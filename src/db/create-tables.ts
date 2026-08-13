import "dotenv/config";
import { createDatabase } from "./drizzle.js";
import { loadEnv } from "../config/env.js";
import { sql } from "drizzle-orm";

const env = loadEnv();

async function createTables() {
  const { db, client } = createDatabase(env.DATABASE_URL);

  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        settings JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tenant_agents (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        agent_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        persona_prompt TEXT NOT NULL DEFAULT '',
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        status TEXT NOT NULL DEFAULT 'active',
        settings JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, agent_id)
      );

      CREATE TABLE IF NOT EXISTS tenant_flow_versions (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        flow_name TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        definition JSONB NOT NULL,
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, flow_name, version)
      );

      CREATE TABLE IF NOT EXISTS tenant_intent_versions (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        version INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        project_description TEXT NOT NULL DEFAULT '',
        intents JSONB NOT NULL DEFAULT '[]',
        published_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, version)
      );

      CREATE TABLE IF NOT EXISTS global_tool_definitions (
        name TEXT PRIMARY KEY,
        description TEXT NOT NULL DEFAULT '',
        input_schema JSONB NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tenant_channel_configs (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        channel TEXT NOT NULL,
        external_tenant_id TEXT,
        inbox_id TEXT,
        config JSONB NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, channel)
      );

      CREATE TABLE IF NOT EXISTS tenant_applications (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        name TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        last_used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS tenant_applications_tenant_id_idx ON tenant_applications(tenant_id);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        profile JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS conversation_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL,
        conversation_id UUID NOT NULL REFERENCES conversations(id),
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS flow_results (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL,
        conversation_id UUID NOT NULL REFERENCES conversations(id),
        user_id TEXT NOT NULL,
        flow_name TEXT NOT NULL,
        intent TEXT NOT NULL,
        slots JSONB NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'completed',
        metadata JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        spec TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        price TEXT NOT NULL DEFAULT '',
        stock TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        sort_order INTEGER NOT NULL DEFAULT 0,
        attributes JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, id)
      );

      CREATE TABLE IF NOT EXISTS product_import_sources (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
         kind TEXT NOT NULL CHECK (kind IN ('taobao', 'jd', 'pdd', 'custom_text', '1688', 'store_api')),
        name TEXT NOT NULL,
        url TEXT,
        config JSONB NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
         last_job_id UUID,
         sync_interval_minutes INTEGER,
         next_sync_at TIMESTAMPTZ,
         last_synced_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS admin_accounts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('platform_admin', 'tenant_admin')),
        tenant_id TEXT REFERENCES tenants(id),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
        display_name TEXT NOT NULL DEFAULT '',
        last_login_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT admin_accounts_role_tenant_check CHECK (
          (role = 'platform_admin' AND tenant_id IS NULL)
          OR (role = 'tenant_admin' AND tenant_id IS NOT NULL)
        )
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        id TEXT PRIMARY KEY,
        account_id UUID NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        user_agent TEXT,
        ip_hash TEXT
      );

      CREATE TABLE IF NOT EXISTS product_import_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        source_id UUID REFERENCES product_import_sources(id),
         kind TEXT NOT NULL CHECK (kind IN ('taobao', 'jd', 'pdd', 'custom_text', '1688', 'store_api')),
        status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'canceled')),
        input JSONB NOT NULL DEFAULT '{}',
        summary JSONB NOT NULL DEFAULT '{}',
        error_code TEXT,
        error_message TEXT,
        started_at TIMESTAMPTZ,
        finished_at TIMESTAMPTZ,
        created_by UUID REFERENCES admin_accounts(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS product_import_preview_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        job_id UUID NOT NULL REFERENCES product_import_jobs(id) ON DELETE CASCADE,
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        product_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('create', 'update', 'skip_locked', 'invalid')),
        confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
        product JSONB NOT NULL,
        existing_product JSONB,
        diff JSONB NOT NULL DEFAULT '{}',
        warnings JSONB NOT NULL DEFAULT '[]',
        source_url TEXT,
        snapshot_upload_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS product_import_snapshot_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        kind TEXT NOT NULL DEFAULT 'taobao' CHECK (kind IN ('taobao')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploaded', 'expired', 'failed')),
        token_hash TEXT NOT NULL,
        job_id UUID REFERENCES product_import_jobs(id) ON DELETE SET NULL,
        last_error TEXT,
        metadata JSONB NOT NULL DEFAULT '{}',
        created_by UUID REFERENCES admin_accounts(id),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS product_import_snapshot_uploads (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        session_id UUID NOT NULL REFERENCES product_import_snapshot_sessions(id) ON DELETE CASCADE,
        job_id UUID NOT NULL REFERENCES product_import_jobs(id) ON DELETE CASCADE,
        tenant_id TEXT REFERENCES tenants(id),
        schema_version TEXT,
        snapshot_id TEXT,
        source_platform TEXT,
        source_item_id TEXT,
        captured_at TIMESTAMPTZ,
        snapshot JSONB,
        normalized JSONB,
        diagnostics JSONB NOT NULL DEFAULT '{}',
        source_url TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE product_import_sources ADD COLUMN IF NOT EXISTS sync_interval_minutes INTEGER;
      ALTER TABLE product_import_sources ADD COLUMN IF NOT EXISTS next_sync_at TIMESTAMPTZ;
      ALTER TABLE product_import_sources ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
      ALTER TABLE product_import_sources DROP CONSTRAINT IF EXISTS product_import_sources_kind_check;
      ALTER TABLE product_import_sources ADD CONSTRAINT product_import_sources_kind_check
        CHECK (kind IN ('taobao', 'jd', 'pdd', 'custom_text', '1688', 'store_api'));
      ALTER TABLE product_import_jobs DROP CONSTRAINT IF EXISTS product_import_jobs_kind_check;
      ALTER TABLE product_import_jobs ADD CONSTRAINT product_import_jobs_kind_check
        CHECK (kind IN ('taobao', 'jd', 'pdd', 'custom_text', '1688', 'store_api'));

      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS tenant_id TEXT;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS schema_version TEXT;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS snapshot_id TEXT;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS source_platform TEXT;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS source_item_id TEXT;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS captured_at TIMESTAMPTZ;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS snapshot JSONB;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS normalized JSONB;
      ALTER TABLE product_import_snapshot_uploads ADD COLUMN IF NOT EXISTS diagnostics JSONB NOT NULL DEFAULT '{}';
      ALTER TABLE product_import_preview_items ADD COLUMN IF NOT EXISTS snapshot_upload_id UUID;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'fk_snapshot_uploads_tenant'
            AND conrelid = 'product_import_snapshot_uploads'::regclass
        ) THEN
          ALTER TABLE product_import_snapshot_uploads
            ADD CONSTRAINT fk_snapshot_uploads_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id);
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'fk_preview_snapshot_upload'
            AND conrelid = 'product_import_preview_items'::regclass
        ) THEN
          ALTER TABLE product_import_preview_items
            ADD CONSTRAINT fk_preview_snapshot_upload FOREIGN KEY (snapshot_upload_id)
            REFERENCES product_import_snapshot_uploads(id) ON DELETE SET NULL;
        END IF;
      END $$;

      CREATE TABLE IF NOT EXISTS product_manual_templates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        scope TEXT NOT NULL CHECK (scope IN ('system', 'account')),
        tenant_id TEXT REFERENCES tenants(id),
        owner_account_id UUID REFERENCES admin_accounts(id),
        name TEXT NOT NULL,
        item_type TEXT NOT NULL DEFAULT 'service' CHECK (item_type IN ('product', 'service')),
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tenant_provider_configs (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        kind TEXT NOT NULL CHECK (kind IN ('llm', 'knowledge', 'intent')),
        config JSONB NOT NULL DEFAULT '{}',
        secret_ref TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, kind)
      );

      CREATE TABLE IF NOT EXISTS tenant_tool_definitions (
        tenant_id TEXT NOT NULL REFERENCES tenants(id),
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        input_schema JSONB NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, name)
      );

      CREATE INDEX IF NOT EXISTS idx_tenant_flow_versions_published ON tenant_flow_versions(tenant_id, status, flow_name, version);
      CREATE INDEX IF NOT EXISTS idx_tenant_intent_versions_published ON tenant_intent_versions(tenant_id, status, version);
      CREATE INDEX IF NOT EXISTS idx_tenant_channel_configs_inbox ON tenant_channel_configs(channel, inbox_id, status);
      CREATE INDEX IF NOT EXISTS idx_tenant_channel_configs_external ON tenant_channel_configs(channel, external_tenant_id, status);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_conversation_id ON conversation_events(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_type ON conversation_events(type);
      CREATE INDEX IF NOT EXISTS idx_flow_results_flow_name ON flow_results(flow_name);
      CREATE INDEX IF NOT EXISTS idx_flow_results_conversation_id ON flow_results(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_products_tenant_status_category ON products(tenant_id, status, category, sort_order);
      CREATE INDEX IF NOT EXISTS idx_product_import_sources_tenant_kind ON product_import_sources(tenant_id, kind, status);
      CREATE INDEX IF NOT EXISTS idx_product_import_jobs_tenant_created ON product_import_jobs(tenant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_import_jobs_source ON product_import_jobs(source_id);
      CREATE INDEX IF NOT EXISTS idx_product_import_preview_job_action ON product_import_preview_items(job_id, action);
      CREATE INDEX IF NOT EXISTS idx_product_import_preview_tenant_product ON product_import_preview_items(tenant_id, product_id);
      CREATE INDEX IF NOT EXISTS idx_product_import_preview_snapshot_upload
        ON product_import_preview_items(snapshot_upload_id);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_tenant_created
        ON product_import_snapshot_sessions(tenant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_token ON product_import_snapshot_sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_job ON product_import_snapshot_sessions(job_id);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_uploads_session_created
        ON product_import_snapshot_uploads(session_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_manual_templates_scope_created
        ON product_manual_templates(scope, status, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_manual_templates_owner_created
        ON product_manual_templates(owner_account_id, status, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_uploads_job ON product_import_snapshot_uploads(job_id);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_uploads_tenant_created
        ON product_import_snapshot_uploads(tenant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_product_import_snapshot_uploads_source_item
        ON product_import_snapshot_uploads(source_platform, source_item_id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_product_import_snapshot_uploads_tenant_snapshot
        ON product_import_snapshot_uploads(tenant_id, snapshot_id)
        WHERE snapshot_id IS NOT NULL;

      INSERT INTO product_import_snapshot_uploads (session_id, job_id, source_url, title, created_at)
      SELECT
        id,
        job_id,
        COALESCE(metadata->>'sourceUrl', ''),
        COALESCE(metadata->>'title', ''),
        COALESCE(used_at, updated_at, created_at)
      FROM product_import_snapshot_sessions existing_session
      WHERE job_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM product_import_snapshot_uploads existing_upload
          WHERE existing_upload.session_id = existing_session.id
            AND existing_upload.job_id = existing_session.job_id
        );
      CREATE INDEX IF NOT EXISTS idx_admin_sessions_account_expires ON admin_sessions(account_id, expires_at);
      CREATE INDEX IF NOT EXISTS idx_conversations_tenant_updated ON conversations(tenant_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_tenant_created ON conversation_events(tenant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_dialogue_history
        ON conversation_events(tenant_id, conversation_id, created_at DESC, id DESC)
        WHERE (type = 'message_received' AND length(btrim(coalesce(payload->>'message', ''))) > 0)
           OR (type = 'reply_sent' AND length(btrim(coalesce(payload->>'reply', ''))) > 0);
    `);

    console.log("数据表创建成功");
  } catch (error) {
    console.error("创建数据表失败:", error);
    process.exit(1);
  } finally {
    await client.end();
  }
}

createTables();

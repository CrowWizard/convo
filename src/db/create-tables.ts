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

      CREATE INDEX IF NOT EXISTS idx_tenant_flow_versions_published ON tenant_flow_versions(tenant_id, status, flow_name, version);
      CREATE INDEX IF NOT EXISTS idx_tenant_intent_versions_published ON tenant_intent_versions(tenant_id, status, version);
      CREATE INDEX IF NOT EXISTS idx_tenant_channel_configs_inbox ON tenant_channel_configs(channel, inbox_id, status);
      CREATE INDEX IF NOT EXISTS idx_tenant_channel_configs_external ON tenant_channel_configs(channel, external_tenant_id, status);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_conversation_id ON conversation_events(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_conversation_events_type ON conversation_events(type);
      CREATE INDEX IF NOT EXISTS idx_flow_results_flow_name ON flow_results(flow_name);
      CREATE INDEX IF NOT EXISTS idx_flow_results_conversation_id ON flow_results(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_products_tenant_status_category ON products(tenant_id, status, category, sort_order);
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

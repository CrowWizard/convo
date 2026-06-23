import "dotenv/config";
import postgres from "postgres";
import { loadEnv } from "../config/env.js";

const env = loadEnv();

async function createDatabase() {
  const adminUrl = deriveAdminUrl(env.DATABASE_URL);
  const adminClient = postgres(adminUrl, { max: 1 });

  try {
    const dbName = extractDbName(env.DATABASE_URL);
    const result = await adminClient`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;

    if (result.length === 0) {
      await adminClient`CREATE DATABASE ${adminClient.unsafe(dbName)}`;
      console.log(`数据库 "${dbName}" 创建成功`);
    } else {
      console.log(`数据库 "${dbName}" 已存在`);
    }
  } catch (error) {
    console.error("创建数据库失败:", error);
    process.exit(1);
  } finally {
    await adminClient.end();
  }
}

function deriveAdminUrl(dbUrl: string): string {
  const url = new URL(dbUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function extractDbName(dbUrl: string): string {
  const url = new URL(dbUrl);
  return url.pathname.slice(1);
}

createDatabase();

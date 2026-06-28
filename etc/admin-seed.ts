import "dotenv/config";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { loadEnv } from "../src/config/env.js";
import { createDatabase } from "../src/db/drizzle.js";
import { adminAccounts } from "../src/db/schema/index.js";

const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;

if (!email || !password) {
  console.error("缺少 ADMIN_BOOTSTRAP_EMAIL 或 ADMIN_BOOTSTRAP_PASSWORD");
  process.exit(1);
}

if (password.length < 12) {
  console.error("ADMIN_BOOTSTRAP_PASSWORD 至少需要 12 个字符");
  process.exit(1);
}

const env = loadEnv();
const { db, client } = createDatabase(env.DATABASE_URL);

try {
  const existingPlatformAdmins = await db
    .select({ id: adminAccounts.id })
    .from(adminAccounts)
    .where(eq(adminAccounts.role, "platform_admin"))
    .limit(1);

  if (existingPlatformAdmins.length > 0) {
    console.log("已存在平台管理员，跳过初始化");
    process.exit(0);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await db.insert(adminAccounts).values({
    email,
    passwordHash,
    role: "platform_admin",
    tenantId: null,
    status: "active",
    displayName: "Platform Admin"
  });

  console.log(`平台管理员已创建: ${email}`);
} catch (error) {
  console.error("创建平台管理员失败:", error);
  process.exit(1);
} finally {
  await client.end();
}

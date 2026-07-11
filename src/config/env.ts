import "dotenv/config";
import { z } from "zod";

const optionalNonEmptyString = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}, z.string().min(1).optional());

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default("postgres://postgres:postgres@localhost:5432/convo"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  INTENTO_MODEL: optionalNonEmptyString,
  INTENTO_BASE_URL: optionalNonEmptyString,
  INTENTO_API_KEY: optionalNonEmptyString,
  FLOW_DIRECTORY: z.string().min(1).default("flows"),
  CONVERSATION_SKILL_DIRECTORY: z.string().min(1).default("conversation-skills"),
  PRODUCT_CATALOG_DRIVER: z.enum(["memory", "postgres"]).default("postgres"),
  CUSTOMER_CHAT_MODEL: optionalNonEmptyString,
  CUSTOMER_CHAT_BASE_URL: optionalNonEmptyString,
  CUSTOMER_CHAT_API_KEY: optionalNonEmptyString,
  CUSTOMER_CHAT_AGENT_NAME: optionalNonEmptyString.default("客服 010"),
  CUSTOMER_CHAT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  ITEM_SCRAPE_USER_DATA_DIR: optionalNonEmptyString,
  ITEM_SCRAPE_HEADLESS: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    if (value.trim() === "") return undefined;
    return value === "true" || value === "1";
  }, z.boolean().optional()),
  ITEM_SCRAPE_TIMEOUT_MS: z.coerce.number().int().positive().optional(),
  ITEM_CLEANER_MODEL: optionalNonEmptyString,
  ITEM_CLEANER_BASE_URL: optionalNonEmptyString,
  ITEM_CLEANER_API_KEY: optionalNonEmptyString,
  ITEM_CLEANER_TIMEOUT_MS: z.coerce.number().int().positive().optional()
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(source);
}

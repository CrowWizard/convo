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
  INTENTO_INTENTS_CONFIG: optionalNonEmptyString,
  FLOW_DIRECTORY: z.string().min(1).default("flows"),
  PRODUCT_CATALOG_DRIVER: z.enum(["memory", "postgres"]).default("memory"),
  LIBREDESK_TENANT_ID: optionalNonEmptyString,
  LIBREDESK_INBOX_ID: optionalNonEmptyString,
  LIBREDESK_WEBHOOK_SECRET: optionalNonEmptyString,
  LIBREDESK_API_BASE_URL: optionalNonEmptyString,
  LIBREDESK_API_KEY: optionalNonEmptyString,
  LIBREDESK_API_SECRET: optionalNonEmptyString,
  LIBREDESK_SEND_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  CUSTOMER_CHAT_MODEL: optionalNonEmptyString,
  CUSTOMER_CHAT_BASE_URL: optionalNonEmptyString,
  CUSTOMER_CHAT_API_KEY: optionalNonEmptyString,
  CUSTOMER_CHAT_AGENT_NAME: optionalNonEmptyString.default("客服 010"),
  CUSTOMER_CHAT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000)
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(source);
}

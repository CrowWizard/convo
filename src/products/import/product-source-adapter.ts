import type { AppEnv } from "../../config/env.js";
import type { AppDatabase } from "../../db/drizzle.js";
import type { ProductInput } from "./product-input.js";

export type ProductSourceKind = "taobao" | "jd" | "pdd" | "custom_text" | "1688" | "store_api";
export type ProductImportJobStatus = "pending" | "running" | "succeeded" | "failed" | "canceled";
export type ProductImportPreviewAction = "create" | "update" | "skip_locked" | "invalid";
export type ProductImportConfidence = "high" | "medium" | "low";

export type ProductImportSourceInput = {
  kind: ProductSourceKind;
  name: string;
  url?: string | null;
  config: Record<string, unknown>;
};

export type ProductImportValidationResult = {
  ok: boolean;
  errors: string[];
  normalized?: ProductImportSourceInput;
};

export type ProductImportContext = {
  tenantId: string;
  jobId: string;
  db: AppDatabase;
  env: AppEnv;
};

export type DiscoveredProductSource = {
  url: string;
  itemId?: string;
  raw?: Record<string, unknown>;
};

export type ProductImportDiscoveryResult = {
  items: DiscoveredProductSource[];
  warnings: string[];
};

export type ProductImportPreviewItemInput = {
  productId: string;
  action: ProductImportPreviewAction;
  confidence: ProductImportConfidence;
  product: ProductInput;
  existingProduct?: Record<string, unknown> | null;
  diff: Record<string, unknown>;
  warnings: string[];
  sourceUrl?: string | null;
};

export interface ProductSourceAdapter {
  kind: ProductSourceKind;
  isEnabled(): boolean;
  validateInput(input: ProductImportSourceInput): Promise<ProductImportValidationResult>;
  discover(input: ProductImportSourceInput, context: ProductImportContext): Promise<ProductImportDiscoveryResult>;
  extract(discovered: ProductImportDiscoveryResult, context: ProductImportContext): Promise<ProductImportPreviewItemInput[]>;
}

export class ProductImportControlledError extends Error {
  public constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "ProductImportControlledError";
  }
}

import type { z } from "zod";
import type { RuntimeContext } from "../runtime/runtime-context.js";

export interface Tool<TInput = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<TInput>;
  execute(input: TInput, context: RuntimeContext): Promise<unknown>;
}

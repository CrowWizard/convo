import {z} from 'zod';

export const DataAttributeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  type: z.string(),
  required: z.boolean(),
});

export type DataAttribute = z.infer<typeof DataAttributeSchema>;

export const IntentDefinitionSchema = z.object({
  intentCode: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  keywords: z.array(z.string()),
  examples: z.array(z.string()),
  dataAttributes: z.array(DataAttributeSchema),
  parent: z.string().optional(),
  excludes: z.array(z.string()).optional(),
  requires: z.array(z.string()).optional(),
});

export type IntentDefinition = z.infer<typeof IntentDefinitionSchema>;

export const IntentRecognizedOutputSchema = z.object({
  code: z.literal('intent-recognized'),
  output: z.object({
    intent_code: z.string(),
    data: z.record(z.string(), z.unknown()),
    reply_hint: z.string().optional(),
    reply_hint_slot: z.string().optional()
  }).superRefine((output, context) => {
    if ((output.reply_hint === undefined) === (output.reply_hint_slot === undefined)) return;

    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "reply_hint 与 reply_hint_slot 必须同时提供",
      path: output.reply_hint === undefined ? ["reply_hint"] : ["reply_hint_slot"]
    });
  }),
});

export const NeedMoreInfoOutputSchema = z.object({
  code: z.literal('need-more-info'),
  output: z.object({
    data: z.object({
      missing_data: z.array(z.string()),
    }),
  }),
});

export const IntentNotRecognizedOutputSchema = z.object({
  code: z.literal('intent-not-recognized'),
  output: z.object({
    message: z.string(),
  }),
});

export const IRSOutputSchema = z.union([
  IntentRecognizedOutputSchema,
  NeedMoreInfoOutputSchema,
  IntentNotRecognizedOutputSchema,
]);

export type IRSOutput = z.infer<typeof IRSOutputSchema>;

export const IRSResultSchema = z.object({
  success: z.boolean(),
  output: IRSOutputSchema.optional(),
  error: z.string().optional(),
  warning: z.string().optional(),
});

export type IRSResult = z.infer<typeof IRSResultSchema>;

export type IntentoConfig = {
  projectDescription: string;
  intents: IntentDefinition[];
  model: string;
  baseURL?: string;
  apiKey?: string;
  timeoutMs?: number;
  temperature?: number;
  maxAttempts?: number;
  features?: {
    queryExpansion?: boolean;
  };
};

export type QueryExpansionResult = {
  success: boolean;
  query?: string;
  error?: string;
};

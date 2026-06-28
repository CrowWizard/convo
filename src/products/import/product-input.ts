import { z } from "zod";

export const productAttributesSchema = z.record(z.unknown()).default({});

export const productInputSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  name: z.string().min(1),
  spec: z.string().min(1),
  description: z.string().default(""),
  price: z.string().default(""),
  stock: z.string().default(""),
  status: z.enum(["active", "inactive"]).default("active"),
  sortOrder: z.number().int().default(0),
  attributes: productAttributesSchema
}).strict();

export const productUpdateInputSchema = productInputSchema.omit({ id: true }).partial().extend({
  attributes: z.record(z.unknown()).optional()
}).strict();

export type ProductInput = z.infer<typeof productInputSchema>;
export type ProductUpdateInput = z.infer<typeof productUpdateInputSchema>;

export function normalizeProductInput(input: ProductInput): ProductInput {
  return {
    ...input,
    id: input.id.trim(),
    category: input.category.trim(),
    name: input.name.trim(),
    spec: input.spec.trim(),
    description: input.description.trim(),
    price: input.price.trim(),
    stock: input.stock.trim(),
    attributes: input.attributes ?? {}
  };
}

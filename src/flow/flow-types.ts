import { z } from "zod";

export type FlowStateName = string;

const toolDefinitionSchema = z.object({
  name: z.string().min(1),
  input: z.record(z.unknown()).default({})
});

export const flowStateDefinitionSchema = z.object({
  slot: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
  next: z.string().min(1).optional(),
  transitions: z.record(z.string().min(1)).optional(),
  tool: toolDefinitionSchema.optional(),
  terminal: z.boolean().default(false)
});

export const flowDefinitionSchema = z.object({
  name: z.string().min(1),
  intent: z.string().min(1),
  initial_state: z.string().min(1),
  states: z.record(flowStateDefinitionSchema)
});

export type ToolStateDefinition = z.infer<typeof toolDefinitionSchema>;
export type FlowStateDefinition = z.infer<typeof flowStateDefinitionSchema>;
export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;

export type FlowRuntimeState = {
  flowName: string;
  flowVersion?: number | undefined;
  currentState: FlowStateName;
  slots: Record<string, unknown>;
  completed: boolean;
};

export type FlowSnapshot = {
  flowName: string;
  flowVersion?: number | undefined;
  currentState: FlowStateName;
  slots: Record<string, unknown>;
};

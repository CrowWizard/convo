import { z } from "zod";
import { commercialClaimSchema } from "../policy/evidence/commercial-evidence.js";

export type FlowStateName = string;

const toolDefinitionSchema = z.object({
  name: z.string().min(1),
  input: z.record(z.unknown()).default({})
});

const flowStatePolicySchema = z.object({
  skillIds: z.array(z.string().min(1)).default([]),
  allowedTools: z.array(z.string().min(1)).optional(),
  action: z.string().min(1).optional(),
  style: z.string().min(1).optional(),
  constraints: z.array(z.string().min(1)).optional(),
  riskLevel: z.enum(["low", "medium", "high"]).optional(),
  commercialClaim: commercialClaimSchema.optional(),
  subjectKeySlot: z.string().min(1).optional()
}).strict();

const flowStateSlotPolicySchema = z.object({
  required: z.boolean().optional(),
  sensitivity: z.enum(["low", "medium", "high"]).optional(),
  alternatives: z.array(z.string().min(1)).optional(),
  canSkip: z.boolean().optional(),
  reasonRequired: z.string().min(1).optional()
}).strict().superRefine((policy, context) => {
  if (policy.required !== false && policy.canSkip === true) {
    context.addIssue({code: z.ZodIssueCode.custom, path: ["canSkip"], message: "必填 Slot 不允许 canSkip=true"});
  }
});

export const flowStateDefinitionSchema = z.object({
  slot: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
  slotPolicy: flowStateSlotPolicySchema.optional(),
  next: z.string().min(1).optional(),
  transitions: z.record(z.string().min(1)).optional(),
  tool: toolDefinitionSchema.optional(),
  policy: flowStatePolicySchema.optional(),
  terminal: z.boolean().default(false)
}).superRefine((state, context) => {
  if (state.policy !== undefined && state.tool !== undefined) {
    if (state.policy.allowedTools === undefined || !state.policy.allowedTools.includes(state.tool.name)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["policy", "allowedTools"],
        message: "带 policy 的 Tool state 必须显式授权当前 tool.name"
      });
    }
  }

  if (state.policy?.commercialClaim !== undefined) {
    if (state.tool === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["policy", "commercialClaim"],
        message: "commercialClaim 只能配置在 Tool state"
      });
    }

    if (state.policy.subjectKeySlot === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["policy", "subjectKeySlot"],
        message: "commercialClaim 必须配置 subjectKeySlot"
      });
    }
  }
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

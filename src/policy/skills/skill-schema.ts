import { z } from "zod";
import { conversationActionSchema } from "../../runtime/conversation-action.js";

const nonEmptyString = z.string().trim().min(1).max(500);
const stringList = z.array(nonEmptyString).max(50);

const skillTriggersSchema = z.object({
  intents: stringList.default([]),
  keywords: stringList.default([])
}).strict();

const rendererHintsSchema = z.object({
  tone: z.enum(["warm", "calm", "confident"]).optional(),
  length: z.enum(["short", "medium"]).optional(),
  maxSentences: z.number().int().min(1).max(5).optional(),
  fallbackReplies: z.record(conversationActionSchema, z.string().trim().min(1).max(300)),
  acknowledgeEmotion: z.boolean().optional(),
  useCustomerWords: z.boolean().optional(),
  evidenceFirst: z.boolean().optional(),
  avoidAbsoluteClaims: z.boolean().optional()
}).strict();

const requiredContextSchema = z.object({
  path: nonEmptyString,
  validator: z.enum(["non_empty_string", "approved_evidence"])
}).strict();

const skillActionRuleSchema = z.object({
  path: nonEmptyString,
  gte: z.number().finite(),
  action: conversationActionSchema
}).strict();

const skillLifecycleSchema = z.object({
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  maxTurns: z.number().int().min(1).max(20).optional(),
  enterSignals: stringList.optional(),
  suspendSignals: stringList.optional(),
  resumeSignals: stringList.optional(),
  exitSignals: stringList.optional()
}).strict();

export const skillManifestSchema = z.object({
  id: nonEmptyString.regex(/^[a-z][a-z0-9-]*$/),
  version: z.number().int().positive(),
  mode: z.enum(["realtime", "offline"]),
  kind: z.enum(["primary", "supporting"]),
  priority: z.number().int().default(0),
  triggers: skillTriggersSchema,
  requiredContext: z.array(requiredContextSchema).max(20).default([]),
  stateReads: stringList.default([]),
  stateWrites: stringList.default([]),
  defaultAction: conversationActionSchema,
  actionRules: z.array(skillActionRuleSchema).max(20).default([]),
  allowedActions: z.array(conversationActionSchema).min(1).max(30),
  allowedTools: stringList.default([]),
  constraints: stringList.default([]),
  lifecycle: skillLifecycleSchema.optional(),
  rendererHints: rendererHintsSchema
}).strict().superRefine((skill, context) => {
  if (skill.kind === "supporting" && skill.allowedTools.length > 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["allowedTools"],
      message: "Supporting Skill 不得授予 Tool 权限"
    });
  }

  if (!skill.allowedActions.includes(skill.defaultAction)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["defaultAction"],
      message: "defaultAction 必须包含在 allowedActions 中"
    });
  }

  for (const [index, action] of skill.allowedActions.entries()) {
    if (skill.rendererHints.fallbackReplies[action] === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allowedActions", index],
        message: "每个 allowedAction 都必须配置确定性 fallbackReplies"
      });
    }
  }

  for (const [index, rule] of skill.actionRules.entries()) {
    if (!skill.stateReads.includes(rule.path)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["actionRules", index, "path"],
        message: "规则 path 必须包含在 stateReads 中"
      });
    }

    if (!skill.allowedActions.includes(rule.action)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["actionRules", index, "action"],
        message: "规则 action 必须包含在 allowedActions 中"
      });
    }
  }
});

export type SkillManifest = z.infer<typeof skillManifestSchema>;

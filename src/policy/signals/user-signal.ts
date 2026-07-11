import { z } from "zod";

export const userSignalSchema = z.enum([
  "price_objection",
  "budget_probe",
  "competitor_compare",
  "slot_answer",
  "slot_avoidance",
  "smalltalk",
  "side_question",
  "complaint",
  "impatience",
  "trust_question",
  "purchase_intent",
  "low_intent_bargaining",
  "disengagement"
]);

export type UserSignal = z.infer<typeof userSignalSchema>;

export const userSignalDetectionSchema = z.object({
  signals: z.array(userSignalSchema),
  entities: z.object({
    competitorPrice: z.string().min(1).optional(),
    competitorProduct: z.string().min(1).optional(),
    customerBudget: z.string().min(1).optional(),
    productMentioned: z.string().min(1).optional(),
    quantity: z.string().min(1).optional(),
    targetPrice: z.string().min(1).optional()
  }),
  userMood: z.enum(["neutral", "hesitant", "impatient", "angry", "positive"]).optional(),
  isInterruptingActiveFlow: z.boolean(),
  isAnsweringActiveSlot: z.boolean()
});

export type UserSignalDetection = z.infer<typeof userSignalDetectionSchema>;

export const emptyUserSignalDetection: UserSignalDetection = {
  signals: [],
  entities: {},
  isInterruptingActiveFlow: false,
  isAnsweringActiveSlot: false
};

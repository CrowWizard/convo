import type { UserSignal, UserSignalDetection } from "../signals/user-signal.js";

export type ConversationRhythmState = {
  botQuestionStreak: number;
  botExplanationStreak: number;
  userShortReplyStreak: number;
  userAvoidanceStreak: number;
  lastBotAction?: string;
  lastUserSignal?: UserSignal;
  frictionScore: number;
};

export function defaultConversationRhythmState(): ConversationRhythmState {
  return {
    botQuestionStreak: 0,
    botExplanationStreak: 0,
    userShortReplyStreak: 0,
    userAvoidanceStreak: 0,
    frictionScore: 0
  };
}

export function updateRhythmForUserMessage(
  current: ConversationRhythmState,
  text: string,
  detection: UserSignalDetection | undefined
): ConversationRhythmState {
  const signals = detection?.signals ?? [];
  const primarySignal = signals[0];
  const shortReply = isShortReply(text);
  const avoidance = signals.includes("slot_avoidance") || signals.includes("disengagement");
  const frictionDelta = signals.filter((signal) => [
    "complaint",
    "impatience",
    "slot_avoidance",
    "disengagement"
  ].includes(signal)).length;

  const next: ConversationRhythmState = {
    ...current,
    userShortReplyStreak: shortReply ? current.userShortReplyStreak + 1 : 0,
    userAvoidanceStreak: avoidance ? current.userAvoidanceStreak + 1 : 0,
    frictionScore: Math.max(0, current.frictionScore + frictionDelta)
  };
  if (primarySignal !== undefined) next.lastUserSignal = primarySignal;
  else if (current.lastUserSignal !== undefined) next.lastUserSignal = current.lastUserSignal;
  return next;
}

export function updateRhythmForBotReply(
  current: ConversationRhythmState,
  reply: string,
  action: string
): ConversationRhythmState {
  const asksQuestion = /[？?]/.test(reply);
  const explains = reply.length >= 42 || /因为|所以|主要|原因|建议/.test(reply);

  return {
    ...current,
    botQuestionStreak: asksQuestion ? current.botQuestionStreak + 1 : 0,
    botExplanationStreak: explains ? current.botExplanationStreak + 1 : 0,
    lastBotAction: action
  };
}

export function isShortReply(text: string): boolean {
  const normalized = text.trim().replace(/[\s，。！？!?、,.]/g, "");
  return normalized.length > 0 && normalized.length < 6;
}

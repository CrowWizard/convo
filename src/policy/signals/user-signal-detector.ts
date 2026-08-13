import type { RuntimeContext } from "../../runtime/runtime-context.js";
import { emptyUserSignalDetection, type UserSignal, type UserSignalDetection } from "./user-signal.js";

export class UserSignalDetector {
  public detect(context: RuntimeContext): UserSignalDetection {
    try {
      return detectUserSignal(context.message.message, context.session.activeFlow?.currentState !== undefined);
    } catch {
      return emptyUserSignalDetection;
    }
  }
}

export function detectUserSignal(text: string, hasActiveFlow = false): UserSignalDetection {
  const normalized = text.trim().toLocaleLowerCase();
  const signals: UserSignal[] = [];
  const entities: UserSignalDetection["entities"] = {};

  addSignal(signals, /太贵|贵了|便宜点|少点|优惠点|降价|预算不够/.test(normalized), "price_objection");
  addSignal(signals, /最低多少|最低价|底价|最低能?到?多少|就说最低/.test(normalized), "budget_probe");
  addSignal(signals, /别人家|其他家|隔壁|竞品|同行|更便宜/.test(normalized), "competitor_compare");
  addSignal(signals, /先不说|等会再说|回头再说|这个先放|以后再说|别问了/.test(normalized), "slot_avoidance");
  addSignal(signals, /几点下班|今天上班|营业时间|什么时候下班|有人吗/.test(normalized), "side_question");
  addSignal(signals, /你好|您好|在吗|哈喽|hello/.test(normalized), "smalltalk");
  addSignal(signals, /算了|不要了|不用了|先这样|不买了/.test(normalized), "disengagement");
  addSignal(signals, /马上下单|可以就拍|现在下单|能买|我要买|就下单/.test(normalized), "purchase_intent");
  addSignal(signals, /真假|正品|售后|靠谱|可信|凭什么|资质|保证/.test(normalized), "trust_question");
  addSignal(signals, /投诉|不满意|太差|坑人|骗人/.test(normalized), "complaint");
  addSignal(signals, /快点|赶紧|别问了|烦|急着|马上要/.test(normalized), "impatience");

  if (signals.includes("price_objection") && !signals.includes("purchase_intent")) {
    addSignal(signals, /随便问问|看看|了解下|先问问/.test(normalized), "low_intent_bargaining");
  }

  const price = /(?:别人家|其他家|隔壁|竞品|同行)?\s*(\d+(?:\.\d+)?)\s*(?:元|块|rmb|￥)/i.exec(text);
  if (price?.[1] !== undefined) {
    if (signals.includes("competitor_compare")) entities.competitorPrice = price[1];
    else entities.targetPrice = price[1];
  }

  const budget = /预算(?:是|就|大概)?\s*(\d+(?:\.\d+)?)\s*(?:元|块|rmb|￥)?/i.exec(text);
  if (budget?.[1] !== undefined) entities.customerBudget = budget[1];

  const quantity = /(\d+)\s*(?:个|件|套|台|单|份)/.exec(text);
  if (quantity?.[1] !== undefined) entities.quantity = quantity[1];

  const isAnsweringActiveSlot = hasActiveFlow && signals.length === 0 && normalized.length > 0;
  if (isAnsweringActiveSlot) signals.push("slot_answer");

  return {
    signals,
    entities,
    userMood: moodForSignals(signals),
    isInterruptingActiveFlow: hasActiveFlow && signals.some((signal) => signal !== "slot_answer"),
    isAnsweringActiveSlot
  };
}

function addSignal(signals: UserSignal[], enabled: boolean, signal: UserSignal): void {
  if (enabled && !signals.includes(signal)) signals.push(signal);
}

function moodForSignals(signals: UserSignal[]): UserSignalDetection["userMood"] {
  if (signals.includes("complaint")) return "angry";
  if (signals.includes("impatience")) return "impatient";
  if (signals.includes("purchase_intent")) return "positive";
  if (signals.includes("price_objection") || signals.includes("trust_question")) return "hesitant";
  return "neutral";
}

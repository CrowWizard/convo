import type { IntentRecognitionAdapter, IntentRecognitionResult } from "./intent-recognition-adapter.js";

export class RuleBasedIntentRecognitionAdapter implements IntentRecognitionAdapter {
  private readonly allowedIntents: ReadonlySet<string> | undefined;

  public constructor(allowedIntents?: Iterable<string>) {
    const values = allowedIntents === undefined ? undefined : [...allowedIntents].filter((intent) => intent.length > 0);
    this.allowedIntents = values === undefined ? undefined : new Set(values);
  }

  public async recognize(text: string): Promise<IntentRecognitionResult | undefined> {
    const normalized = text.toLowerCase();

    if (/退货|退款|return|refund/.test(normalized)) {
      return this.allow({ intent: "return_product", confidence: 0.9 });
    }

    if (/物流|快递|运单|shipping|shipment|track/.test(normalized)) {
      return this.allow({ intent: "query_shipping", confidence: 0.9 });
    }

    if (/claude|gpt|gemini|seedance|ccamx|windsurf|image2|4\.7|4\.8|通道|端口|有吗|有货|多少钱|价格|并发|跑量|高缓存|无缓存/.test(normalized)) {
      const result: IntentRecognitionResult = { intent: "query_product", confidence: 0.85 };
      const specMatch = normalized.match(/(claude|gpt|gemini|seedance|ccamx|windsurf|image2|4\.7|4\.8)/g);
      if (specMatch !== null) {
        result.data = { product_spec: specMatch.join(" ") };
      }
      if (/大量|跑量|稳定/.test(normalized) && result.data !== undefined) {
        result.data.quantity_hint = "大量";
      }
      return this.allow(result);
    }

    if (/测试|试用|免费额度|体验|先试/.test(normalized)) {
      return this.allow({ intent: "request_test_quota", confidence: 0.85 });
    }

    if (/下单|采购|合作|量大|私聊|买|要接/.test(normalized)) {
      return this.allow({ intent: "bulk_order", confidence: 0.85 });
    }

    if (/你好|在吗|做什么|介绍|怎么合作|有什么/.test(normalized)) {
      return this.allow({ intent: "greeting", confidence: 0.8 });
    }

    if (/状态|可用|挂了|慢|延迟|报错|429|超时/.test(normalized)) {
      return this.allow({ intent: "query_api_status", confidence: 0.85 });
    }

    return undefined;
  }

  private allow(result: IntentRecognitionResult): IntentRecognitionResult | undefined {
    if (this.allowedIntents === undefined || this.allowedIntents.has(result.intent)) {
      return result;
    }

    return undefined;
  }
}

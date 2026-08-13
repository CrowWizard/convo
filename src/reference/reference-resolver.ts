import type { RuntimeContext } from "../runtime/runtime-context.js";
import { locateProductAttribute, productAttributeForText } from "./product-attribute-spec.js";
import { ReferencePolicy } from "./reference-policy.js";
import type { ProductAnswerField, ReferenceEntity, ReferenceResolution } from "./reference-types.js";

const ordinalPattern = /(?:第\s*)?([一二三四五六七八九十]|\d+)\s*(?:款|个|项|件)/;
const productPronounPattern = /(这款|这件|它|这个|那个|上一个商品|上一款|刚才那款)/;
const genericRelativePattern = /(刚才的|上一个|前面那个)/;
const explicitProductRelativePattern = /(上一个商品|上一款|刚才那款)/;

export class ReferenceResolver {
  public constructor(private readonly policy = new ReferencePolicy()) {}

  public resolve(context: RuntimeContext): ReferenceResolution {
    const text = context.message.message.replace(/\s/g, "");
    const attribute = productAttributeForText(text);
    const locator = locateProductAttribute(text);
    const ordinal = parseOrdinal(text);
    if (genericRelativePattern.test(text) && !explicitProductRelativePattern.test(text)) {
      return this.resolveRelative(context);
    }
    const isProductReference = ordinal !== undefined || productPronounPattern.test(text) || locator !== undefined;

    if (isProductReference) return this.resolveProduct(context, text, ordinal, locator, attribute?.key);
    return { status: "unresolved" };
  }

  private resolveProduct(
    context: RuntimeContext,
    text: string,
    ordinal: number | undefined,
    locator: ReturnType<typeof locateProductAttribute>,
    mentionedAttributeKey?: string
  ): ReferenceResolution {
    const usesPronoun = productPronounPattern.test(text);
    let candidates = ordinal === undefined && locator === undefined && usesPronoun
      ? this.focusedProduct(context) === undefined ? [] : [this.focusedProduct(context)!]
      : this.recentProducts(context);
    if (usesPronoun && ordinal === undefined && locator === undefined && candidates.length === 0) {
      return { status: "unresolved" };
    }
    if (ordinal !== undefined) {
      const ordinalCandidate = candidates[ordinal - 1];
      candidates = ordinalCandidate === undefined ? [] : [ordinalCandidate];
    }
    if (locator !== undefined) {
      candidates = candidates.filter((entity) => attributeMatches(entity, locator.key, locator.normalizedValue));
    }
    if (candidates.length === 0 && ordinal === undefined && locator === undefined) {
      const focus = this.focusedProduct(context);
      if (focus !== undefined) candidates = [focus];
    }
    if (candidates.length === 1) {
      const entity = candidates[0];
      if (entity === undefined) return { status: "unresolved" };
      if (!this.policy.canReuse(entity, context)) return { status: "blocked", reason: "sensitive_reference" };
      entity.lastMentionedAt = new Date().toISOString();
      context.session.referenceState.focus = { entityId: entity.id, kind: "product" };
      const locatedBy = locator !== undefined
        ? { type: "attribute" as const, locator }
        : ordinal !== undefined ? { type: "ordinal" as const } : { type: "focus" as const };
      return {
        status: "resolved",
        entity,
        slotName: "product_id",
        productRequest: {
          productId: entity.stableKey ?? "",
          locatedBy,
          requestedFields: requestedProductFields(text, mentionedAttributeKey)
        }
      };
    }
    return { status: "ambiguous", reason: candidates.length === 0 ? "no_matching_product" : "multiple_matching_products" };
  }

  private resolveRelative(context: RuntimeContext): ReferenceResolution {
    const kind = relativeKind(context.message.message);
    const candidates = context.session.referenceState.entities
      .filter((entity) => kind === undefined || entity.kind === kind)
      .filter((entity) => this.policy.canReuse(entity, context))
      .slice(-5);
    if (candidates.length === 1) {
      const entity = candidates[0];
      if (entity === undefined) return { status: "unresolved" };
      const slotName = slotForKind(entity.kind);
      return slotName === undefined ? { status: "unresolved" } : { status: "resolved", entity, slotName };
    }
    return { status: "ambiguous", reason: candidates.length === 0 ? "no_recent_entity" : "multiple_recent_entities" };
  }

  private recentProducts(context: RuntimeContext): ReferenceEntity[] {
    const batch = context.session.referenceState.presentationBatches.at(-1);
    if (batch === undefined || batch.kind !== "product") return [];
    return batch.entityIds.flatMap((id) => {
      const entity = context.session.referenceState.entities.find((item) => item.id === id);
      return entity?.kind === "product" ? [entity] : [];
    });
  }

  private focusedProduct(context: RuntimeContext): ReferenceEntity | undefined {
    const focus = context.session.referenceState.focus;
    if (focus?.kind !== "product") return undefined;
    return context.session.referenceState.entities.find((entity) => entity.id === focus.entityId);
  }
}

function relativeKind(text: string): ReferenceEntity["kind"] | undefined {
  if (/地址/.test(text)) return "address";
  if (/时间|时段|预约/.test(text)) return "time";
  if (/订单|运单/.test(text)) return "order";
  if (/联系方式|电话|手机|邮箱/.test(text)) return "contact";
  if (/服务|项目/.test(text)) return "service";
  return undefined;
}

function parseOrdinal(text: string): number | undefined {
  const match = text.match(ordinalPattern);
  if (match?.[1] === undefined) return undefined;
  const chinese = "一二三四五六七八九十".indexOf(match[1]);
  return chinese >= 0 ? chinese + 1 : Number(match[1]);
}

function attributeMatches(entity: ReferenceEntity, key: string, expected: string): boolean {
  const value = entity.locatorAttributes?.[key] ?? entity.attributes?.[key];
  if (typeof value !== "string" && typeof value !== "number") return false;
  return normalizeAttributeValue(key, String(value)).includes(expected.toLowerCase());
}

function normalizeAttributeValue(key: string, value: string): string {
  const normalized = value.replace(/\s/g, "").toLowerCase();
  if (key === "material") return normalized.replace(/木质/g, "木制").replace(/不锈钢|钢制/g, "金属").replace(/塑胶/g, "塑料");
  if (key === "color") return normalized.replace(/色|款/g, "");
  return normalized;
}

function requestedProductFields(text: string, mentionedAttributeKey?: string): ProductAnswerField[] {
  const fields: ProductAnswerField[] = [];
  if (/多少钱|价格|售价/.test(text)) fields.push("price");
  if (/有货|库存|还能买/.test(text)) fields.push("stock");
  if (/什么材质|什么材料|材质是|材料是/.test(text) || mentionedAttributeKey === "material" && /什么|哪种/.test(text)) fields.push("material");
  if (/什么颜色|哪些颜色|哪种颜色|颜色是/.test(text)) fields.push("color");
  if (/什么尺寸|多大|什么码|哪个码|尺寸是/.test(text)) fields.push("size");
  if (/什么规格|型号/.test(text)) fields.push("spec");
  if (/叫什么|哪一款/.test(text)) fields.push("name");
  return [...new Set(fields)];
}

function slotForKind(kind: ReferenceEntity["kind"]): string | undefined {
  const slots: Partial<Record<ReferenceEntity["kind"], string>> = {
    address: "service_address",
    time: "expected_visit_time",
    order: "orderId",
    contact: "contact_info",
    service: "service_need"
  };
  return slots[kind];
}

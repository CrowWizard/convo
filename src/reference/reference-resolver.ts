import type { RuntimeContext } from "../runtime/runtime-context.js";
import { productAttributeForText } from "./product-attribute-spec.js";
import { ReferencePolicy } from "./reference-policy.js";
import type { ReferenceEntity, ReferenceResolution } from "./reference-types.js";

const ordinalPattern = /(?:第\s*)?([一二三四五六七八九十]|\d+)\s*(?:款|个|项|件)/;
const productPronounPattern = /(这款|这件|它|这个|那个|上一个商品|上一款|刚才那款)/;
const genericRelativePattern = /(刚才的|上一个|前面那个)/;

export class ReferenceResolver {
  public constructor(private readonly policy = new ReferencePolicy()) {}

  public resolve(context: RuntimeContext): ReferenceResolution {
    const text = context.message.message.replace(/\s/g, "");
    const attribute = productAttributeForText(text);
    const ordinal = parseOrdinal(text);
    const isProductReference = ordinal !== undefined || productPronounPattern.test(text) || attribute !== undefined;

    if (isProductReference) return this.resolveProduct(context, text, ordinal, attribute?.key);
    if (genericRelativePattern.test(text)) return this.resolveRelative(context);
    return { status: "unresolved" };
  }

  private resolveProduct(context: RuntimeContext, text: string, ordinal?: number, attributeKey?: string): ReferenceResolution {
    const usesPronoun = productPronounPattern.test(text);
    let candidates = ordinal === undefined && attributeKey === undefined && usesPronoun
      ? this.focusedProduct(context) === undefined ? [] : [this.focusedProduct(context)!]
      : this.recentProducts(context);
    if (ordinal !== undefined) {
      const ordinalCandidate = candidates[ordinal - 1];
      candidates = ordinalCandidate === undefined ? [] : [ordinalCandidate];
    }
    if (attributeKey !== undefined) {
      const value = attributeValue(text, attributeKey);
      if (value !== undefined) candidates = candidates.filter((entity) => stringAttribute(entity, attributeKey)?.includes(value));
    }
    if (candidates.length === 0 && ordinal === undefined && attributeKey === undefined) {
      const focus = this.focusedProduct(context);
      if (focus !== undefined) candidates = [focus];
    }
    if (candidates.length === 1) {
      const entity = candidates[0];
      if (entity === undefined) return { status: "unresolved" };
      if (!this.policy.canReuse(entity, context)) return { status: "blocked", reason: "sensitive_reference" };
      entity.lastMentionedAt = new Date().toISOString();
      context.session.referenceState.focus = { entityId: entity.id, kind: "product" };
      return { status: "resolved", entity, slotName: "product_id" };
    }
    return { status: "ambiguous", reason: candidates.length === 0 ? "no_matching_product" : "multiple_matching_products" };
  }

  private resolveRelative(context: RuntimeContext): ReferenceResolution {
    const candidates = context.session.referenceState.entities.filter((entity) => this.policy.canReuse(entity, context)).slice(-5);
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

function parseOrdinal(text: string): number | undefined {
  const match = text.match(ordinalPattern);
  if (match?.[1] === undefined) return undefined;
  const chinese = "一二三四五六七八九十".indexOf(match[1]);
  return chinese >= 0 ? chinese + 1 : Number(match[1]);
}

function attributeValue(text: string, key: string): string | undefined {
  if (key !== "material") return undefined;
  const match = text.match(/(木制|木质|金属|塑料|皮质|棉|钢制)(?:的)?(?:那款|这款|那个|产品|商品)?/);
  return match?.[1];
}

function stringAttribute(entity: ReferenceEntity, key: string): string | undefined {
  const value = entity.attributes?.[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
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

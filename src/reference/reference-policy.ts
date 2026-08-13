import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { ReferenceEntity } from "./reference-types.js";

export class ReferencePolicy {
  public canReuse(entity: ReferenceEntity, context: RuntimeContext): boolean {
    if (entity.tenantId !== undefined && entity.tenantId !== context.session.tenantId) return false;
    if (entity.userId !== undefined && entity.userId !== context.session.userId) return false;
    if (entity.sessionId !== undefined && entity.sessionId !== context.session.id) return false;
    if (entity.sensitivity !== "high" && entity.kind !== "order") return true;
    const targetSlot = entity.source.slotName;
    if (targetSlot === undefined) return false;
    return context.temp.referenceTargetSlot === targetSlot;
  }

  public display(entity: ReferenceEntity): string {
    if (entity.sensitivity === "high") return "已记录的信息";
    return entity.display;
  }
}

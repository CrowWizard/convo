import type { RuntimeContext } from "../runtime/runtime-context.js";
import type { ReferenceEntity } from "./reference-types.js";

export class ReferencePolicy {
  public canReuse(entity: ReferenceEntity, context: RuntimeContext): boolean {
    if (entity.sensitivity !== "high") return true;
    return context.session.activeFlow !== undefined;
  }

  public display(entity: ReferenceEntity): string {
    if (entity.sensitivity === "high") return "已记录的信息";
    return entity.display;
  }
}

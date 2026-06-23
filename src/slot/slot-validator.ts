export type SlotValidationResult = {
  valid: boolean;
  errors: string[];
};

export class SlotValidator {
  public validate(slots: Record<string, unknown>): SlotValidationResult {
    const errors: string[] = [];

    for (const [name, value] of Object.entries(slots)) {
      const error = this.validateSlot(name, value);

      if (error !== undefined) {
        errors.push(error);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  private validateSlot(name: string, value: unknown): string | undefined {
    if (name === "email" && (typeof value !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value))) {
      return "email 格式无效";
    }

    if (name === "amount" && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
      return "amount 必须大于 0";
    }

    if ((name === "orderId" || name === "phone") && (typeof value !== "string" || value.length === 0)) {
      return `${name} 不能为空`;
    }

    return undefined;
  }
}

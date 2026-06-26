/**
 * Tailwind className combiner. Lightweight variant of `clsx` — enough for the
 * shadcn-style component variants in this codebase and avoids an extra dep.
 * Object/truthy filtering follows `clsx` semantics.
 */
export type ClassValue =
  | string
  | number
  | null
  | false
  | undefined
  | ClassValue[]
  | { [key: string]: boolean | null | undefined };

export function cn(...inputs: ClassValue[]): string {
  const out: string[] = [];

  const visit = (value: ClassValue): void => {
    if (!value && value !== 0) return;

    if (typeof value === "string" || typeof value === "number") {
      out.push(String(value));
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    if (typeof value === "object") {
      for (const [key, enabled] of Object.entries(value)) {
        if (enabled) out.push(key);
      }
    }
  };

  visit(inputs);
  return out.join(" ");
}
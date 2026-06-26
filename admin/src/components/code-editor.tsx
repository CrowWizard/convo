import { useMemo } from "react";
import { cn } from "@/lib/cn";

/*
 * CodeEditor — monospaced textarea for Flow DSL (YAML) and Tool schema (JSON).
 * Per DESIGN.md §5 Code/DSL Editor: mono font, rounded-md border bg-card shadow-sm,
 * wider line-height for readability. A side validation panel is rendered by callers.
 */
export function CodeEditor({
  value,
  onChange,
  language = "yaml",
  readOnly,
  rows = 16,
  className,
  errorLines
}: {
  value: string;
  onChange?: (next: string) => void;
  language?: "yaml" | "json";
  readOnly?: boolean;
  rows?: number;
  className?: string;
  errorLines?: number[];
}) {
  const errorSet = useMemo(() => new Set(errorLines ?? []), [errorLines]);
  const lines = useMemo(() => value.split("\n"), [value]);

  return (
    <div className={cn("rounded-md border border-input bg-card shadow-sm overflow-hidden", className)}>
      <div className="flex text-xs font-mono leading-relaxed">
        <pre
          aria-hidden="true"
          className="select-none text-right text-muted-foreground/70 py-3 px-2 border-r border-border bg-muted/30"
        >
          {lines.map((_, idx) => (
            <div
              key={idx}
              className={cn("px-1", errorSet.has(idx + 1) && "text-destructive font-semibold")}
            >
              {idx + 1}
            </div>
          ))}
        </pre>
        <textarea
          value={value}
          onChange={onChange ? (e) => onChange(e.target.value) : undefined}
          readOnly={readOnly}
          spellCheck={false}
          rows={rows}
          wrap="off"
          className={cn(
            "flex-1 resize-y bg-transparent px-3 py-3 font-mono text-sm leading-relaxed",
            "focus:outline-none focus:ring-1 focus:ring-ring",
            "disabled:cursor-not-allowed disabled:opacity-50"
          )}
          data-language={language}
        />
      </div>
    </div>
  );
}

/* Pretty-print unknown JSON for schema previews and test result payloads. */
export function JsonView({ value, className }: { value: unknown; className?: string }) {
  const text = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }, [value]);
  return (
    <pre
      className={cn(
        "max-h-72 overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed",
        className
      )}
    >
      {text}
    </pre>
  );
}
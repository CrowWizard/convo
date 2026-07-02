import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, CornerDownLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { visibleNavItems } from "./navigation";
import { useAuth } from "@/lib/auth";
import { useActiveTenant } from "@/lib/use-tenant";

/*
 * CommandBar — CTRL+K large overlay (~50vw / ~50vh) per DESIGN.md §5 Command Bar.
 * Quick jump to any nav item by label or description. Renders bottom hint line.
 */
export function CommandBar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const navigate = useNavigate();
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const navRole = account?.role === "platform_admin" && activeTenantId !== undefined ? "tenant_admin" : account?.role;
  const navItems = useMemo(() => visibleNavItems(navRole), [navRole]);

  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter(
      (i) => i.label.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)
    );
  }, [navItems, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(matched.length - 1, i + 1));
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      }
      if (e.key === "Enter") {
        const target = matched[activeIndex];
        if (target) {
          navigate(target.to);
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, matched, activeIndex, navigate, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4">
      <div className="absolute inset-0 bg-foreground/30" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="命令栏"
        className="relative z-10 flex h-[50vh] w-[50vw] min-w-[420px] max-w-[720px] flex-col overflow-hidden rounded-xl border bg-popover shadow-lg"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Search size={16} className="text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); }}
            placeholder="跳转到 Flow / Tool / 租户配置..."
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul className="flex-1 overflow-y-auto py-1">
          {matched.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">无匹配项</li>
          ) : (
            matched.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => { navigate(item.to); onClose(); }}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors",
                    idx === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60"
                  )}
                >
                  <item.icon size={16} className="text-muted-foreground" />
                  <span className="flex-1">
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-xs text-muted-foreground">{item.description}</span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
        <div className="flex items-center justify-end gap-3 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> 选择</span>
          <span className="inline-flex items-center gap-1"><CornerDownLeft size={11} /> 跳转</span>
          <span><Kbd>Esc</Kbd> 关闭</span>
        </div>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
      {children}
    </kbd>
  );
}

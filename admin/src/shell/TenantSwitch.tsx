import { Building2, ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/lib/auth";
import { useActiveTenant } from "@/lib/use-tenant";

/*
 * TenantSwitch — data-context switcher at the top of the sidebar.
 * Per DESIGN.md "The Tenant Boundary Rule": switches data scope only,
 * never theme tokens. Reads tenant list from Admin API; selection persists in
 * localStorage via useActiveTenant.
 */
export function TenantSwitch() {
  const { account, tenants } = useAuth();
  const { activeTenantId, setActiveTenantId } = useActiveTenant();
  const locked = account?.role === "tenant_admin";

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">租户上下文</span>
      <div className="relative">
        <Building2 size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <select
          aria-label="切换租户上下文"
          value={activeTenantId ?? ""}
          onChange={(e) => setActiveTenantId(e.target.value || undefined)}
          disabled={locked || tenants.length === 0}
          className={cn(
            "h-8 w-full appearance-none rounded-md border border-input bg-transparent pl-8 pr-7 py-1 text-xs shadow-sm",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            "disabled:opacity-50"
          )}
        >
          {locked ? null : <option value="">全局 / 默认</option>}
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <ChevronDown size={14} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
      </div>
      <span className="text-[11px] text-muted-foreground">
        {locked ? "租户管理员固定自身租户" : "选中租户后使用租户菜单"}
      </span>
    </label>
  );
}

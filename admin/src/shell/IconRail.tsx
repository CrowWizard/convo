import { NavLink } from "react-router-dom";
import { visibleNavGroups } from "./navigation";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { useAuth } from "@/lib/auth";
import { useActiveTenant } from "@/lib/use-tenant";

/*
 * IconRail — 3rem vertical icon rail (DESIGN.md §5 Navigation).
 * One icon per nav group (anchor), active uses sidebar-accent. Folded labels
 * surface via Tooltip per DESIGN. The displayed icon is the group's first item;
 * the rail collapses the second-level sidebar separately.
 */
export function IconRail({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const navRole = account?.role === "platform_admin" && activeTenantId !== undefined ? "tenant_admin" : account?.role;
  const navGroups = visibleNavGroups(navRole);
  const groupIcons = navGroups.map((g) => ({ group: g, item: g.items[0] }));

  return (
    <nav
      aria-label="主导航"
      className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r border-border bg-sidebar py-2"
    >
      <div className="flex flex-col items-center gap-1">
        {groupIcons.map(({ group, item }) => (
          <Tooltip key={group.id} label={group.label}>
            <NavLink
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                )
              }
            >
              <item.icon size={18} />
            </NavLink>
          </Tooltip>
        ))}
      </div>

      <Tooltip label={collapsed ? "展开侧栏" : "折叠侧栏"} side="right">
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? "展开侧栏" : "折叠侧栏"}
          className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <RailToggleIcon collapsed={collapsed} />
        </button>
      </Tooltip>
    </nav>
  );
}

function RailToggleIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" className={cn("transition-opacity", collapsed && "opacity-40")} />
    </svg>
  );
}

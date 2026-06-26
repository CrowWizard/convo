import { NavLink } from "react-router-dom";
import { navGroups } from "./navigation";
import { TenantSwitch } from "./TenantSwitch";
import { cn } from "@/lib/cn";

/*
 * Sidebar — 14rem (w-56 ≈ 14rem) collapsible secondary sidebar.
 * Lists nav items grouped by IA. Active uses sidebar-accent. Folded state hides
 * labels; IconRail tooltips cover discoverability (DESIGN.md §5 Navigation).
 */
export function Sidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      aria-label="次级导航"
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-150",
        collapsed ? "w-0 overflow-hidden" : "w-56"
      )}
    >
      <div className="px-3 py-3 border-b border-border">
        <TenantSwitch />
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {navGroups.map((group) => (
          <div key={group.id} className="mb-4">
            <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {group.label}
            </div>
            <ul className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <li key={item.id}>
                  <NavLink
                    to={item.to}
                    end={item.to === "/"}
                    title={item.description}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
                        isActive
                          ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                      )
                    }
                  >
                    <item.icon size={16} className="shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
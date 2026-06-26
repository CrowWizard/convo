import { useEffect, useState, type ReactNode } from "react";
import { IconRail } from "./IconRail";
import { Sidebar } from "./Sidebar";
import { CommandBar } from "./CommandBar";

/*
 * AppShell — outer canvas + nested work area per DESIGN.md §5 Navigation:
 * canvas uses bg-canvas p-1.5, inner work area rounded-lg overflow-hidden bg-background.
 * Hosts IconRail (3rem) + collapsible Sidebar (14rem) + content work area.
 * CTRL+K opens the CommandBar overlay.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const mobile = useMobileGuard();

  return (
    <div className="admin-shell flex h-screen w-screen overflow-hidden bg-canvas p-1.5">
      <IconRail collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
      <div className="flex h-full min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-background shadow-sm">
        <Sidebar collapsed={collapsed} />
        <main className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
          {mobile ? (
            <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">
              <div>
                <p className="font-medium text-foreground">桌面优先控制台</p>
                <p className="mt-2 max-w-sm">convo-admin 为桌面工作流设计，小屏请使用宽度 ≥ 768px 的设备访问以获得完整配置能力。</p>
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-[1180px] px-6 py-6">{children}</div>
            </div>
          )}
        </main>
      </div>
      <CommandBar open={commandOpen} onClose={() => setCommandOpen(false)} />
    </div>
  );
}

/* Small-screen degrade guidance (DESIGN.md Navigation mobile rule). */
function useMobileGuard(): boolean {
  const [mobile, setMobile] = useState(
    typeof window !== "undefined" ? window.matchMedia("(max-width: 768px)").matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const listener = () => setMobile(mq.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);
  return mobile;
}
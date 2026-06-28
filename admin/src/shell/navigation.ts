import {
  LayoutDashboard, Activity, Workflow, Route, Wrench, Cpu, BookOpen, Building2, Settings, PackageSearch, MessageSquare, FileText
} from "lucide-react";
import type { ComponentType } from "react";

export type NavItem = {
  id: string;
  label: string;
  to: string;
  icon: ComponentType<{ size?: number | string; className?: string }>;
  description: string;
  roles?: Array<"platform_admin" | "tenant_admin">;
};

export type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
};

/*
 * Navigation IA per PLAN.md §3. Three logical groups: 运行态 / 引擎配置 / 租户 / 系统.
 * IconRail shows group anchors; Sidebar lists items.
 */
export const navGroups: NavGroup[] = [
  {
    id: "runtime",
    label: "运行态",
    items: [
      { id: "overview", label: "Overview", to: "/", icon: LayoutDashboard, description: "健康与运行指标" },
      { id: "conversations", label: "会话与事件", to: "/conversations", icon: Activity, description: "只读会话回放" },
      { id: "products", label: "Products", to: "/products", icon: PackageSearch, description: "商品目录与 URL 导入" }
    ]
  },
  {
    id: "engine",
    label: "引擎配置",
    items: [
      { id: "flows", label: "Flows", to: "/flows", icon: Workflow, description: "Flow DSL 列表 / 编辑 / 发布" },
      { id: "business-context", label: "业务上下文", to: "/business-context", icon: FileText, description: "租户业务说明与意图识别背景" },
      { id: "intents", label: "Intents", to: "/intents", icon: Route, description: "意图路由与 Adapter 试运行", roles: ["platform_admin"] },
      { id: "tools", label: "Tools", to: "/tools", icon: Wrench, description: "Tool 列表与试运行" },
      { id: "providers-llm", label: "LLM Slot Provider", to: "/providers/llm", icon: Cpu, description: "槽位提取配置", roles: ["platform_admin"] },
      { id: "providers-knowledge", label: "Knowledge Provider", to: "/providers/knowledge", icon: BookOpen, description: "检索配置", roles: ["platform_admin"] },
      { id: "channels", label: "Channels", to: "/channels", icon: MessageSquare, description: "渠道接入与凭证配置" }
    ]
  },
  {
    id: "tenants",
    label: "租户",
    items: [
      { id: "tenants", label: "租户列表", to: "/tenants", icon: Building2, description: "租户与绑定配置", roles: ["platform_admin"] }
    ]
  },
  {
    id: "system",
    label: "系统",
    items: [
      { id: "settings", label: "设置", to: "/settings", icon: Settings, description: "连接信息与管理", roles: ["platform_admin"] }
    ]
  }
];

export const flatNavItems: NavItem[] = navGroups.flatMap((g) => g.items);

export function visibleNavGroups(role: "platform_admin" | "tenant_admin" | undefined): NavGroup[] {
  return navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles === undefined || (role !== undefined && item.roles.includes(role)))
    }))
    .filter((group) => group.items.length > 0);
}

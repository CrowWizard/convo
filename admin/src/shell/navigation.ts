import {
  LayoutDashboard, Activity, Workflow, Route, Wrench, Cpu, BookOpen, Building2, Settings, PackageSearch, MessageSquare, FileText, FlaskConical, KeyRound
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

export type NavRole = "platform_admin" | "tenant_admin";

/*
 * Navigation IA per PLAN.md §3. Three logical groups: 运行态 / 引擎配置 / 租户 / 系统.
 * IconRail shows group anchors; Sidebar lists items.
 */
export const navGroups: NavGroup[] = [
  {
    id: "runtime",
    label: "运行态",
    items: [
      { id: "overview", label: "概览", to: "/", icon: LayoutDashboard, description: "健康与运行指标" },
      { id: "conversations", label: "会话与事件", to: "/conversations", icon: Activity, description: "只读会话回放" },
      { id: "tenant-test", label: "测试", to: "/test", icon: FlaskConical, description: "试聊与基础话术", roles: ["tenant_admin"] },
      { id: "products", label: "商品服务列表", to: "/products", icon: PackageSearch, description: "商品、服务目录与导入", roles: ["tenant_admin"] },
      { id: "product-templates", label: "商品服务模板", to: "/product-templates", icon: PackageSearch, description: "维护全局商品服务模板", roles: ["platform_admin"] }
    ]
  },
  {
    id: "engine",
    label: "引擎配置",
    items: [
      { id: "flows", label: "流程", to: "/flows", icon: Workflow, description: "流程 DSL 列表 / 编辑 / 发布", roles: ["tenant_admin"] },
      { id: "business-context", label: "业务上下文", to: "/business-context", icon: FileText, description: "租户业务说明与意图识别背景", roles: ["tenant_admin"] },
      { id: "intents", label: "意图", to: "/intents", icon: Route, description: "意图路由与适配器试运行", roles: ["tenant_admin"] },
      { id: "tools", label: "工具", to: "/tools", icon: Wrench, description: "工具列表与试运行", roles: ["tenant_admin"] },
      { id: "providers-llm", label: "槽位提取服务", to: "/providers/llm", icon: Cpu, description: "槽位提取配置", roles: ["platform_admin"] },
      { id: "providers-knowledge", label: "知识检索服务", to: "/providers/knowledge", icon: BookOpen, description: "检索配置", roles: ["platform_admin"] },
       { id: "channels", label: "渠道", to: "/channels", icon: MessageSquare, description: "渠道接入与凭证配置", roles: ["tenant_admin"] },
       { id: "applications", label: "应用", to: "/applications", icon: KeyRound, description: "应用与 API Key 管理", roles: ["tenant_admin"] }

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

export function visibleNavGroups(role: NavRole | undefined): NavGroup[] {
  return navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles === undefined || (role !== undefined && item.roles.includes(role)))
    }))
    .filter((group) => group.items.length > 0);
}

export function visibleNavItems(role: NavRole | undefined): NavItem[] {
  return visibleNavGroups(role).flatMap((group) => group.items);
}

import { useAuth } from "@/lib/auth";
import { PageHeader, FieldGroup } from "@/components/page";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SecretField } from "@/components/secret-field";
import { KeyRound, LogOut } from "lucide-react";

/*
 * Settings — minimal 系统页 per PLAN.md §3/§7.
 * Per DESIGN.md §3 Settings: connection info uses black/red reveal, theme stays
 * fixed neutral (not editable). Admin token persists to localStorage via store.
 */
export function SettingsPage() {
  const { account, tenants, logout } = useAuth();

  return (
    <>
      <PageHeader title="系统设置" description="账号会话与连接信息。主题为固定中性色，不可修改。" />
      <div className="mt-5 grid grid-cols-1 gap-5 max-w-2xl">
        <Card>
          <CardHeader>
            <CardTitle><KeyRound size={14} className="mr-1 inline" /> 当前账号</CardTitle>
            <CardDescription>后台通过 httpOnly Cookie 保存会话，前端不存储 token。</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FieldGroup label="Email"><Input value={account?.email ?? ""} readOnly /></FieldGroup>
              <FieldGroup label="Display Name"><Input value={account?.displayName || "未设置"} readOnly /></FieldGroup>
              <FieldGroup label="Role"><Badge variant="outline">{account?.role === "platform_admin" ? "平台管理员" : "租户管理员"}</Badge></FieldGroup>
              <FieldGroup label="可访问租户"><span className="text-sm tabular-nums">{tenants.length}</span></FieldGroup>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void logout()}><LogOut size={14} /> 登出</Button>
              {account?.role === "platform_admin" ? <Badge variant="secondary">可管理后台账号</Badge> : <Badge variant="outline">仅自身租户</Badge>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>连接信息</CardTitle>
            <CardDescription>后端 / Redis / Postgres 连接目标，用于排查配置问题</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <FieldGroup label="Admin API Base"><Input defaultValue="/api/admin" readOnly /></FieldGroup>
              <FieldGroup label="Redis"><SecretField placeholder="由后端环境决定" readOnly /></FieldGroup>
              <FieldGroup label="Postgres"><SecretField placeholder="由后端环境决定" readOnly /></FieldGroup>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">敏感连接信息默认隐藏；需要排查时由后端环境暴露。</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>主题</CardTitle>
            <CardDescription>后台采用克制中性色，租户切换不改变主题色</CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant="outline">固定 · Restrained neutral</Badge>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

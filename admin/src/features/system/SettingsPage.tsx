import { useEffect, useState } from "react";
import { adminTokenStore } from "@/lib/api";
import { PageHeader, FieldGroup } from "@/components/page";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SecretField } from "@/components/secret-field";
import { Check, KeyRound } from "lucide-react";

/*
 * Settings — minimal 系统页 per PLAN.md §3/§7.
 * Per DESIGN.md §3 Settings: connection info uses black/red reveal, theme stays
 * fixed neutral (not editable). Admin token persists to localStorage via store.
 */
export function SettingsPage() {
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setToken(adminTokenStore.get() ?? "");
  }, []);

  return (
    <>
      <PageHeader title="系统设置" description="连接信息与管理员凭证。主题为固定中性色，不可修改。" />
      <div className="mt-5 grid grid-cols-1 gap-5 max-w-2xl">
        <Card>
          <CardHeader>
            <CardTitle><KeyRound size={14} className="mr-1 inline" /> Admin Token</CardTitle>
            <CardDescription>静态 admin token，写入 `x-admin-token` 请求头；仅保存在浏览器本地，请勿与公开链接共享。</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup label="Token" helper="保存后所有请求都会自动注入该 token">
              <SecretField value={token} placeholder="未配置" onChange={(e) => { setToken(e.target.value); setSaved(false); }} />
            </FieldGroup>
            <div className="mt-4 flex items-center gap-2">
              <Button variant="primary" size="sm" onClick={() => { adminTokenStore.set(token); setSaved(true); }}>
                保存 Token
              </Button>
              <Button variant="outline" size="sm" onClick={() => { adminTokenStore.clear(); setToken(""); setSaved(false); }}>
                清除
              </Button>
              {saved ? <Badge variant="success"><Check size={12} className="mr-1" /> 已保存</Badge> : null}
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
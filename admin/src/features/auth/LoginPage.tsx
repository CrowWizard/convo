import { FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/page";
import { Input } from "@/components/ui/input";
import { SecretField } from "@/components/secret-field";

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirect = params.get("redirect") || "/";
  const disabled = submitting || !email.trim() || !password;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSubmitting(true);
    setError(null);
    try {
      await auth.login(email.trim(), password);
      navigate(redirect, { replace: true });
    } catch (cause) {
      if (cause instanceof AdminApiError && cause.status === 401) {
        setError("邮箱或密码不正确");
      } else {
        setError("登录暂时不可用，请稍后重试");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-canvas px-6 py-8 text-foreground">
      <main className="mx-auto flex w-full max-w-[420px] flex-col justify-center gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background shadow-sm">
            <KeyRound size={16} className="text-muted-foreground" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Convo Admin</h1>
            <p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">登录后恢复控制台工作区，配置以租户边界隔离。</p>
          </div>
        </div>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>后台登录</CardTitle>
            <CardDescription>使用平台管理员或租户管理员账号。</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-4" onSubmit={submit}>
              <FieldGroup label="邮箱" htmlFor="admin-email">
                <Input
                  id="admin-email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="admin@example.com"
                  disabled={submitting}
                />
              </FieldGroup>
              <FieldGroup label="密码" htmlFor="admin-password">
                <SecretField
                  id="admin-password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting}
                />
              </FieldGroup>
              {error ? <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</p> : null}
              <Button type="submit" variant="primary" size="md" disabled={disabled} className="w-full">
                {submitting ? "登录中..." : "登录"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type ToolDefinition } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary, EmptyState, TableSkeleton } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Table, TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodeEditor, JsonView } from "@/components/code-editor";
import { TestResultCard } from "@/components/test-result";
import { Wrench, Plus, PlayCircle, Pencil } from "lucide-react";
import type { ToolTestResult } from "@/lib/contracts";

export function ToolsPage() {
  const { activeTenantId } = useActiveTenant();
  const { data, loading, error, reload } = useAsync(
    () => adminEndpoints.listTools(activeTenantId).catch(() => []),
    [activeTenantId]
  );
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <>
      <PageHeader title="Tools" description="已注册 Tool 列表，自定义 Tool 通过 Zod schema 登记；强制 dry-run 试运行。"
        actions={<Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> 登记 Tool</Button>} />
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload} isEmpty={(v) => v.length === 0}
        empty={<EmptyState title="暂无 Tool" hint="登记自定义 Tool 或在后端注册内置 Tool。" icon={<Wrench size={22} />} />}>
        {(rows) => (
          <div className="mt-5">
            <Card className="p-0">
              <TableContainer>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>说明</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>租户</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? <TableSkeleton rows={4} cols={5} /> : rows.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-mono text-sm">{t.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-[280px] truncate">{t.description}</TableCell>
                      <TableCell>{t.builtIn ? <Badge variant="secondary">内置</Badge> : <Badge variant="outline">自定义</Badge>}</TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">{t.tenantId}</TableCell>
                      <TableCell>
                        <Link to={`/tools?run=${encodeURIComponent(t.name)}`} className={buttonClasses("outline", "sm")}>
                          <Pencil size={13} /> 试运行
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </TableContainer>
            </Card>

            {rows.length > 0 ? <ToolTestRunner tool={rows[0]} tenantId={activeTenantId} /> : null}
          </div>
        )}
      </AsyncBoundary>

      <CreateToolDialog tenantId={activeTenantId} open={createOpen} onClose={() => { setCreateOpen(false); reload(); }} />
    </>
  );
}

function ToolTestRunner({ tool, tenantId }: { tool: ToolDefinition; tenantId?: string }) {
  const [name, setName] = useState(tool.name);
  const [inputJson, setInputJson] = useState("{}");
  const test = useMutation<ToolTestResult>();

  useEffect(() => { setName(tool.name); }, [tool.name]);

  let parsed: Record<string, unknown> = {};
  let parseError: string | undefined;
  try { parsed = JSON.parse(inputJson); } catch (e) { parseError = e instanceof Error ? e.message : "JSON 无效"; }

  return (
    <Card className="mt-5">
      <CardHeader>
        <CardTitle>试运行 Tool（强制 dry-run）</CardTitle>
        <CardDescription>选择一个已登记的 Tool 并构造输入；预览 schema 后执行 dry-run</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
          <FieldGroup label="Tool">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="searchProducts" />
          </FieldGroup>
          <FieldGroup label="输入 JSON" helper={parseError ? undefined : "Tool inputSchema 校验由后端强制"} error={parseError}>
            <CodeEditor language="json" value={inputJson} onChange={setInputJson} rows={8} />
          </FieldGroup>
        </div>
        <JsonView value={tool.inputSchema} />
        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm"
            disabled={!!parseError || !name.trim() || test.submitting}
            onClick={() => test.submit(() => adminEndpoints.testTool(name, { input: parsed }, tenantId))}>
            <PlayCircle size={14} /> {test.submitting ? "运行中…" : "试运行"}
          </Button>
        </div>
        <TestResultCard
          ok={test.result?.ok}
          latencyMs={test.result?.latencyMs}
          error={test.result?.error ?? test.error?.message}
          data={test.result?.result}
          extra={<Badge variant="outline">dry-run</Badge>}
          title="Tool 试运行结果"
        />
      </CardContent>
    </Card>
  );
}

function CreateToolDialog({ open, onClose, tenantId }: { open: boolean; onClose: () => void; tenantId?: string }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [schemaJson, setSchemaJson] = useState('{\n  "type": "object",\n  "properties": {}\n}');
  const create = useMutation<ToolDefinition>();

  let schema: Record<string, unknown> = {};
  let schemaError: string | undefined;
  try { schema = JSON.parse(schemaJson); } catch (e) { schemaError = e instanceof Error ? e.message : "schema JSON 无效"; }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="登记自定义 Tool"
      description="登记 Tool 的 Zod/JSON Schema；登记后即可在 Flow DSL 引用并试运行。"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
          <Button
            variant="primary" size="sm"
            disabled={!name.trim() || !!schemaError || create.submitting}
            onClick={async () => {
              const res = await create.submit(() =>
                adminEndpoints.createTool({ name: name.trim(), description, inputSchema: schema }, tenantId)
              );
              if (res) onClose();
            }}
          >
            {create.submitting ? "登记中…" : "登记"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FieldGroup label="Tool 名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="searchProducts" />
        </FieldGroup>
        <FieldGroup label="说明">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="resize-y" placeholder="工具用途与副作用说明" />
        </FieldGroup>
        <FieldGroup label="Input Schema (JSON)" error={schemaError}>
          <CodeEditor language="json" value={schemaJson} onChange={setSchemaJson} rows={10} />
        </FieldGroup>
        {create.error ? <p className="text-destructive text-xs">{create.error.message}</p> : null}
      </div>
    </Dialog>
  );
}

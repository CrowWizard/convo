import { useEffect, useState } from "react";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { adminEndpoints, type ToolDefinition } from "@/lib/endpoints";
import { PageHeader, FieldGroup } from "@/components/page";
import { AsyncBoundary, EmptyState, TableSkeleton } from "@/components/state-view";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { TableContainer, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  const [selectedTool, setSelectedTool] = useState<ToolDefinition | null>(null);

  return (
    <>
      <PageHeader
        title="Tools"
        description="当前租户自己的 Tool，用于把 Flow 收集到的结构化信息交给后端服务。"
        actions={<Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> 登记 Tool</Button>}
      />
      <p className="mt-3 text-sm text-muted-foreground">
        只显示当前租户 Tool。系统内置能力仍可在 Flow 中使用，但不在这里管理。
      </p>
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
                    <TableHead>租户</TableHead>
                    <TableHead>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? <TableSkeleton rows={4} cols={5} /> : rows.map((tool) => (
                    <TableRow key={tool.id} className="cursor-pointer" onClick={() => setSelectedTool(tool)}>
                      <TableCell className="font-mono text-sm">{tool.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-[280px] truncate">{tool.description}</TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">{tool.tenantId}</TableCell>
                      <TableCell>
                        <Button size="sm" onClick={(event) => { event.stopPropagation(); setSelectedTool(tool); }}>
                          <Pencil size={13} /> 查看
                        </Button>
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

      <ToolDialog
        tenantId={activeTenantId}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={() => { setCreateOpen(false); reload(); }}
        mode="create"
      />
      <ToolDialog
        tenantId={activeTenantId}
        open={selectedTool !== null}
        onClose={() => setSelectedTool(null)}
        onSaved={() => { setSelectedTool(null); reload(); }}
        mode="edit"
        tool={selectedTool ?? undefined}
      />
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
          title="Tool 试运行结果"
        />
      </CardContent>
    </Card>
  );
}

function ToolDialog({
  open,
  onClose,
  tenantId,
  mode,
  tool,
  onSaved
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  tenantId?: string;
  mode: "create" | "edit";
  tool?: ToolDefinition;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [schemaJson, setSchemaJson] = useState(defaultToolSchemaJson);
  const save = useMutation<ToolDefinition>();

  useEffect(() => {
    if (!open) return;
    setName(tool?.name ?? "");
    setDescription(tool?.description ?? "");
    setSchemaJson(tool ? JSON.stringify(tool.inputSchema, null, 2) : defaultToolSchemaJson);
  }, [open, tool]);

  let schema: Record<string, unknown> = {};
  let schemaError: string | undefined;
  try { schema = JSON.parse(schemaJson); } catch (e) { schemaError = e instanceof Error ? e.message : "schema JSON 无效"; }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === "create" ? "登记 Tool" : `Tool · ${tool?.name ?? ""}`}
      description="登记 Tool 的 JSON Schema；登记后即可在 Flow DSL 引用并试运行。"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
          <Button
            variant="primary" size="sm"
            disabled={!name.trim() || !!schemaError || save.submitting}
            onClick={async () => {
              const input = { name: name.trim(), description, inputSchema: schema };
              const result = await save.submit(() => mode === "create"
                ? adminEndpoints.createTool(input, tenantId)
                : adminEndpoints.updateTool(name.trim(), input, tenantId));
              if (result) onSaved();
            }}
          >
            {save.submitting ? "保存中…" : mode === "create" ? "登记" : "保存修改"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FieldGroup label="Tool 名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="searchProducts" disabled={mode === "edit"} />
        </FieldGroup>
        <FieldGroup label="说明">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="resize-y" placeholder="工具用途与副作用说明" />
        </FieldGroup>
        <FieldGroup label="Input Schema (JSON)" error={schemaError}>
          <CodeEditor language="json" value={schemaJson} onChange={setSchemaJson} rows={10} />
        </FieldGroup>
        <div className="rounded-md border border-border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
          Input Schema 用来声明 Flow 调用这个 Tool 时必须传哪些字段。常用字段：`type: object`、`required`、`properties`、字段 `type`、`description`。
          运行时配置里的 `replyField` 仅保留旧版兼容；新 Tool 应优先返回结构化字段，并由 Flow policy 与 renderer 生成客户回复。
        </div>
        {save.error ? <p className="text-destructive text-xs">{save.error.message}</p> : null}
      </div>
    </Dialog>
  );
}

const defaultToolSchemaJson = `{
  "type": "object",
  "required": ["query"],
  "properties": {
    "query": {
      "type": "string",
      "description": "客户需求或搜索关键词"
    }
  }
}`;

import { useState } from "react";
import { Save } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { ProductManualTemplate } from "@/lib/contracts";
import { useAuth } from "@/lib/auth";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

const pageSize = 10;

const blankTemplate = `类型：服务
分类：
名称：
规格：

选项与报价：
报价方式：
库存或预约状态：

详细信息：
说明：
服务或商品范围：
其他信息：

客户需提供信息：
- `;

export function ProductTemplatePage() {
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const tenantScope = account?.role === "platform_admin" ? activeTenantId : undefined;
  const templates = useAsync(
    (signal) => adminEndpoints.listProductManualTemplates(tenantScope, signal),
    [tenantScope]
  );
  const create = useMutation();
  const update = useMutation<ProductManualTemplate>();
  const [name, setName] = useState("");
  const [itemType, setItemType] = useState<"product" | "service">("service");
  const [content, setContent] = useState(blankTemplate);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductManualTemplate | null>(null);
  const [page, setPage] = useState(1);

  const save = async () => {
    const result = await create.submit(() => adminEndpoints.createProductManualTemplate({
      name: name.trim(),
      itemType,
      content: content.trim()
    }));
    if (result) {
      setName("");
      setContent(blankTemplate);
      setPage(1);
      templates.reload();
    }
  };

  const openTemplate = (template: ProductManualTemplate) => {
    if (expandedId === template.id) {
      setExpandedId(null);
      setEditing(null);
      return;
    }
    setExpandedId(template.id);
    setEditing(template);
  };

  const saveEditing = async () => {
    if (editing === null) return;
    const result = await update.submit(() => adminEndpoints.updateProductManualTemplate(editing.id, {
      name: editing.name.trim(),
      itemType: editing.itemType,
      content: editing.content.trim()
    }, tenantScope));
    if (result) {
      setEditing(result);
      templates.reload();
    }
  };

  return (
    <>
      <PageHeader
        title="商品服务模板"
        description="系统模板所有商户可用；切换租户后，列表会同时展示该租户自己的模板。"
      />
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>新增系统模板</CardTitle>
            <CardDescription>模板使用普通中文字段，不需要 JSON 或 YAML。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <FieldGroup label="模板名称">
                <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：本地服务通用模板" />
              </FieldGroup>
              <FieldGroup label="默认类型">
                <Select value={itemType} onChange={(event) => setItemType(event.target.value as "product" | "service")}>
                  <option value="service">服务</option>
                  <option value="product">商品</option>
                </Select>
              </FieldGroup>
            </div>
            <FieldGroup label="模板内容">
              <Textarea rows={18} value={content} onChange={(event) => setContent(event.target.value)} className="resize-y text-sm leading-6" />
            </FieldGroup>
            {create.error ? <p className="text-sm text-destructive">{create.error.message}</p> : null}
            <Button variant="primary" disabled={create.submitting || name.trim().length === 0 || content.trim().length === 0} onClick={save}>
              <Save size={14} /> {create.submitting ? "保存中…" : "保存系统模板"}
            </Button>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>已有模板</CardTitle>
            <CardDescription>每页 10 条。平台管理员切换租户后，可按该租户视角查看系统模板和租户模板。</CardDescription>
          </CardHeader>
          <CardContent>
            <AsyncBoundary loading={templates.loading} error={templates.error} data={templates.data} onRetry={templates.reload}>
              {(rows) => {
                const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
                const currentPage = Math.min(page, totalPages);
                const visibleTemplates = rows.slice(
                  (currentPage - 1) * pageSize,
                  currentPage * pageSize
                );

                return (
                  <div className="space-y-3">
                    {rows.length === 0 ? <p className="text-sm text-muted-foreground">暂无模板。</p> : null}
                    {visibleTemplates.map((template) => (
                      <div key={template.id} className="rounded-lg border border-border bg-background">
                        <button
                          type="button"
                          className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-left"
                          onClick={() => openTemplate(template)}
                        >
                          <span>
                            <span className="text-sm font-medium">{template.name}</span>
                            <span className="mt-1 block text-xs text-muted-foreground">
                              更新于 {new Date(template.updatedAt).toLocaleString("zh-CN")}
                            </span>
                          </span>
                          <span className="flex flex-wrap gap-2">
                            <Badge variant="outline">{template.scope === "system" ? "系统模板" : "租户模板"}</Badge>
                            <Badge variant="secondary">{template.itemType === "service" ? "服务" : "商品"}</Badge>
                          </span>
                        </button>
                        {expandedId === template.id && editing !== null ? (
                          <div className="border-t border-border p-3">
                            <div className="grid gap-4 md:grid-cols-2">
                              <FieldGroup label="模板名称">
                                <Input
                                  value={editing.name}
                                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                                />
                              </FieldGroup>
                              <FieldGroup label="默认类型">
                                <Select
                                  value={editing.itemType}
                                  onChange={(event) => setEditing({
                                    ...editing,
                                    itemType: event.target.value as "product" | "service"
                                  })}
                                >
                                  <option value="service">服务</option>
                                  <option value="product">商品</option>
                                </Select>
                              </FieldGroup>
                            </div>
                            <div className="mt-4">
                              <FieldGroup label="模板内容">
                                <Textarea
                                  rows={12}
                                  value={editing.content}
                                  onChange={(event) => setEditing({ ...editing, content: event.target.value })}
                                  className="resize-y text-sm leading-6"
                                />
                              </FieldGroup>
                            </div>
                            {update.error ? <p className="mt-3 text-sm text-destructive">{update.error.message}</p> : null}
                            <Button
                              className="mt-3"
                              variant="primary"
                              size="sm"
                              disabled={update.submitting || editing.name.trim().length === 0 || editing.content.trim().length === 0}
                              onClick={saveEditing}
                            >
                              <Save size={14} /> {update.submitting ? "保存中…" : "保存修改"}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                    {rows.length > pageSize ? (
                      <div className="flex items-center justify-between pt-2 text-sm text-muted-foreground">
                        <span>第 {currentPage} / {totalPages} 页，共 {rows.length} 条</span>
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={currentPage === 1}
                            onClick={() => setPage(currentPage - 1)}
                          >
                            上一页
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={currentPage === totalPages}
                            onClick={() => setPage(currentPage + 1)}
                          >
                            下一页
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              }}
            </AsyncBoundary>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

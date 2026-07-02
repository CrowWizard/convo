import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { adminEndpoints, type Product } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";
import { buildProductDisplaySections, type ProductDisplaySection } from "./product-display-model";

export function ProductDetailPage() {
  const { id = "" } = useParams();
  const { activeTenantId } = useActiveTenant();
  const product = useAsync((signal) => adminEndpoints.getProduct(id, activeTenantId, signal), [id, activeTenantId]);

  return (
    <>
      <PageHeader
        title="商品服务详情"
        description="编辑商品或服务信息；手动锁定后不会被后续导入覆盖人工字段。"
        actions={<Link to="/products" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>}
      />
      <AsyncBoundary loading={product.loading} error={product.error} data={product.data} onRetry={product.reload}>
        {(row) => <ProductForm product={row} tenantId={activeTenantId} onSaved={product.reload} />}
      </AsyncBoundary>
    </>
  );
}

function ProductForm({ product, tenantId, onSaved }: { product: Product; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState(product);
  const mutation = useMutation<Product>();
  useEffect(() => setForm(product), [product]);
  const attributes = toRecord(form.attributes);
  const facts = getFacts(attributes);
  const skuDetails = getSkuDetails(attributes);
  const displaySections = buildProductDisplaySections(form);
  const save = async () => {
    await mutation.submit(() => adminEndpoints.updateProduct(product.id, {
      category: form.category,
      name: form.name,
      spec: form.spec,
      description: form.description,
      price: form.price,
      stock: form.stock,
      status: form.status,
      sortOrder: form.sortOrder,
      attributes: form.attributes
    }, tenantId));
    onSaved();
  };
  const updateFact = (index: number, patch: Record<string, unknown>) => {
    const nextFacts = facts.map((fact, factIndex) => factIndex === index ? { ...fact, ...patch, source: "manual" } : fact);
    setForm({ ...form, attributes: { ...attributes, facts: nextFacts } });
  };
  const updateSku = (index: number, patch: Record<string, unknown>) => {
    const nextSkuDetails = skuDetails.map((sku, skuIndex) => skuIndex === index ? { ...sku, ...patch } : sku);
    setForm({ ...form, attributes: { ...attributes, skuDetails: nextSkuDetails } });
  };

  return (
    <div className="mt-5 space-y-5">
      <Card className="p-5 space-y-4 max-w-3xl">
        <FieldGroup label="名称">
          <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </FieldGroup>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldGroup label="分类">
            <Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="规格">
            <Input value={form.spec} onChange={(event) => setForm({ ...form, spec: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="价格">
            <Input value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
          </FieldGroup>
          <FieldGroup label="库存">
            <Input value={form.stock} onChange={(event) => setForm({ ...form, stock: event.target.value })} />
          </FieldGroup>
        </div>
        <FieldGroup label="描述">
          <Textarea
            rows={4}
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
          />
        </FieldGroup>
        <FieldGroup label="状态">
          <select
            value={form.status}
            onChange={(event) => setForm({ ...form, status: event.target.value as Product["status"] })}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
          >
            <option value="active">上架</option>
            <option value="inactive">下架</option>
          </select>
        </FieldGroup>
      </Card>
      <ProductSectionsPanel sections={displaySections} />
      <SkuEditor values={skuDetails} onChange={updateSku} />
      <FactsEditor values={facts} onChange={updateFact} />
      <RawAttributes attributes={attributes} />
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存</Button>
    </div>
  );
}

function ProductSectionsPanel({ sections }: { sections: ProductDisplaySection[] }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {sections.map((section) => (
        <Card key={section.id} className="p-5 shadow-sm">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-semibold">{section.title}</h2>
            <p className="text-xs text-muted-foreground">{section.description}</p>
          </div>
          {section.fields.length === 0 ? (
            <p className="mt-4 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              暂无信息。
            </p>
          ) : (
            <dl className="mt-4 grid gap-2">
              {section.fields.map((field, index) => (
                <div key={`${field.key}-${index}`} className="rounded-md border border-border bg-background px-3 py-2">
                  <dt className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{field.key}</span>
                    {field.status ? <Badge variant={factStatusVariant(field.status)}>{factStatusLabel(field.status)}</Badge> : null}
                    {field.answerable === true ? <Badge variant="success">可回复</Badge> : null}
                    {field.answerable === false ? <Badge variant="outline">不回复</Badge> : null}
                  </dt>
                  <dd className="mt-1 break-words text-sm font-medium text-foreground">{field.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ))}
    </div>
  );
}

function SkuEditor({
  values,
  onChange
}: {
  values: Array<Record<string, unknown>>;
  onChange: (index: number, patch: Record<string, unknown>) => void;
}) {
  if (values.length === 0) return null;
  return (
    <Card className="p-5 overflow-x-auto">
      <h2 className="text-sm font-semibold">SKU 明细</h2>
      <table className="mt-3 w-full min-w-[760px] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="border-b py-2 pr-3 font-medium">skuId</th>
            <th className="border-b py-2 pr-3 font-medium">选项</th>
            <th className="border-b py-2 pr-3 font-medium">价格</th>
            <th className="border-b py-2 pr-3 font-medium">库存</th>
            <th className="border-b py-2 pr-3 font-medium">上架</th>
            <th className="border-b py-2 pr-3 font-medium">备注</th>
          </tr>
        </thead>
        <tbody>
          {values.map((sku, index) => (
            <tr key={String(sku.skuId)}>
              <td className="border-b py-2 pr-3 font-mono text-xs">{String(sku.skuId ?? "-")}</td>
              <td className="border-b py-2 pr-3 text-xs">{formatSkuOptions(sku.options)}</td>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(sku.promotionPrice || sku.price || "")} onChange={(event) => onChange(index, { promotionPrice: event.target.value })} /></td>
              <td className="border-b py-2 pr-3">
                <Input
                  className="h-8"
                  value={String(sku.quantity ?? "")}
                  onChange={(event) => onChange(index, quantityPatch(event.target.value))}
                />
              </td>
              <td className="border-b py-2 pr-3"><input type="checkbox" checked={sku.available === true} onChange={(event) => onChange(index, { available: event.target.checked })} /></td>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(sku.note ?? "")} onChange={(event) => onChange(index, { note: event.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function FactsEditor({
  values,
  onChange
}: {
  values: Array<Record<string, unknown>>;
  onChange: (index: number, patch: Record<string, unknown>) => void;
}) {
  if (values.length === 0) return null;
  return (
    <Card className="p-5 overflow-x-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">客服可回复信息</h2>
        <span className="text-xs text-muted-foreground">待确认字段不会进入客服查询工具输出</span>
      </div>
      <table className="mt-3 w-full min-w-[820px] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="border-b py-2 pr-3 font-medium">字段名</th>
            <th className="border-b py-2 pr-3 font-medium">当前值</th>
            <th className="border-b py-2 pr-3 font-medium">状态</th>
            <th className="border-b py-2 pr-3 font-medium">客服可用</th>
            <th className="border-b py-2 pr-3 font-medium">风险原因</th>
          </tr>
        </thead>
        <tbody>
          {values.map((fact, index) => (
            <tr key={`${String(fact.key)}-${index}`}>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(fact.key ?? "")} onChange={(event) => onChange(index, { key: event.target.value })} /></td>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(fact.value ?? "")} onChange={(event) => onChange(index, { value: event.target.value })} /></td>
              <td className="border-b py-2 pr-3">
                <select
                  value={String(fact.status ?? "needs_review")}
                  onChange={(event) => onChange(index, { status: event.target.value, answerable: event.target.value === "approved" })}
                  className="h-8 rounded-md border border-input bg-background px-2 shadow-sm"
                >
                  <option value="approved">可回复</option>
                  <option value="needs_review">待确认</option>
                  <option value="rejected">不回复</option>
                </select>
              </td>
              <td className="border-b py-2 pr-3"><input type="checkbox" checked={fact.answerable === true} onChange={(event) => onChange(index, { answerable: event.target.checked })} /></td>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(fact.reason ?? "")} onChange={(event) => onChange(index, { reason: event.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function RawAttributes({ attributes }: { attributes: Record<string, unknown> }) {
  const raw = JSON.stringify({
    seller: attributes.seller,
    media: attributes.media,
    detailAttributes: attributes.detailAttributes,
    rawStructuredHints: attributes.rawStructuredHints
  }, null, 2);
  return (
    <Card className="p-5">
      <details>
        <summary className="cursor-pointer text-sm font-semibold">原始抓取信息</summary>
        <pre className="mt-3 max-h-80 overflow-auto rounded-md bg-muted/30 p-3 text-xs leading-5">{raw}</pre>
      </details>
    </Card>
  );
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function getFacts(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(attributes.facts) ? attributes.facts.map(toRecord) : [];
}

function getSkuDetails(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(attributes.skuDetails) ? attributes.skuDetails.map(toRecord) : [];
}

function formatSkuOptions(value: unknown): string {
  if (!Array.isArray(value)) return "-";
  const text = value
    .map(toRecord)
    .map((option) => String(option.value ?? option.name ?? ""))
    .filter(Boolean)
    .join(" / ");
  return text.length > 0 ? text : "-";
}

function quantityPatch(value: string): Record<string, unknown> {
  const trimmed = value.trim();
  if (trimmed.length === 0) return { quantity: undefined };
  const quantity = Number(trimmed);
  return Number.isFinite(quantity) && quantity <= 0 ? { quantity, available: false } : { quantity };
}

function factStatusVariant(status: string) {
  if (status === "approved") return "success";
  if (status === "rejected") return "outline";
  return "draft";
}

function factStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    approved: "已确认",
    needs_review: "待确认",
    rejected: "不使用"
  };
  return labels[status] ?? status;
}

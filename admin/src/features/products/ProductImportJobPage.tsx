import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ExternalLink, ImageIcon } from "lucide-react";
import { PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import type { ProductImportPreviewItem } from "@/lib/contracts";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";

type PreviewProductTextField = "category" | "name" | "spec" | "description" | "price" | "stock";

export function ProductImportJobPage() {
  const { jobId = "" } = useParams();
  const [action, setAction] = useState("");
  const job = useAsync((signal) => adminEndpoints.getProductImportJob(jobId, signal), [jobId]);
  const preview = useAsync((signal) => adminEndpoints.getProductImportPreview(jobId, signal), [jobId]);
  const mutation = useMutation<{ ok: boolean; appliedCount: number }>();
  const rows = useMemo(
    () => (preview.data ?? []).filter((item) => !action || item.action === action),
    [action, preview.data]
  );

  return (
    <>
      <PageHeader
        title="导入任务预览"
        description="预览确认后才写入 products 表，skip_locked 和 invalid 不会应用。"
        actions={
          <>
            <Link to="/products" className={buttonClasses("outline", "sm")}>
              <ArrowLeft size={14} /> 返回
            </Link>
            <Button
              variant="primary"
              size="sm"
              disabled={job.data?.status !== "succeeded" || mutation.submitting}
              onClick={() => mutation.submit(() => adminEndpoints.applyProductImportJob(jobId)).then(job.reload)}
            >
              应用预览
            </Button>
          </>
        }
      />
      <AsyncBoundary loading={job.loading} error={job.error} data={job.data} onRetry={job.reload}>
        {(detail) => (
          <Card className="mt-5 p-5 grid gap-3 md:grid-cols-4">
            <Stat
              label="状态"
              value={(
                <Badge variant={jobStatusVariant(detail.status)}>
                  {detail.status}
                </Badge>
              )}
            />
            <Stat label="来源" value={detail.kind} />
            <Stat label="开始" value={detail.startedAt ?? "-"} />
            <Stat label="结束" value={detail.finishedAt ?? "-"} />
            {detail.errorMessage ? (
              <p className="md:col-span-4 text-sm text-destructive">{detail.errorMessage}</p>
            ) : null}
          </Card>
        )}
      </AsyncBoundary>
      <div className="mt-4 flex items-center gap-2">
        <select
          value={action}
          onChange={(event) => setAction(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
        >
          <option value="">全部 action</option>
          <option value="create">create</option>
          <option value="update">update</option>
          <option value="skip_locked">skip_locked</option>
          <option value="invalid">invalid</option>
        </select>
        {mutation.result ? (
          <span className="text-sm text-muted-foreground">已应用 {mutation.result.appliedCount} 项</span>
        ) : null}
        {mutation.error ? <span className="text-sm text-destructive">{mutation.error.message}</span> : null}
      </div>
      <AsyncBoundary loading={preview.loading} error={preview.error} data={rows} onRetry={preview.reload}>
        {(items) => (
          <PreviewList items={items} jobId={jobId} onSaved={preview.reload} />
        )}
      </AsyncBoundary>
    </>
  );
}

function PreviewList({ items, jobId, onSaved }: { items: ProductImportPreviewItem[]; jobId: string; onSaved: () => void }) {
  if (items.length === 0) {
    return (
      <Card className="mt-4 p-8 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border bg-muted/30 text-muted-foreground">
          <ImageIcon size={18} />
        </div>
        <div className="mt-3 text-sm font-medium">当前筛选下没有预览项</div>
        <p className="mt-1 text-sm text-muted-foreground">切换 action 过滤条件查看其他商品。</p>
      </Card>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {items.map((item) => <PreviewCard key={item.id} item={item} jobId={jobId} onSaved={onSaved} />)}
    </div>
  );
}

function PreviewCard({ item, jobId, onSaved }: { item: ProductImportPreviewItem; jobId: string; onSaved: () => void }) {
  const [product, setProduct] = useState(item.product);
  const saveMutation = useMutation<ProductImportPreviewItem>();
  useEffect(() => setProduct(item.product), [item.product]);

  const attributes = toRecord(product.attributes);
  const imageUrl = firstString(getArray(attributes, "mainImages"))
    || firstString(getArray(attributes, "images"))
    || firstString(getArray(attributes, "descImages"));
  const skuOptions = getArray(attributes, "skuOptions").map(String).slice(0, 8);
  const detailAttributes = toStringRecord(attributes.detailAttributes).slice(0, 8);
  const facts = getFacts(attributes);
  const skuDetails = getSkuDetails(attributes);
  const riskCount = facts.filter((fact) => fact.status === "needs_review").length;
  const hiddenCount = facts.filter((fact) => !fact.answerable || fact.status !== "approved").length;
  const warningTexts = item.warnings.map(String).filter(Boolean);
  const diffKeys = Object.keys(item.diff);
  const sourceUrl = typeof attributes.sourceUrl === "string" ? attributes.sourceUrl : item.sourceUrl;
  const save = async () => {
    await saveMutation.submit(() => adminEndpoints.updateProductImportPreviewItem(jobId, item.id, { product }));
    onSaved();
  };
  const updateProductField = (field: PreviewProductTextField, value: string) => {
    setProduct({ ...product, [field]: value });
  };
  const updateFact = (index: number, patch: Record<string, unknown>) => {
    const nextFacts = facts.map((fact, factIndex) => factIndex === index ? { ...fact, ...patch, source: "manual" } : fact);
    setProduct({ ...product, attributes: { ...attributes, facts: nextFacts } });
  };
  const hideRiskFields = () => {
    const nextFacts = facts.map((fact) => fact.status === "needs_review"
      ? { ...fact, answerable: false, status: "rejected", source: "manual", reason: fact.reason || "人工一键隐藏风险字段" }
      : fact);
    setProduct({ ...product, attributes: { ...attributes, facts: nextFacts } });
  };

  return (
    <Card className="p-0 overflow-hidden">
      <div className="grid gap-0 lg:grid-cols-[180px_minmax(0,1fr)_220px]">
        <div className="border-b bg-muted/20 p-4 lg:border-b-0 lg:border-r">
            <ProductImage src={imageUrl} name={product.name} />
        </div>
        <div className="min-w-0 p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={importActionVariant(item.action)}>{actionLabel(item.action)}</Badge>
                <Badge variant={confidenceVariant(item.confidence)}>{confidenceLabel(item.confidence)}</Badge>
                <span className="text-xs text-muted-foreground font-mono">{item.productId}</span>
              </div>
              <h2 className="mt-2 text-base font-semibold leading-snug">{product.name}</h2>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <EditableFact label="名称" value={product.name} onChange={(value) => updateProductField("name", value)} />
            <EditableFact label="规格" value={product.spec} onChange={(value) => updateProductField("spec", value)} />
            <EditableFact label="价格" value={product.price} onChange={(value) => updateProductField("price", value)} />
            <EditableFact label="库存" value={product.stock} onChange={(value) => updateProductField("stock", value)} />
            <EditableFact label="分类" value={product.category} onChange={(value) => updateProductField("category", value)} />
          </div>
          <Textarea
            className="mt-4 max-w-[72ch]"
            rows={3}
            value={product.description}
            onChange={(event) => updateProductField("description", event.target.value)}
            placeholder="导入描述"
          />
          <div className="mt-4 flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Badge variant={riskCount > 0 ? "draft" : "success"}>待审核字段 {riskCount}</Badge>
            <Badge variant={hiddenCount > 0 ? "secondary" : "success"}>不可回复字段 {hiddenCount}</Badge>
          </div>
          {warningTexts.length > 0 ? <Warnings values={warningTexts} /> : null}
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <ChipSection title="SKU / 规格选项" values={skuOptions} empty="未抽取到 SKU" />
            <AttributeSection values={detailAttributes} />
          </div>
          <SkuDetailsTable values={skuDetails} />
          <FactsEditor values={facts} onChange={updateFact} />
        </div>
        <aside className="border-t bg-muted/15 p-4 text-sm lg:border-l lg:border-t-0">
          <div className="space-y-4">
            <SideBlock label="差异字段" value={diffKeys.join("、") || "无"} mono={diffKeys.length > 0} />
            <SideBlock label="来源平台" value={String(attributes.sourcePlatform ?? item.product.attributes.sourcePlatform ?? "-")} />
            <SideBlock label="Item ID" value={String(attributes.itemId ?? "-")} mono />
            {sourceUrl ? (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline-offset-4 hover:underline"
              >
                打开来源页 <ExternalLink size={12} />
              </a>
            ) : null}
            <div className="space-y-2 pt-2">
              <Button size="sm" variant="primary" onClick={save} disabled={saveMutation.submitting}>保存预览修改</Button>
              <Button size="sm" variant="outline" onClick={hideRiskFields}>一键隐藏风险字段</Button>
              <Button size="sm" variant="ghost" onClick={() => setProduct(item.product)}>恢复抓取值</Button>
              {saveMutation.error ? <p className="text-xs text-destructive">{saveMutation.error.message}</p> : null}
            </div>
          </div>
        </aside>
      </div>
    </Card>
  );
}

function ProductImage({ src, name }: { src: string; name: string }) {
  if (src.length === 0) {
    return (
      <div className="flex aspect-square items-center justify-center rounded-lg border bg-background text-muted-foreground">
        <ImageIcon size={24} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      className="aspect-square w-full rounded-lg border bg-background object-cover"
      loading="lazy"
    />
  );
}

function EditableFact({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="rounded-lg border bg-background px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <Input className="mt-1 h-8" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function SkuDetailsTable({ values }: { values: Array<Record<string, unknown>> }) {
  if (values.length === 0) return null;
  return (
    <section className="mt-4 overflow-x-auto">
      <h3 className="text-xs font-medium text-muted-foreground">SKU 明细</h3>
      <table className="mt-2 w-full min-w-[640px] text-left text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="border-b py-2 pr-3 font-medium">skuId</th>
            <th className="border-b py-2 pr-3 font-medium">选项</th>
            <th className="border-b py-2 pr-3 font-medium">价格</th>
            <th className="border-b py-2 pr-3 font-medium">库存</th>
            <th className="border-b py-2 pr-3 font-medium">状态</th>
          </tr>
        </thead>
        <tbody>
          {values.map((sku) => (
            <tr key={String(sku.skuId)}>
              <td className="border-b py-2 pr-3 font-mono">{String(sku.skuId ?? "-")}</td>
              <td className="border-b py-2 pr-3">{formatSkuOptions(sku.options)}</td>
              <td className="border-b py-2 pr-3">{String(sku.promotionPrice || sku.price || "-")}</td>
              <td className="border-b py-2 pr-3">{sku.quantity !== undefined ? String(sku.quantity) : String(sku.quantityText ?? "-")}</td>
              <td className="border-b py-2 pr-3">
                <Badge variant={sku.available === true ? "success" : "draft"}>{sku.available === true ? "可售" : "无货"}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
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
    <section className="mt-4 overflow-x-auto">
      <h3 className="text-xs font-medium text-muted-foreground">客服可回复字段</h3>
      <table className="mt-2 w-full min-w-[780px] text-left text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="border-b py-2 pr-3 font-medium">字段名</th>
            <th className="border-b py-2 pr-3 font-medium">当前值</th>
            <th className="border-b py-2 pr-3 font-medium">状态</th>
            <th className="border-b py-2 pr-3 font-medium">可回复</th>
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
              <td className="border-b py-2 pr-3">
                <input
                  type="checkbox"
                  checked={fact.answerable === true}
                  onChange={(event) => onChange(index, { answerable: event.target.checked })}
                />
              </td>
              <td className="border-b py-2 pr-3"><Input className="h-8" value={String(fact.reason ?? "")} onChange={(event) => onChange(index, { reason: event.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Warnings({ values }: { values: string[] }) {
  return (
    <div className="mt-4 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2">
      <div className="flex items-center gap-2 text-xs font-medium text-destructive">
        <AlertTriangle size={14} /> 需要确认
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {values.map((value) => (
          <span key={value} className="rounded-md border border-destructive/20 bg-background px-2 py-1 text-xs">
            {value}
          </span>
        ))}
      </div>
    </div>
  );
}

function ChipSection({ title, values, empty }: { title: string; values: string[]; empty: string }) {
  return (
    <section>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {values.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {values.map((value) => (
            <span key={value} className="rounded-md border bg-background px-2 py-1 text-xs">{value}</span>
          ))}
        </div>
      ) : <p className="mt-2 text-xs text-muted-foreground">{empty}</p>}
    </section>
  );
}

function AttributeSection({ values }: { values: Array<[string, string]> }) {
  return (
    <section>
      <h3 className="text-xs font-medium text-muted-foreground">参数</h3>
      {values.length > 0 ? (
        <dl className="mt-2 grid gap-x-3 gap-y-2 text-xs sm:grid-cols-2">
          {values.map(([key, value]) => (
            <div key={key} className="min-w-0 rounded-md border bg-background px-2 py-1.5">
              <dt className="truncate text-muted-foreground" title={key}>{key}</dt>
              <dd className="mt-0.5 truncate font-medium" title={value}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="mt-2 text-xs text-muted-foreground">未抽取到参数</p>}
    </section>
  );
}

function SideBlock({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={mono ? "mt-1 break-all font-mono text-xs" : "mt-1 break-words text-xs font-medium"}>{value}</div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm font-medium">{value}</div>
    </div>
  );
}

function jobStatusVariant(status: string) {
  if (status === "succeeded") return "success";
  if (status === "failed") return "destructive";
  return "outline";
}

function importActionVariant(action: string) {
  if (action === "invalid") return "destructive";
  if (action === "skip_locked") return "draft";
  return "outline";
}

function confidenceVariant(confidence: string) {
  if (confidence === "high") return "success";
  if (confidence === "low") return "draft";
  return "secondary";
}

function actionLabel(action: string) {
  const labels: Record<string, string> = {
    create: "新建",
    update: "更新",
    skip_locked: "跳过锁定",
    invalid: "无效"
  };
  return labels[action] ?? action;
}

function confidenceLabel(confidence: string) {
  const labels: Record<string, string> = { high: "高置信", medium: "中置信", low: "低置信" };
  return labels[confidence] ?? confidence;
}

function toRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function getArray(record: Record<string, unknown>, key: string): unknown[] {
  return Array.isArray(record[key]) ? record[key] : [];
}

function firstString(values: unknown[]): string {
  const value = values.find((item) => typeof item === "string" && item.length > 0);
  return typeof value === "string" ? value : "";
}

function toStringRecord(value: unknown): Array<[string, string]> {
  return Object.entries(toRecord(value))
    .map(([key, item]) => [key, String(item)] as [string, string])
    .filter(([, item]) => item.trim().length > 0);
}

function getFacts(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return getArray(attributes, "facts").map(toRecord);
}

function getSkuDetails(attributes: Record<string, unknown>): Array<Record<string, unknown>> {
  return getArray(attributes, "skuDetails").map(toRecord);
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

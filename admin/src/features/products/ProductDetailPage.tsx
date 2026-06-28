import { useState } from "react";
import { useParams } from "react-router-dom";
import { FieldGroup, PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { adminEndpoints, type Product } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

export function ProductDetailPage() {
  const { id = "" } = useParams();
  const { activeTenantId } = useActiveTenant();
  const product = useAsync((signal) => adminEndpoints.getProduct(id, activeTenantId, signal), [id, activeTenantId]);

  return (
    <>
      <PageHeader title="商品详情" description="编辑人工字段；manualLock 商品不会被后续导入覆盖人工字段。" />
      <AsyncBoundary loading={product.loading} error={product.error} data={product.data} onRetry={product.reload}>
        {(row) => <ProductForm product={row} tenantId={activeTenantId} onSaved={product.reload} />}
      </AsyncBoundary>
    </>
  );
}

function ProductForm({ product, tenantId, onSaved }: { product: Product; tenantId?: string; onSaved: () => void }) {
  const [form, setForm] = useState(product);
  const mutation = useMutation<Product>();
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

  return (
    <Card className="mt-5 p-5 space-y-4 max-w-3xl">
      <FieldGroup label="名称"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></FieldGroup>
      <div className="grid gap-4 md:grid-cols-2">
        <FieldGroup label="分类"><Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></FieldGroup>
        <FieldGroup label="规格"><Input value={form.spec} onChange={(event) => setForm({ ...form, spec: event.target.value })} /></FieldGroup>
        <FieldGroup label="价格"><Input value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></FieldGroup>
        <FieldGroup label="库存"><Input value={form.stock} onChange={(event) => setForm({ ...form, stock: event.target.value })} /></FieldGroup>
      </div>
      <FieldGroup label="描述"><Textarea rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></FieldGroup>
      <FieldGroup label="状态">
        <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as Product["status"] })} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
          <option value="active">active</option>
          <option value="inactive">inactive</option>
        </select>
      </FieldGroup>
      {mutation.error ? <p className="text-sm text-destructive">{mutation.error.message}</p> : null}
      <Button variant="primary" onClick={save} disabled={mutation.submitting}>保存</Button>
    </Card>
  );
}

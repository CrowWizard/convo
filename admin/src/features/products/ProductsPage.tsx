import { Link } from "react-router-dom";
import { useState } from "react";
import { PackageSearch, Plus } from "lucide-react";
import { PageHeader } from "@/components/page";
import { AsyncBoundary, EmptyState } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

export function ProductsPage() {
  const { activeTenantId } = useActiveTenant();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const { data, loading, error, reload } = useAsync(
    (signal) => adminEndpoints.listProducts(activeTenantId, { q, status }, signal),
    [activeTenantId, q, status]
  );

  return (
    <>
      <PageHeader
        title="Products"
        description="商品目录维护，支持搜索、手动 inactive 和 manual lock。"
        actions={<Link to="/products/import" className={buttonClasses("primary", "sm")}><Plus size={14} /> URL 导入</Link>}
      />
      <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
        <Input value={q} onChange={(event) => setQ(event.target.value)} placeholder="搜索商品名、规格或描述" className="md:max-w-xs" />
        <select value={status} onChange={(event) => setStatus(event.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
          <option value="">全部状态</option>
          <option value="active">active</option>
          <option value="inactive">inactive</option>
        </select>
      </div>
      <AsyncBoundary loading={loading} error={error} data={data} onRetry={reload} isEmpty={(rows) => rows.length === 0}
        empty={<EmptyState title="暂无商品" hint="通过 URL 导入任务生成商品，或等待租户商品数据写入。" icon={<PackageSearch size={22} />} />}>
        {(rows) => (
          <Card className="mt-5 p-0">
            <TableContainer>
              <TableHeader>
                <TableRow>
                  <TableHead>商品</TableHead>
                  <TableHead>分类</TableHead>
                  <TableHead>价格</TableHead>
                  <TableHead>库存</TableHead>
                  <TableHead>来源</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <Link to={`/products/${encodeURIComponent(product.id)}`} className="font-medium hover:underline">{product.name}</Link>
                      <div className="text-xs text-muted-foreground font-mono">{product.id} · {product.spec}</div>
                    </TableCell>
                    <TableCell>{product.category}</TableCell>
                    <TableCell>{product.price || "-"}</TableCell>
                    <TableCell>{product.stock || "-"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{String(product.attributes.sourcePlatform ?? "manual")}</TableCell>
                    <TableCell><Badge variant={product.status === "active" ? "success" : "outline"}>{product.status}</Badge></TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => adminEndpoints.inactiveProduct(product.id, activeTenantId).then(reload)}>inactive</Button>
                        {product.attributes.manualLock === true
                          ? <Button size="sm" onClick={() => adminEndpoints.unlockProduct(product.id, activeTenantId).then(reload)}>unlock</Button>
                          : <Button size="sm" onClick={() => adminEndpoints.lockProduct(product.id, activeTenantId).then(reload)}>lock</Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </TableContainer>
          </Card>
        )}
      </AsyncBoundary>
    </>
  );
}

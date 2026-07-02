import { Link, useNavigate } from "react-router-dom";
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
  const navigate = useNavigate();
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
        title="商品服务列表"
        description="维护商品和服务目录，支持手动添加、链接导入、搜索和下架。"
        actions={
          <>
            <Link to="/products/new" className={buttonClasses("primary", "sm")}>
              <Plus size={14} /> 手动添加
            </Link>
            <Link to="/products/import" className={buttonClasses("outline", "sm")}>
              导入
            </Link>
          </>
        }
      />
      <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center">
        <Input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="搜索商品、服务、规格或说明"
          className="md:max-w-xs"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm"
        >
          <option value="">全部状态</option>
          <option value="active">上架</option>
          <option value="inactive">下架</option>
        </select>
      </div>
      <AsyncBoundary
        loading={loading}
        error={error}
        data={data}
        onRetry={reload}
        isEmpty={(rows) => rows.length === 0}
        empty={
          <EmptyState
            title="暂无商品或服务"
            hint="可以手动添加服务，也可以通过链接导入商品。"
            icon={<PackageSearch size={22} />}
          />
        }
      >
        {(rows) => (
          <Card className="mt-5 p-0">
            <TableContainer>
              <TableHeader>
                <TableRow>
                  <TableHead>商品 / 服务</TableHead>
                  <TableHead>分类</TableHead>
                  <TableHead>价格</TableHead>
                  <TableHead>库存 / 预约</TableHead>
                  <TableHead>来源</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((product) => (
                  <TableRow
                    key={product.id}
                    className="cursor-pointer"
                    onClick={() => navigate(`/products/${encodeURIComponent(product.id)}`)}
                  >
                    <TableCell>
                      <Link to={`/products/${encodeURIComponent(product.id)}`} className="font-medium hover:underline">
                        {product.name}
                      </Link>
                      <div className="text-xs text-muted-foreground font-mono">{product.id} · {product.spec}</div>
                    </TableCell>
                    <TableCell>{product.category}</TableCell>
                    <TableCell>{product.price || "-"}</TableCell>
                    <TableCell>{product.stock || "-"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {String(product.attributes.sourcePlatform ?? "manual")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={product.status === "active" ? "success" : "outline"}>
                        {productStatusLabel(product.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            adminEndpoints.inactiveProduct(product.id, activeTenantId).then(reload);
                          }}
                        >
                          下架
                        </Button>
                        {product.attributes.manualLock === true
                          ? (
                            <Button
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                adminEndpoints.unlockProduct(product.id, activeTenantId).then(reload);
                              }}
                            >
                              解除锁定
                            </Button>
                          )
                          : (
                            <Button
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                adminEndpoints.lockProduct(product.id, activeTenantId).then(reload);
                              }}
                            >
                              手动锁定
                            </Button>
                          )}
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

function productStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    active: "上架",
    inactive: "下架"
  };
  return labels[status] ?? status;
}

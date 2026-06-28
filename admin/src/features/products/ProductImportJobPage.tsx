import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { PageHeader } from "@/components/page";
import { AsyncBoundary } from "@/components/state-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminEndpoints } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";

export function ProductImportJobPage() {
  const { jobId = "" } = useParams();
  const [action, setAction] = useState("");
  const job = useAsync((signal) => adminEndpoints.getProductImportJob(jobId, signal), [jobId]);
  const preview = useAsync((signal) => adminEndpoints.getProductImportPreview(jobId, signal), [jobId]);
  const mutation = useMutation<{ ok: boolean; appliedCount: number }>();
  const rows = useMemo(() => (preview.data ?? []).filter((item) => !action || item.action === action), [action, preview.data]);

  return (
    <>
      <PageHeader title="导入任务预览" description="预览确认后才写入 products 表，skip_locked 和 invalid 不会应用。"
        actions={<Button variant="primary" size="sm" disabled={job.data?.status !== "succeeded" || mutation.submitting} onClick={() => mutation.submit(() => adminEndpoints.applyProductImportJob(jobId)).then(job.reload)}>应用预览</Button>} />
      <AsyncBoundary loading={job.loading} error={job.error} data={job.data} onRetry={job.reload}>
        {(detail) => (
          <Card className="mt-5 p-5 grid gap-3 md:grid-cols-4">
            <Stat label="状态" value={<Badge variant={detail.status === "succeeded" ? "success" : detail.status === "failed" ? "destructive" : "outline"}>{detail.status}</Badge>} />
            <Stat label="来源" value={detail.kind} />
            <Stat label="开始" value={detail.startedAt ?? "-"} />
            <Stat label="结束" value={detail.finishedAt ?? "-"} />
            {detail.errorMessage ? <p className="md:col-span-4 text-sm text-destructive">{detail.errorMessage}</p> : null}
          </Card>
        )}
      </AsyncBoundary>
      <div className="mt-4 flex items-center gap-2">
        <select value={action} onChange={(event) => setAction(event.target.value)} className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm">
          <option value="">全部 action</option>
          <option value="create">create</option>
          <option value="update">update</option>
          <option value="skip_locked">skip_locked</option>
          <option value="invalid">invalid</option>
        </select>
        {mutation.result ? <span className="text-sm text-muted-foreground">已应用 {mutation.result.appliedCount} 项</span> : null}
        {mutation.error ? <span className="text-sm text-destructive">{mutation.error.message}</span> : null}
      </div>
      <AsyncBoundary loading={preview.loading} error={preview.error} data={rows} onRetry={preview.reload}>
        {(items) => (
          <Card className="mt-4 p-0">
            <TableContainer>
              <TableHeader><TableRow><TableHead>商品</TableHead><TableHead>action</TableHead><TableHead>confidence</TableHead><TableHead>warnings</TableHead><TableHead>diff</TableHead></TableRow></TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell><div className="font-medium">{item.product.name}</div><div className="text-xs text-muted-foreground font-mono">{item.productId}</div></TableCell>
                    <TableCell><Badge variant={item.action === "invalid" ? "destructive" : item.action === "skip_locked" ? "draft" : "outline"}>{item.action}</Badge></TableCell>
                    <TableCell>{item.confidence}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{item.warnings.map(String).join("；") || "-"}</TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">{Object.keys(item.diff).join(", ") || "-"}</TableCell>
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

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-sm font-medium">{value}</div></div>;
}

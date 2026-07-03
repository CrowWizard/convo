import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Save, Wand2 } from "lucide-react";
import { FieldGroup, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { adminEndpoints, type Product } from "@/lib/endpoints";
import { useAsync, useMutation } from "@/lib/use-async";
import { useActiveTenant } from "@/lib/use-tenant";

const chineseTemplate = `类型：服务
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

type ItemType = "product" | "service";

type ManualForm = {
  itemType: ItemType;
  category: string;
  name: string;
  spec: string;
  price: string;
  stock: string;
  description: string;
  serviceFieldsText: string;
  factsText: string;
};

const emptyForm: ManualForm = {
  itemType: "service",
  category: "",
  name: "",
  spec: "",
  price: "",
  stock: "",
  description: "",
  serviceFieldsText: "",
  factsText: ""
};

export function ProductManualCreatePage() {
  const navigate = useNavigate();
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const create = useMutation<Product>();
  const createTemplate = useMutation();
  const templates = useAsync((signal) => adminEndpoints.listProductManualTemplates(activeTenantId, signal), [activeTenantId]);
  const [text, setText] = useState(chineseTemplate);
  const [templateName, setTemplateName] = useState("");
  const [form, setForm] = useState<ManualForm>(emptyForm);
  const serviceFields = useMemo(() => splitLines(form.serviceFieldsText), [form.serviceFieldsText]);
  const facts = useMemo(() => parseFacts(form.factsText), [form.factsText]);
  const tenantMissing = account?.role === "platform_admin" && activeTenantId === undefined;

  const applyText = () => setForm({ ...emptyForm, ...parseChineseText(text) });
  const saveTemplate = async () => {
    const result = await createTemplate.submit(() => adminEndpoints.createProductManualTemplate({
      name: templateName.trim(),
      itemType: form.itemType,
      content: text.trim()
    }, activeTenantId));
    if (result) {
      setTemplateName("");
      templates.reload();
    }
  };
  const submit = async () => {
    const id = `${form.itemType === "service" ? "service" : "product"}-${Date.now()}`;
    const result = await create.submit(() => adminEndpoints.createProduct({
      id,
      category: form.category.trim(),
      name: form.name.trim(),
      spec: form.spec.trim(),
      description: form.description.trim(),
      price: form.price.trim(),
      stock: form.stock.trim(),
      status: "active",
      sortOrder: 0,
      attributes: {
        itemType: form.itemType,
        sourcePlatform: "manual",
        manualLock: true,
        serviceFields,
        facts,
        answerableFacts: facts.filter((fact) => fact.answerable && fact.status === "approved"),
        createdBy: "manual_form"
      }
    }, activeTenantId));

    if (result) navigate(`/products/${encodeURIComponent(result.id)}`);
  };

  return (
    <>
      <PageHeader
        title="手动添加商品或服务"
        description="用基础信息、选项与报价、详细信息、客户需提供信息维护商品或服务，不需要填写 JSON 或 YAML。"
        actions={<Link to="/products" className={buttonClasses("outline", "sm")}><ArrowLeft size={14} /> 返回</Link>}
      />
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>从中文文字解析</CardTitle>
            <CardDescription>可以选择模板，或粘贴客户提供的商品/服务资料后解析到右侧表单。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FieldGroup label="选择模板">
              <Select
                value=""
                onChange={(event) => {
                  const selected = templates.data?.find((template) => template.id === event.target.value);
                  if (selected) setText(selected.content);
                }}
              >
                <option value="">选择已有模板</option>
                {(templates.data ?? []).map((template) => (
                  <option key={template.id} value={template.id}>{template.scope === "system" ? "系统" : "我的"}：{template.name}</option>
                ))}
              </Select>
            </FieldGroup>
            <Textarea rows={18} value={text} onChange={(event) => setText(event.target.value)} className="resize-y text-sm leading-6" />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={applyText}><Wand2 size={14} /> 解析到表单</Button>
              <Button variant="ghost" size="sm" onClick={() => setText(chineseTemplate)}>恢复空白模板</Button>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <FieldGroup label="保存为我的模板" helper="个人模板只对当前登录账号可见，系统模板由系统管理员统一维护。">
                <Input value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="例如：我的服务模板" />
              </FieldGroup>
              {createTemplate.error ? <p className="mt-2 text-xs text-destructive">{createTemplate.error.message}</p> : null}
              <Button className="mt-3" variant="outline" size="sm" disabled={tenantMissing || createTemplate.submitting || templateName.trim().length === 0 || text.trim().length === 0} onClick={saveTemplate}>
                保存我的模板
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>中文表单</CardTitle>
                <CardDescription>保存后会进入商品服务列表，并可继续在详情页按通用分区审核字段。</CardDescription>
              </div>
              <Badge variant={form.itemType === "service" ? "secondary" : "outline"}>{form.itemType === "service" ? "服务" : "商品"}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <FieldGroup label="类型">
                <Select value={form.itemType} onChange={(event) => setForm({ ...form, itemType: event.target.value as ItemType })}>
                  <option value="service">服务</option>
                  <option value="product">商品</option>
                </Select>
              </FieldGroup>
              <FieldGroup label={form.itemType === "service" ? "服务分类" : "商品分类"}>
                <Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder={form.itemType === "service" ? "例如：上门服务" : "例如：食品饮料"} />
              </FieldGroup>
              <FieldGroup label={form.itemType === "service" ? "服务名称" : "商品名称"}>
                <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={form.itemType === "service" ? "例如：门店清洁服务" : "例如：东北大米 2.5kg"} />
              </FieldGroup>
              <FieldGroup label={form.itemType === "service" ? "服务规格" : "商品规格"}>
                <Input value={form.spec} onChange={(event) => setForm({ ...form, spec: event.target.value })} placeholder={form.itemType === "service" ? "例如：标准服务套餐" : "例如：2.5kg / 袋"} />
              </FieldGroup>
              <FieldGroup label={form.itemType === "service" ? "报价方式" : "价格"}>
                <Input value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} placeholder="到店评估后报价，或按面积报价" />
              </FieldGroup>
              <FieldGroup label={form.itemType === "service" ? "预约状态" : "库存"}>
                <Input value={form.stock} onChange={(event) => setForm({ ...form, stock: event.target.value })} placeholder={form.itemType === "service" ? "可预约" : "现货"} />
              </FieldGroup>
            </div>

            <FieldGroup label="详细信息" helper="填写客户可直接了解的客观说明，每行可用“字段名：内容”的格式。">
              <Textarea rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </FieldGroup>

            <FieldGroup label="客户需提供信息" helper="每行一项，例如：服务地址、场所面积、期望上门时间。">
              <Textarea rows={5} value={form.serviceFieldsText} onChange={(event) => setForm({ ...form, serviceFieldsText: event.target.value })} />
            </FieldGroup>

            <FieldGroup label="补充可回复信息" helper="每行一个字段，格式：字段名：回复内容。保存后默认标记为可回复。">
              <Textarea rows={6} value={form.factsText} onChange={(event) => setForm({ ...form, factsText: event.target.value })} />
            </FieldGroup>

            <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
              将保存 {serviceFields.length} 项需收集信息、{facts.length} 条客服可回复信息。
            </div>
            {tenantMissing ? <p className="text-sm text-destructive">请先在顶部选择租户，再保存商品或服务。</p> : null}
            {create.error ? <p className="text-sm text-destructive">{create.error.message}</p> : null}
            <Button variant="primary" onClick={submit} disabled={tenantMissing || create.submitting || !form.category.trim() || !form.name.trim() || !form.spec.trim()}>
              <Save size={14} /> {create.submitting ? "保存中…" : "保存到商品服务列表"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

type ParseSection = "main" | "fields" | "facts" | "pricing" | "details";

function parseChineseText(value: string): Partial<ManualForm> {
  const result: Partial<ManualForm> = {};
  const serviceFields: string[] = [];
  const factLines: string[] = [];
  const descriptionLines: string[] = [];
  let section: ParseSection = "main";
  let sectionLabel = "基础信息";
  let contextTitle = "";

  for (const rawLine of value.split(/\n+/)) {
    const line = normalizeInputLine(rawLine);
    if (line.length === 0) continue;

    const nextSection = parseSectionHeader(line);
    if (nextSection !== undefined) {
      section = nextSection.section;
      sectionLabel = nextSection.label;
      contextTitle = "";
      continue;
    }

    if (section === "fields") {
      serviceFields.push(line);
      continue;
    }

    const pair = parseKeyValue(line);

    if (section === "main" && pair !== undefined && applyMainField(result, pair.key, pair.value)) {
      continue;
    }

    if ((section === "details" || section === "main") && pair !== undefined && /说明|描述/.test(pair.key)) {
      descriptionLines.push(pair.value);
    }

    if (section === "pricing" && pair !== undefined && /报价方式|价格/.test(pair.key)) {
      result.price = pair.value;
    }

    if (section === "pricing" && pair !== undefined && /预约|库存/.test(pair.key)) {
      result.stock = pair.value;
    }

    const fact = toFactLine(line, sectionLabel, contextTitle);
    if (fact !== undefined) {
      if (fact.factLine !== undefined) factLines.push(fact.factLine);
      contextTitle = fact.contextTitle;
    }
  }

  if (serviceFields.length > 0) result.serviceFieldsText = uniqueLines(serviceFields).join("\n");
  if (factLines.length > 0) result.factsText = uniqueLines(factLines).join("\n");
  if (descriptionLines.length > 0) result.description = uniqueLines(descriptionLines).join("\n");
  return result;
}

function normalizeInputLine(value: string): string {
  return value.trim().replace(/^[-•]\s*/, "").replace(/[;；]\s*$/g, "").trim();
}

function parseSectionHeader(line: string): { section: ParseSection; label: string } | undefined {
  const title = line.replace(/[：:]\s*$/g, "");
  if (/^(需要收集的信息|客户需提供信息)$/.test(title)) return { section: "fields", label: title };
  if (/^(选项与报价|报价规则|价格规则|耗材规则)$/.test(title)) return { section: "pricing", label: title };
  if (/^(详细信息|服务范围|服务或商品范围|其他信息)$/.test(title)) return { section: "details", label: title };
  if (/^(解决方案|客服可回复信息|报价方式|客服报价话术|多虫害报价话术)$/.test(title)) return { section: "facts", label: title };
  return undefined;
}

function parseKeyValue(line: string): { key: string; value: string } | undefined {
  const matched = /^([^：:]+)[：:]\s*(.*)$/.exec(line);
  if (matched === null) return undefined;
  return { key: matched[1].trim(), value: matched[2].trim() };
}

function applyMainField(result: Partial<ManualForm>, key: string, fieldValue: string): boolean {
  if (fieldValue.length === 0) return false;
  if (/^类型$/.test(key)) {
    result.itemType = /服务/.test(fieldValue) ? "service" : "product";
    return true;
  }
  if (/^分类$/.test(key)) {
    result.category = fieldValue;
    return true;
  }
  if (/^名称$/.test(key)) {
    result.name = fieldValue;
    return true;
  }
  if (/^规格$/.test(key)) {
    result.spec = fieldValue;
    return true;
  }
  if (/^(报价方式|价格)$/.test(key)) {
    result.price = fieldValue;
    return true;
  }
  if (/^(库存或预约状态|预约状态|库存)$/.test(key)) {
    result.stock = fieldValue;
    return true;
  }
  return false;
}

function toFactLine(
  line: string,
  sectionLabel: string,
  contextTitle: string
): { factLine: string | undefined; contextTitle: string } | undefined {
  const pair = parseKeyValue(line);

  if (pair === undefined) {
    return { factLine: `${sectionLabel}：${line}`, contextTitle };
  }

  if (pair.value.length === 0) {
    return { factLine: undefined, contextTitle: pair.key };
  }

  if (contextTitle.length > 0 && !/^(报价方式|库存或预约状态|库存|预约状态)$/.test(pair.key)) {
    return { factLine: `${contextTitle} - ${pair.key}：${pair.value}`, contextTitle };
  }

  return { factLine: `${pair.key}：${pair.value}`, contextTitle };
}

function uniqueLines(lines: string[]): string[] {
  return Array.from(new Set(lines.map((line) => line.trim()).filter(Boolean)));
}

function splitLines(value: string): string[] {
  return value.split(/\n+/).map((line) => line.trim().replace(/^[-•]\s*/, "")).filter(Boolean);
}

function parseFacts(value: string) {
  return splitLines(value).map((line) => {
    const matched = /^([^：:]+)[：:]\s*(.+)$/.exec(line);
    const key = matched?.[1]?.trim() ?? "说明";
    const factValue = matched?.[2]?.trim() ?? line;
    return {
      key,
      value: factValue,
      source: "manual" as const,
      confidence: "high" as const,
      answerable: true,
      status: "approved" as const,
      reason: "人工添加"
    };
  });
}

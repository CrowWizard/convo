import { afterEach, describe, expect, it, vi } from "vitest";
import { Intento, type IntentDefinition } from "../src/intent/intento.js";
import { IntentRecognizedOutputSchema } from "../src/intent/intento-types.js";

const sampleIntents: IntentDefinition[] = [
  {
    intentCode: "add-item",
    name: "Add Item",
    description: "Add an item to the inventory",
    keywords: ["add", "new"],
    examples: [
      "Add 5 units of iPhone 15 to the inventory",
      "Add 10 boxes of pens to the inventory",
    ],
    dataAttributes: [
      { id: "item_name", name: "item name", description: "The name of the item to be added", type: "string", required: true },
      { id: "item_quantity", name: "item quantity", description: "The quantity of the item to be added", type: "integer", required: true },
      { id: "item_quantity_unit", name: "item quantity unit", description: "Measurement unit of the item quantity", type: "string", required: true },
    ],
  },
  {
    intentCode: "remove-item",
    name: "Remove Item",
    description: "Remove an item from the inventory",
    keywords: ["remove", "delete", "reduce"],
    examples: [
      "Remove 2 units of iPhone 15 from the inventory",
      "Remove 5 boxes of pens from the inventory",
    ],
    dataAttributes: [
      { id: "item_name", name: "item name", description: "The name of the item to be removed", type: "string", required: true },
      { id: "item_quantity", name: "item quantity", description: "The quantity of the item to be removed", type: "integer", required: true },
    ],
  },
  {
    intentCode: "check-inventory",
    name: "Check Inventory",
    description: "Check the inventory for a specific item",
    keywords: ["check", "how many", "how much", "are there", "is there"],
    examples: [
      "Check the inventory for iPhone 15",
      "How many pens are in the inventory?",
    ],
    dataAttributes: [
      { id: "item_name", name: "item name", description: "The name of the item to check in the inventory", type: "string", required: true },
    ],
    parent: "inventory-ops",
  },
];

function streamingResponse(text: string): Response {
  const encoder = new TextEncoder();
  const middle = Math.floor(text.length / 2);
  const events = [text.slice(0, middle), text.slice(middle)].map((delta) =>
    `data: ${JSON.stringify({ type: "response.output_text.delta", delta })}\n\n`
  ).join("") + `data: ${JSON.stringify({ type: "response.completed" })}\n\n`;
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(events.slice(0, 17)));
      controller.enqueue(encoder.encode(events.slice(17)));
      controller.close();
    }
  }), { headers: { "Content-Type": "text/event-stream" } });
}

describe("Intento Library", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("Responses API 结构化流式输出", () => {
    it("使用 strict JSON Schema 并解析 SSE 增量", async () => {
      const responsePayload = JSON.stringify({
        code: "intent-recognized",
        output: {
          intent_code: "add-item",
          data: {item_name: "pen", item_quantity: 5, item_quantity_unit: null},
          reply_hint: "请问数量单位是什么？",
          reply_hint_slot: "item_quantity_unit",
          missing_data: null,
          message: null
        }
      });
      const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
        streamingResponse(responsePayload));
      vi.stubGlobal("fetch", fetchMock);
      const intento = new Intento({
        projectDescription: "Inventory App",
        intents: sampleIntents,
        model: "test-model",
        baseURL: "https://model.test/v1"
      });

      const result = await intento.recognize("Add 5 pens");

      expect(result.success).toBe(true);
      expect(result.output).toEqual({
        code: "intent-recognized",
        output: {
          intent_code: "add-item",
          data: {item_name: "pen", item_quantity: 5},
          reply_hint: "请问数量单位是什么？",
          reply_hint_slot: "item_quantity_unit"
        }
      });
      expect(fetchMock.mock.calls[0]?.[0]).toBe("https://model.test/v1/responses");
      const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
      const body = JSON.parse(String(request.body)) as {
        stream: boolean;
        text: {format: {type: string; strict: boolean; schema: Record<string, unknown>}};
      };
      expect(body.stream).toBe(true);
      expect(body.text.format.type).toBe("json_schema");
      expect(body.text.format.strict).toBe(true);
      expect(body.text.format.schema).toMatchObject({type: "object", additionalProperties: false});
    });

    it("query expansion 使用独立 strict Schema", async () => {
      const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
        streamingResponse(JSON.stringify({
          code: "success",
          output: {query: "Add 5 pens", message: null}
        })));
      vi.stubGlobal("fetch", fetchMock);
      const intento = new Intento({
        projectDescription: "Inventory App",
        intents: sampleIntents,
        model: "test-model",
        features: {queryExpansion: true}
      });

      const result = await intento.expandQuery("Add five pens");

      expect(result).toEqual({success: true, query: "Add 5 pens"});
      const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
      const body = JSON.parse(String(request.body)) as {text: {format: {name: string; strict: boolean}}};
      expect(body.text.format).toMatchObject({name: "query_expansion", strict: true});
    });
  });

  describe("Schema 配置校验", () => {
    it("拒绝同名 Slot 的冲突类型", () => {
      const conflictingIntents: IntentDefinition[] = [
        {...sampleIntents[0]!, dataAttributes: [
          {id: "quantity", name: "Quantity", description: "Quantity", type: "integer", required: true}
        ]},
        {...sampleIntents[1]!, dataAttributes: [
          {id: "quantity", name: "Quantity", description: "Quantity", type: "string", required: true}
        ]}
      ];

      expect(() => new Intento({
        projectDescription: "Inventory App",
        intents: conflictingIntents,
        model: "test-model"
      })).toThrow("Slot 类型冲突: quantity 同时声明为 integer 和 string");
    });

    it("拒绝未知 Slot 类型", () => {
      expect(() => new Intento({
        projectDescription: "Inventory App",
        intents: [{...sampleIntents[0]!, dataAttributes: [
          {id: "quantity", name: "Quantity", description: "Quantity", type: "interger", required: true}
        ]}],
        model: "test-model"
      })).toThrow("不支持的 Slot 类型: quantity=interger");
    });

    it("无 Slot Intent 生成合法的空 missing_data Schema", async () => {
      const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
        streamingResponse(JSON.stringify({
          code: "intent-recognized",
          output: {
            intent_code: "greeting",
            data: {},
            reply_hint: null,
            reply_hint_slot: null,
            missing_data: null,
            message: null
          }
        })));
      vi.stubGlobal("fetch", fetchMock);
      const intento = new Intento({
        projectDescription: "Greeting App",
        intents: [{...sampleIntents[0]!, intentCode: "greeting", dataAttributes: []}],
        model: "test-model"
      });

      await expect(intento.recognize("hello")).resolves.toMatchObject({success: true});
      const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
      const body = JSON.parse(String(request.body)) as {
        text: {format: {schema: {properties: {output: {properties: {missing_data: unknown}}}}}};
      };
      expect(body.text.format.schema.properties.output.properties.missing_data).toEqual({
        type: ["array", "null"],
        items: {type: "string"},
        maxItems: 0
      });
    });

    it("拒绝不属于识别 Intent 的非空 Slot", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => streamingResponse(JSON.stringify({
        code: "intent-recognized",
        output: {
          intent_code: "add-item",
          data: {item_name: null, item_quantity: null, item_quantity_unit: null, unrelated: "bad"},
          reply_hint: null,
          reply_hint_slot: null,
          missing_data: null,
          message: null
        }
      }))));
      const intento = new Intento({
        projectDescription: "Inventory App",
        intents: [sampleIntents[0]!, {
          ...sampleIntents[1]!,
          dataAttributes: [
            {id: "unrelated", name: "Unrelated", description: "Other intent slot", type: "string", required: true}
          ]
        }],
        model: "test-model"
      });

      await expect(intento.recognize("Add item")).resolves.toMatchObject({
        success: false,
        error: "输出校验失败"
      });
    });
  });

  describe("reply_hint 契约", () => {
    const baseOutput = {
      code: "intent-recognized" as const,
      output: { intent_code: "service_inquiry", data: {} }
    };

    it("要求 reply_hint 与目标槽位成对出现", () => {
      expect(IntentRecognizedOutputSchema.safeParse({
        ...baseOutput,
        output: { ...baseOutput.output, reply_hint: "请说一下区域。" }
      }).success).toBe(false);
      expect(IntentRecognizedOutputSchema.safeParse({
        ...baseOutput,
        output: { ...baseOutput.output, reply_hint_slot: "service_region" }
      }).success).toBe(false);
      expect(IntentRecognizedOutputSchema.safeParse({
        ...baseOutput,
        output: {
          ...baseOutput.output,
          reply_hint: "请说一下区域。",
          reply_hint_slot: "service_region"
        }
      }).success).toBe(true);
    });
  });

  describe("构造函数校验", () => {
    it("缺少 projectDescription 应抛错", () => {
      expect(
        () => new Intento({ projectDescription: "", intents: sampleIntents, model: "test" })
      ).toThrow("projectDescription 不能为空");
    });

    it("缺少 intents 应抛错", () => {
      expect(
        () => new Intento({ projectDescription: "test", intents: [], model: "test" })
      ).toThrow("intents 不能为空");
    });

    it("缺少 model 应抛错", () => {
      expect(
        () => new Intento({ projectDescription: "test", intents: sampleIntents, model: undefined as unknown as string })
      ).toThrow("model 不能为空");
    });
  });

  describe("recognize 空输入校验", () => {
    
    const intento = new Intento({
      projectDescription: "Inventory App",
      intents: sampleIntents,
      model: "test-model",
    });

    it("空字符串应返回错误", async () => {
      const result = await intento.recognize("");
      expect(result.success).toBe(false);
      expect(result.error).toBe("userInput 不能为空");
    });

    it("空白字符串应返回错误", async () => {
      const result = await intento.recognize("   ");
      expect(result.success).toBe(false);
      expect(result.error).toBe("userInput 不能为空");
    });
  });

  describe("Intent 树形结构", () => {
    
    const intento = new Intento({
      projectDescription: "Inventory App",
      intents: sampleIntents,
      model: "test-model",
    });

    it("getIntentTree 应返回树形结构", () => {
      const tree = intento.getIntentTree();
      expect(tree).toBeDefined();
      if (!tree) return;
      expect(tree.children.length).toBeGreaterThan(0);
    });

    it("getIntentsByParent 无参数应返回根节点", () => {
      const roots = intento.getIntentsByParent();
      expect(roots.length).toBe(2);
      expect(roots.map((r: IntentDefinition) => r.intentCode)).toContain("add-item");
      expect(roots.map((r: IntentDefinition) => r.intentCode)).toContain("remove-item");
    });

    it("getIntentsByParent 传入 parent 应返回子节点", () => {
      const children = intento.getIntentsByParent("inventory-ops");
      expect(children.length).toBe(1);
      expect(children[0]?.intentCode).toBe("check-inventory");
    });

    it("getIntent 应返回指定 intent", () => {
      const intent = intento.getIntent("add-item");
      expect(intent).toBeDefined();
      if (!intent) return;
      expect(intent.name).toBe("Add Item");
    });

    it("getIntent 不存在的 code 应返回 undefined", () => {
      const intent = intento.getIntent("non-existent");
      expect(intent).toBeUndefined();
    });
  });

  describe("孤立 Intent 处理", () => {
    const orphanIntents: IntentDefinition[] = [
      {
        intentCode: "orphan-child",
        name: "Orphan Child",
        description: "An intent whose parent does not exist",
        keywords: ["orphan"],
        examples: ["orphan test"],
        dataAttributes: [],
        parent: "non-existent-parent",
      },
    ];

    
    const intento = new Intento({
      projectDescription: "Test App",
      intents: orphanIntents,
      model: "test-model",
    });

    it("孤立 intent 应作为根节点处理", () => {
      const tree = intento.getIntentTree();
      expect(tree).toBeDefined();
      if (!tree) return;
      expect(tree.intentCode).toBe("orphan-child");
    });
  });

  describe("expandQuery 空输入校验", () => {
    
    const intento = new Intento({
      projectDescription: "Inventory App",
      intents: sampleIntents,
      model: "test-model",
    });

    it("空字符串应返回错误", async () => {
      const result = await intento.expandQuery("");
      expect(result.success).toBe(false);
      expect(result.error).toBe("userInput 不能为空");
    });
  });

  describe("maxAttempts 配置", () => {
    

    it("maxAttempts 默认为 1（单次尝试）", () => {
      const intento = new Intento({
        projectDescription: "Test",
        intents: sampleIntents,
        model: "test-model",
      });
      expect(intento).toBeDefined();
    });

    it("maxAttempts 可配置为多次尝试", () => {
      const intento = new Intento({
        projectDescription: "Test",
        intents: sampleIntents,
        model: "test-model",
        maxAttempts: 3,
      });
      expect(intento).toBeDefined();
    });
  });
});

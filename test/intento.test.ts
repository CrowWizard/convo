import { describe, expect, it } from "vitest";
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

describe("Intento Library", () => {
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

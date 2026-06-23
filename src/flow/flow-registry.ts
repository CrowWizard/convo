import type { FlowDefinition } from "./flow-types.js";

export class FlowRegistry {
  private readonly flowsByName = new Map<string, FlowDefinition>();
  private readonly flowsByIntent = new Map<string, FlowDefinition>();

  public constructor(flows: FlowDefinition[] = []) {
    for (const flow of flows) {
      this.register(flow);
    }
  }

  public register(flow: FlowDefinition): void {
    if (this.flowsByName.has(flow.name)) {
      throw new Error(`Flow already registered: ${flow.name}`);
    }

    this.flowsByName.set(flow.name, flow);
    this.flowsByIntent.set(flow.intent, flow);
  }

  public getByName(name: string): FlowDefinition | undefined {
    return this.flowsByName.get(name);
  }

  public getByIntent(intent: string): FlowDefinition | undefined {
    return this.flowsByIntent.get(intent);
  }

  public list(): FlowDefinition[] {
    return Array.from(this.flowsByName.values());
  }
}

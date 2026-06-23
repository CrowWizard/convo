import type { Tool } from "./tool.js";

export class ToolRegistry {
  private readonly tools = new Map<string, Tool<unknown>>();

  public register(tool: Tool<unknown>): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }

    this.tools.set(tool.name, tool);
  }

  public get(name: string): Tool<unknown> | undefined {
    return this.tools.get(name);
  }

  public list(): Tool<unknown>[] {
    return Array.from(this.tools.values());
  }
}

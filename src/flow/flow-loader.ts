import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { flowDefinitionSchema, type FlowDefinition } from "./flow-types.js";

export async function loadFlowsFromDirectory(directory: string): Promise<FlowDefinition[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const yamlFiles = entries
    .filter((entry) => entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml")))
    .map((entry) => entry.name)
    .sort();

  const flows: FlowDefinition[] = [];

  for (const fileName of yamlFiles) {
    const content = await readFile(join(directory, fileName), "utf8");
    const parsed: unknown = parse(content);
    const flow = flowDefinitionSchema.parse(parsed);

    if (flow.states[flow.initial_state] === undefined) {
      throw new Error(`Flow ${flow.name} initial state ${flow.initial_state} is not defined`);
    }

    flows.push(flow);
  }

  return flows;
}

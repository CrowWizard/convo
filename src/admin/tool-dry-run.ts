import {Ajv} from "ajv";

const validator = new Ajv({allErrors: true, strict: false});

export type ToolDryRunDefinition = {
  name: string;
  inputSchema: Record<string, unknown>;
};

export function validateToolDryRun(
  definition: ToolDryRunDefinition,
  input: Record<string, unknown>
): {ok: true; validatedInput: Record<string, unknown>} | {ok: false; error: string} {
  try {
    const validate = validator.compile(definition.inputSchema);
    if (validate(input)) return {ok: true, validatedInput: input};
    return {ok: false, error: validator.errorsText(validate.errors, {separator: "; ", dataVar: "input"})};
  } catch (error) {
    throw new Error(`Tool JSON Schema 无效: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function areToolSchemasValid(tools: ToolDryRunDefinition[]): boolean {
  return tools.every((tool) => {
    try {
      validator.compile(tool.inputSchema);
      return true;
    } catch {
      return false;
    }
  });
}

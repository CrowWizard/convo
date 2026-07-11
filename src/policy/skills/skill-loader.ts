import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { skillManifestSchema, type SkillManifest } from "./skill-schema.js";

export async function loadSkillsFromDirectory(directory: string): Promise<SkillManifest[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const yamlFiles = entries
    .filter((entry) => entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml")))
    .map((entry) => entry.name)
    .sort();
  const skills: SkillManifest[] = [];

  for (const fileName of yamlFiles) {
    const filePath = join(directory, fileName);

    try {
      const content = await readFile(filePath, "utf8");
      skills.push(skillManifestSchema.parse(parse(content)));
    } catch (error) {
      throw new Error(`Conversation Skill 配置无效：${filePath}`, { cause: error });
    }
  }

  return skills;
}

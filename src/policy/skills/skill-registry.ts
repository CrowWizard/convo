import type { SkillManifest } from "./skill-schema.js";

export class SkillRegistry {
  private readonly skillsById = new Map<string, SkillManifest>();

  public constructor(skills: SkillManifest[] = []) {
    for (const skill of skills) {
      if (this.skillsById.has(skill.id)) {
        throw new Error(`Duplicate Conversation Skill: ${skill.id}`);
      }

      this.skillsById.set(skill.id, skill);
    }
  }

  public getById(id: string): SkillManifest | undefined {
    return this.skillsById.get(id);
  }

  public list(): readonly SkillManifest[] {
    return Array.from(this.skillsById.values());
  }
}

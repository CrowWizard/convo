import type { RuntimeContext } from "../../runtime/runtime-context.js";

export type SkillLifecycle = {
  canEnter: boolean;
  canContinue: boolean;
  shouldSuspend: boolean;
  shouldResume: boolean;
  shouldExit: boolean;
  cooldown?: number;
  maxTurns?: number;
};

export type SkillLifecycleState = {
  status: "active" | "suspended" | "exited";
  turnCount: number;
  lastUsedAt?: string;
  suspendedAt?: string;
  exitedAt?: string;
};

export function empathyLifecycle(context: RuntimeContext, now = Date.now()): SkillLifecycle {
  const state = readLifecycleState(context, "empathy");
  const legacyLastUsedAt = readPath(context, "session.policyState.skills.empathy.lastUsedAt");
  const rawLastUsedAt = state?.lastUsedAt ?? (typeof legacyLastUsedAt === "string" ? legacyLastUsedAt : undefined);
  const lastUsedAt = rawLastUsedAt === undefined ? Number.NaN : Date.parse(rawLastUsedAt);
  const cooldownMs = 10 * 60 * 1000;
  const inCooldown = !Number.isNaN(lastUsedAt) && now - lastUsedAt < cooldownMs;

  return {
    canEnter: !inCooldown,
    canContinue: !inCooldown && (state?.turnCount ?? 0) < 1,
    shouldSuspend: inCooldown,
    shouldResume: !inCooldown && state?.status === "suspended",
    shouldExit: (state?.turnCount ?? 0) >= 1,
    cooldown: cooldownMs,
    maxTurns: 1
  };
}

export function readLifecycleState(context: RuntimeContext, skillName: string): SkillLifecycleState | undefined {
  const value = readPath(context, `session.policyState.skills.${skillName}.lifecycle`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status !== "active" && status !== "suspended" && status !== "exited") return undefined;

  const result: SkillLifecycleState = {
    status,
    turnCount: typeof record.turnCount === "number" ? record.turnCount : 0
  };
  if (typeof record.lastUsedAt === "string") result.lastUsedAt = record.lastUsedAt;
  if (typeof record.suspendedAt === "string") result.suspendedAt = record.suspendedAt;
  if (typeof record.exitedAt === "string") result.exitedAt = record.exitedAt;
  return result;
}

export function nextUsedLifecycleState(previous: SkillLifecycleState | undefined, now: string): SkillLifecycleState {
  return {
    status: "active",
    turnCount: (previous?.turnCount ?? 0) + 1,
    lastUsedAt: now
  };
}

export function nextSuspendedLifecycleState(previous: SkillLifecycleState | undefined, now: string): SkillLifecycleState {
  const result: SkillLifecycleState = {
    status: "suspended",
    turnCount: previous?.turnCount ?? 0,
    suspendedAt: now
  };
  if (previous?.lastUsedAt !== undefined) result.lastUsedAt = previous.lastUsedAt;
  return result;
}

export function nextExitedLifecycleState(previous: SkillLifecycleState | undefined, now: string): SkillLifecycleState {
  const result: SkillLifecycleState = {
    status: "exited",
    turnCount: previous?.turnCount ?? 0,
    exitedAt: now
  };
  if (previous?.lastUsedAt !== undefined) result.lastUsedAt = previous.lastUsedAt;
  return result;
}

function readPath(context: RuntimeContext, path: string): unknown {
  const segments = path.split(".");
  let current: unknown = context;

  for (const segment of segments) {
    if (typeof current !== "object" || current === null || !(segment in current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }

  return current;
}

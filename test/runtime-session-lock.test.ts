import { describe, expect, it } from "vitest";
import { InMemoryRuntimeSessionLock } from "../src/runtime/session-lock.js";

describe("Runtime session lock", () => {
  it("serializes the same tenant session", async () => {
    const lock = new InMemoryRuntimeSessionLock();
    let active = 0;
    let maximum = 0;
    const task = async () => lock.runExclusive({ tenantId: "tenant-1", sessionId: "session-1" }, async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
    });

    await Promise.all([task(), task()]);
    expect(maximum).toBe(1);
  });

  it("does not serialize different sessions or tenants", async () => {
    const lock = new InMemoryRuntimeSessionLock();
    let active = 0;
    let maximum = 0;
    const task = (sessionId: string, tenantId = "tenant-1") => lock.runExclusive({ tenantId, sessionId }, async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
    });

    await Promise.all([task("session-1"), task("session-2"), task("session-1", "tenant-2")]);
    expect(maximum).toBe(3);
  });

  it("releases the lock after a failed task", async () => {
    const lock = new InMemoryRuntimeSessionLock();
    await expect(lock.runExclusive({ tenantId: "tenant-1", sessionId: "session-1" }, async () => {
      throw new Error("failed");
    })).rejects.toThrow("failed");

    await expect(lock.runExclusive({ tenantId: "tenant-1", sessionId: "session-1" }, async () => "ok")).resolves.toBe("ok");
  });
});

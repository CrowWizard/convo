import { describe, expect, it } from "vitest";
import { createSessionState } from "../src/runtime/runtime-context.js";
import { createReferenceState } from "../src/reference/reference-types.js";
import { InMemorySessionStore } from "../src/storage/redis/session-store.js";
import { message } from "./helpers.js";

describe("SessionStore contract", () => {
  it("serializes, deserializes and deletes session state", async () => {
    const store = new InMemorySessionStore();
    const session = createSessionState(message("hello"));
    session.slots.orderId = "AB-12345";
    (session.referenceState ??= createReferenceState()).sequence = 1;

    await store.saveSession(session);
    await expect(store.loadSession("tenant-1", "session-1")).resolves.toMatchObject({
      slots: { orderId: "AB-12345" },
      referenceState: { version: 1, sequence: 1 }
    });

    await store.deleteSession("tenant-1", "session-1");
    await expect(store.loadSession("tenant-1", "session-1")).resolves.toBeUndefined();
  });
});

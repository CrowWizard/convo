import {describe, expect, it, vi} from "vitest";
import {ActionExecutor} from "../src/runtime/action-executor.js";
import {EventRecorder} from "../src/runtime/event-recorder.js";
import {ResponseRenderer} from "../src/runtime/response-renderer.js";
import {createRuntimeContext, createSessionState} from "../src/runtime/runtime-context.js";
import {FsmEngine} from "../src/fsm/fsm-engine.js";
import {FlowRegistry} from "../src/flow/flow-registry.js";
import {InMemoryKnowledgeProvider} from "../src/knowledge/in-memory-knowledge-provider.js";
import {SlotManager} from "../src/slot/slot-manager.js";
import {FlowStackManager} from "../src/stack/flow-stack-manager.js";
import {InMemoryConversationEventStore} from "../src/storage/postgres/conversation-event-store.js";
import {message} from "./helpers.js";

describe("ActionExecutor", () => {
  it("rejects a forged skip_slot transition that does not match the current Flow state", async () => {
    const incoming = message("跳过");
    const session = createSessionState(incoming);
    const flow = {
      name: "optional_profile",
      intent: "optional_profile",
      initial_state: "collect_optional",
      states: {
        collect_optional: {
          slot: "optional_note",
          slotPolicy: {required: false, canSkip: true},
          next: "done",
          terminal: false
        },
        done: {prompt: "完成", terminal: true}
      }
    } as const;
    session.activeFlow = {flowName: flow.name, currentState: "collect_optional", slots: {}, completed: false};
    session.flowStates[flow.name] = session.activeFlow;
    const context = createRuntimeContext(incoming, session, {id: incoming.userId, tenantId: incoming.tenantId, profile: {}});
    const runActiveFlow = vi.fn(async () => "不应执行");
    const executor = new ActionExecutor({
      flows: new FlowRegistry([flow]),
      fsm: new FsmEngine(),
      stack: new FlowStackManager(),
      slots: new SlotManager(),
      knowledge: new InMemoryKnowledgeProvider(),
      eventRecorder: new EventRecorder({events: new InMemoryConversationEventStore()}),
      responseRenderer: new ResponseRenderer(),
      runActiveFlow
    });

    const reply = await executor.executePlan({
      decisions: [{type: "skip_slot", flowName: flow.name, slotName: "other_slot", nextState: "done"}]
    }, context);

    expect(reply).toContain("仍是当前流程需要确认");
    expect(context.session.activeFlow?.currentState).toBe("collect_optional");
    expect(context.session.policyState.skippedSlots).toBeUndefined();
    expect(runActiveFlow).not.toHaveBeenCalled();
  });
});

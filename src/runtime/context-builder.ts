import { UserSignalDetector } from "../policy/signals/user-signal-detector.js";
import type { UserStore } from "../storage/postgres/user-store.js";
import type { SessionStore } from "../storage/redis/session-store.js";
import type { IncomingMessage } from "../types/message.js";
import { createRuntimeContext, createSessionState, type RuntimeContext } from "./runtime-context.js";
import { TenantNotActiveError } from "./runtime-errors.js";
import type { TenantRuntimeConfigResolver } from "./tenant-runtime-config.js";

export type ContextBuilderDependencies = {
  sessions: SessionStore;
  users: UserStore;
  tenantRuntime?: TenantRuntimeConfigResolver | undefined;
};

export class ContextBuilder {
  private readonly userSignalDetector = new UserSignalDetector();

  public constructor(private readonly dependencies: ContextBuilderDependencies) {}

  public async build(message: IncomingMessage): Promise<RuntimeContext> {
    const tenant = await this.dependencies.tenantRuntime?.getActiveTenant(message.tenantId);

    if (this.dependencies.tenantRuntime !== undefined && tenant === undefined) {
      throw new TenantNotActiveError(message.tenantId);
    }

    const loadedSession = await this.dependencies.sessions.loadSession(message.tenantId, message.sessionId);
    const session = loadedSession ?? createSessionState(message);
    const user = await this.dependencies.users.getOrCreateUser(message.tenantId, message.userId);
    const context = createRuntimeContext(message, session, user, {
      id: message.tenantId,
      settings: tenant?.settings ?? {}
    });
    context.temp.userSignal = this.userSignalDetector.detect(context);
    return context;
  }
}

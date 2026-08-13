export class TenantNotActiveError extends Error {
  public readonly code = "tenant_not_active";
  public readonly statusCode = 403;

  public constructor(tenantId: string) {
    super(`Tenant is not active: ${tenantId}`);
  }
}

export class SessionUserMismatchError extends Error {
  public readonly code = "session_user_mismatch";
  public readonly statusCode = 403;

  public constructor(sessionId: string) {
    super(`Session does not belong to the current user: ${sessionId}`);
  }
}

export class TenantNotActiveError extends Error {
  public readonly code = "tenant_not_active";
  public readonly statusCode = 403;

  public constructor(tenantId: string) {
    super(`Tenant is not active: ${tenantId}`);
  }
}

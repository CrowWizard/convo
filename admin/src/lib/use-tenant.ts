import { useCallback, useEffect, useState } from "react";

/*
 * TenantSwitch data context. The active tenant only switches the data scope;
 * per DESIGN.md "The Tenant Boundary Rule" it must NOT switch theme tokens.
 * Selection persists to localStorage so refreshes remember scope.
 */

const TENANT_STORAGE_KEY = "convo-admin:active-tenant-id";

export function useActiveTenant(): {
  activeTenantId: string | undefined;
  setActiveTenantId: (id: string | undefined) => void;
} {
  const [activeTenantId, setActiveTenantId] = useState<string | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    return window.localStorage.getItem(TENANT_STORAGE_KEY) ?? undefined;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeTenantId === undefined) {
      window.localStorage.removeItem(TENANT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TENANT_STORAGE_KEY, activeTenantId);
    }
  }, [activeTenantId]);

  const set = useCallback((id: string | undefined) => setActiveTenantId(id), []);
  return { activeTenantId, setActiveTenantId: set };
}
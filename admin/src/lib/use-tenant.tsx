import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "./auth";

/*
 * TenantSwitch data context. The active tenant only switches the data scope;
 * per DESIGN.md "The Tenant Boundary Rule" it must NOT switch theme tokens.
 * Selection persists to localStorage so refreshes remember scope.
 */

const TENANT_STORAGE_KEY = "convo-admin:active-tenant-id";

type TenantContextValue = {
  activeTenantId: string | undefined;
  setActiveTenantId: (id: string | undefined) => void;
};

const TenantContext = createContext<TenantContextValue | null>(null);

export function TenantProvider({ children }: { children: ReactNode }) {
  const { account, tenants, defaultTenantId } = useAuth();
  const [activeTenantId, setActiveTenantId] = useState<string | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    return window.localStorage.getItem(TENANT_STORAGE_KEY) ?? undefined;
  });

  useEffect(() => {
    if (account?.role === "tenant_admin") {
      setActiveTenantId(account.tenantId ?? undefined);
      return;
    }

    if (activeTenantId && !tenants.some((tenant) => tenant.id === activeTenantId)) {
      setActiveTenantId(defaultTenantId ?? undefined);
    }
  }, [account, activeTenantId, defaultTenantId, tenants]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeTenantId === undefined) {
      window.localStorage.removeItem(TENANT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TENANT_STORAGE_KEY, activeTenantId);
    }
  }, [activeTenantId]);

  const set = useCallback((id: string | undefined) => {
    if (account?.role === "tenant_admin") return;
    setActiveTenantId(id);
  }, [account?.role]);

  const value = useMemo(() => ({ activeTenantId, setActiveTenantId: set }), [activeTenantId, set]);
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useActiveTenant(): {
  activeTenantId: string | undefined;
  setActiveTenantId: (id: string | undefined) => void;
} {
  const context = useContext(TenantContext);
  if (context === null) throw new Error("useActiveTenant must be used within TenantProvider");
  return context;
}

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
  const effectiveActiveTenantId = useMemo(() => {
    if (account?.role === "tenant_admin") return account.tenantId ?? undefined;
    if (activeTenantId === undefined) return undefined;
    return tenants.some((tenant) => tenant.id === activeTenantId) ? activeTenantId : undefined;
  }, [account?.role, account?.tenantId, activeTenantId, tenants]);

  useEffect(() => {
    if (account?.role === "tenant_admin") {
      setActiveTenantId(account.tenantId ?? undefined);
      return;
    }

    if (activeTenantId && tenants.length > 0 && !tenants.some((tenant) => tenant.id === activeTenantId)) {
      setActiveTenantId(defaultTenantId ?? undefined);
    }
  }, [account, activeTenantId, defaultTenantId, tenants]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (effectiveActiveTenantId === undefined) {
      window.localStorage.removeItem(TENANT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TENANT_STORAGE_KEY, effectiveActiveTenantId);
    }
  }, [effectiveActiveTenantId]);

  const set = useCallback((id: string | undefined) => {
    if (account?.role === "tenant_admin") return;
    if (id !== undefined && !tenants.some((tenant) => tenant.id === id)) return;
    setActiveTenantId(id);
  }, [account?.role, tenants]);

  const value = useMemo(
    () => ({ activeTenantId: effectiveActiveTenantId, setActiveTenantId: set }),
    [effectiveActiveTenantId, set]
  );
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

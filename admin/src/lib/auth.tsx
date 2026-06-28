import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { ADMIN_UNAUTHORIZED_EVENT, AdminApiError } from "./api";
import { adminEndpoints, type AuthMe } from "./endpoints";
import { LoadingState } from "@/components/state-view";

type AuthContextValue = {
  loading: boolean;
  account: AuthMe["account"] | null;
  tenants: AuthMe["tenants"];
  defaultTenantId: string | null;
  error: AdminApiError | null;
  login: (email: string, password: string) => Promise<AuthMe>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<AuthMe | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AdminApiError | null>(null);

  const applySession = useCallback((next: AuthMe | null) => {
    setSession(next);
    setError(null);
  }, []);

  const refreshMe = useCallback(async () => {
    setLoading(true);
    try {
      const next = await adminEndpoints.me();
      applySession(next);
      return next;
    } catch (cause) {
      if (cause instanceof AdminApiError && cause.status === 401) {
        applySession(null);
        return null;
      }
      setError(cause instanceof AdminApiError ? cause : new AdminApiError(String(cause), 0, null));
      return null;
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    const handler = () => applySession(null);
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, handler);
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, handler);
  }, [applySession]);

  const login = useCallback(async (email: string, password: string) => {
    const next = await adminEndpoints.login({ email, password });
    applySession(next);
    return next;
  }, [applySession]);

  const logout = useCallback(async () => {
    try {
      await adminEndpoints.logout();
    } finally {
      applySession(null);
    }
  }, [applySession]);

  const value = useMemo<AuthContextValue>(() => ({
    loading,
    account: session?.account ?? null,
    tenants: session?.tenants ?? [],
    defaultTenantId: session?.defaultTenantId ?? null,
    error,
    login,
    logout,
    refreshMe
  }), [error, loading, login, logout, refreshMe, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();

  if (auth.loading) return <FullPageLoading />;
  if (auth.account === null) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  return <>{children}</>;
}

export function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [params] = useSearchParams();
  const redirect = params.get("redirect") || "/";

  if (auth.loading) return <FullPageLoading />;
  if (auth.account !== null) return <Navigate to={redirect} replace />;
  return <>{children}</>;
}

function FullPageLoading() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-canvas">
      <LoadingState label="恢复后台会话..." />
    </div>
  );
}

import { Navigate, Routes, Route } from "react-router-dom";
import type { ReactNode } from "react";
import { RequireAuth, RedirectIfAuthed, useAuth } from "./lib/auth";
import { AppShell } from "./shell/AppShell";
import { LoginPage } from "./features/auth/LoginPage";
import { OverviewPage } from "./features/overview/OverviewPage";
import { ConversationsPage } from "./features/conversations/ConversationsPage";
import { FlowsPage } from "./features/flows/FlowsPage";
import { FlowDetailPage } from "./features/flows/FlowDetailPage";
import { IntentsPage } from "./features/intents/IntentsPage";
import { ToolsPage } from "./features/tools/ToolsPage";
import { LlmProviderPage } from "./features/providers/LlmProviderPage";
import { KnowledgeProviderPage } from "./features/providers/KnowledgeProviderPage";
import { TenantsPage } from "./features/tenants/TenantsPage";
import { TenantDetailPage } from "./features/tenants/TenantDetailPage";
import { SettingsPage } from "./features/system/SettingsPage";
import { ProductsPage } from "./features/products/ProductsPage";
import { ProductImportPage } from "./features/products/ProductImportPage";
import { ProductImportJobPage } from "./features/products/ProductImportJobPage";
import { ProductDetailPage } from "./features/products/ProductDetailPage";
import { ProductManualCreatePage } from "./features/products/ProductManualCreatePage";
import { ProductTemplatePage } from "./features/products/ProductTemplatePage";
import { ChannelsPage } from "./features/channels/ChannelsPage";
import { BusinessContextPage } from "./features/tenant-context/BusinessContextPage";
import { TenantTestPage } from "./features/testing/TenantTestPage";
import { ApplicationsPage } from "./features/applications/ApplicationsPage";
import { useActiveTenant } from "./lib/use-tenant";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<RedirectIfAuthed><LoginPage /></RedirectIfAuthed>} />
      <Route path="*" element={
        <RequireAuth>
          <AppShell>
            <Routes>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/conversations" element={<ConversationsPage />} />
              <Route path="/products" element={<TenantOnly><ProductsPage /></TenantOnly>} />
              <Route path="/products/new" element={<TenantOnly><ProductManualCreatePage /></TenantOnly>} />
              <Route path="/products/import" element={<TenantOnly><ProductImportPage /></TenantOnly>} />
              <Route path="/products/import/:jobId" element={<TenantOnly><ProductImportJobPage /></TenantOnly>} />
              <Route path="/products/:id" element={<TenantOnly><ProductDetailPage /></TenantOnly>} />
              <Route path="/product-templates" element={<PlatformOnly><ProductTemplatePage /></PlatformOnly>} />
              <Route path="/channels" element={<ChannelsPage />} />
              <Route path="/applications" element={<TenantOnly><ApplicationsPage /></TenantOnly>} />
              <Route path="/test" element={<TenantOnly><TenantTestPage /></TenantOnly>} />
              <Route path="/business-context" element={<TenantOnly><BusinessContextPage /></TenantOnly>} />
              <Route path="/flows" element={<TenantOnly><FlowsPage /></TenantOnly>} />
              <Route path="/flows/:id" element={<TenantOnly><FlowDetailPage /></TenantOnly>} />
              <Route path="/intents" element={<TenantOnly><IntentsPage /></TenantOnly>} />
              <Route path="/tools" element={<TenantOnly><ToolsPage /></TenantOnly>} />
              <Route path="/providers/llm" element={<PlatformOnly><LlmProviderPage /></PlatformOnly>} />
              <Route path="/providers/knowledge" element={<PlatformOnly><KnowledgeProviderPage /></PlatformOnly>} />
              <Route path="/tenants" element={<PlatformOnly><TenantsPage /></PlatformOnly>} />
              <Route path="/tenants/:id" element={<PlatformOnly><TenantDetailPage /></PlatformOnly>} />
              <Route path="/settings" element={<PlatformOnly><SettingsPage /></PlatformOnly>} />
            </Routes>
          </AppShell>
        </RequireAuth>
      } />
    </Routes>
  );
}

function PlatformOnly({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  return account?.role === "platform_admin" ? <>{children}</> : <Navigate to="/" replace />;
}

function TenantOnly({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  const { activeTenantId } = useActiveTenant();
  const allowed = account?.role === "tenant_admin" || (account?.role === "platform_admin" && activeTenantId !== undefined);
  return allowed ? <>{children}</> : <Navigate to="/product-templates" replace />;
}

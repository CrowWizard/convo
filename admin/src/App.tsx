import { Routes, Route } from "react-router-dom";
import { RequireAuth, RedirectIfAuthed } from "./lib/auth";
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
              <Route path="/flows" element={<FlowsPage />} />
              <Route path="/flows/:id" element={<FlowDetailPage />} />
              <Route path="/intents" element={<IntentsPage />} />
              <Route path="/tools" element={<ToolsPage />} />
              <Route path="/providers/llm" element={<LlmProviderPage />} />
              <Route path="/providers/knowledge" element={<KnowledgeProviderPage />} />
              <Route path="/tenants" element={<TenantsPage />} />
              <Route path="/tenants/:id" element={<TenantDetailPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </AppShell>
        </RequireAuth>
      } />
    </Routes>
  );
}

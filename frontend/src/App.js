import { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import AdminLayout from "@/components/AdminLayout";
import Dashboard from "@/pages/Dashboard";
import KnowledgeBase from "@/pages/KnowledgeBase";
import ApiIntegrations from "@/pages/ApiIntegrations";
import Conversations from "@/pages/Conversations";
import BotSettings from "@/pages/BotSettings";
import DiscordSettings from "@/pages/DiscordSettings";
import Zendesk from "@/pages/Zendesk";
import ZendeskSettings from "@/pages/ZendeskSettings";
import ApiKeys from "@/pages/ApiKeys";
import DiscordDrafts from "@/pages/DiscordDrafts";
import DiscordAppSetup from "@/pages/DiscordAppSetup";
import EmbedCode from "@/pages/EmbedCode";
import ChatPage from "@/pages/ChatPage";
import ChatWidget from "@/pages/ChatWidget";
import Login from "@/pages/Login";
import Register from "@/pages/Register";
import VerifyEmail from "@/pages/VerifyEmail";
import InstanceSelect from "@/pages/InstanceSelect";
import Instances from "@/pages/Instances";
import Users from "@/pages/Users";
import Profile from "@/pages/Profile";
import ForgotPassword from "@/pages/ForgotPassword";
import ResetPassword from "@/pages/ResetPassword";
import Docs from "@/pages/Docs";
import "@/App.css";

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user ? children : <Navigate to="/login" replace />;
}

function AdminOnlyRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return user.role === "superadmin" ? children : <Navigate to="/admin" replace />;
}

function PublicOnlyRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  return !user ? children : <Navigate to="/admin" replace />;
}

function AppRoutes() {
  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  return (
    <Routes>
      {/* Public auth pages */}
      <Route path="/login" element={<PublicOnlyRoute><Login /></PublicOnlyRoute>} />
      <Route path="/register" element={<PublicOnlyRoute><Register /></PublicOnlyRoute>} />
      <Route path="/verify" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<PublicOnlyRoute><ForgotPassword /></PublicOnlyRoute>} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/select-instance" element={<ProtectedRoute><InstanceSelect /></ProtectedRoute>} />

      {/* Admin area */}
      <Route path="/admin" element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="analytics" element={<Navigate to="/admin" replace />} />
        <Route path="knowledge" element={<KnowledgeBase />} />
        <Route path="conversations" element={<Conversations />} />
        <Route path="settings" element={<BotSettings />} />
        <Route path="discord" element={<DiscordSettings />} />
        <Route path="zendesk" element={<Zendesk />} />
        <Route path="zendesk-settings" element={<ZendeskSettings />} />
        <Route path="api-keys" element={<AdminOnlyRoute><ApiKeys /></AdminOnlyRoute>} />
        <Route path="discord-drafts" element={<DiscordDrafts />} />
        <Route path="api-integrations" element={<ApiIntegrations />} />
        <Route path="discord-app-setup" element={<AdminOnlyRoute><DiscordAppSetup /></AdminOnlyRoute>} />
        <Route path="embed" element={<EmbedCode />} />
        <Route path="instances" element={<AdminOnlyRoute><Instances /></AdminOnlyRoute>} />
        <Route path="users" element={<AdminOnlyRoute><Users /></AdminOnlyRoute>} />
        <Route path="profile" element={<Profile />} />
      </Route>

      {/* Public chat pages */}
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/widget" element={<ChatWidget />} />
      <Route path="/docs" element={<Docs />} />

      {/* Default redirect */}
      <Route path="/" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
      <Toaster />
    </div>
  );
}

export default App;

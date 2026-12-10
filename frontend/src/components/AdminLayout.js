import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import {
  LayoutDashboard, BookOpen, MessageSquare, Settings,
  BarChart2, Zap, Code2, ExternalLink, Bot, LogOut, ChevronDown, Shield, Users, HelpCircle, SlidersHorizontal, Headphones, Plug, Inbox, Wrench, KeyRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import api from "@/utils/api";
import { colors, fonts, radius } from "@/theme";

const ALL_NAV_ITEMS = [
  { path: "/admin/discord-app-setup", label: "Discord App Setup", icon: SlidersHorizontal, adminOnly: true },
  { path: "/admin/instances", label: "Bot Instances", icon: Shield, adminOnly: true },
  { path: "/admin/users", label: "Assign Users", icon: Users, adminOnly: true },
  { path: "/admin/api-keys", label: "API Keys", icon: KeyRound, adminOnly: true },
  { path: "/admin/settings", label: "Bot Settings", icon: Settings },
  { path: "/admin/discord", label: "Discord Settings", icon: Zap },
  { path: "/admin/discord-drafts", label: "Discord Drafts", icon: Inbox },
  { path: "/admin/zendesk-settings", label: "Zendesk Settings", icon: Wrench },
  { path: "/admin/zendesk", label: "Zendesk Drafts", icon: Headphones },
  { path: "/admin/api-integrations", label: "API Integrations", icon: Plug },
  { path: "/admin/knowledge", label: "Knowledge Base", icon: BookOpen },
  { path: "/admin/conversations", label: "Conversations", icon: MessageSquare },
  { path: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { path: "/admin/analytics", label: "Analytics", icon: BarChart2 },
  { path: "/admin/embed", label: "Embed Code", icon: Code2 },
];

function NoInstanceBanner({ isSuperAdmin }) {
  return (
    <div style={{
      margin: "12px", padding: "12px 14px",
      backgroundColor: "rgba(251, 191, 36, 0.06)", border: "1px solid rgba(251, 191, 36, 0.15)",
      borderRadius: radius.md, fontSize: "12px", color: colors.brand.warning,
      fontFamily: fonts.body, lineHeight: "1.5",
    }}>
      {isSuperAdmin
        ? "Select an instance to manage it."
        : "No workspace assigned. Contact your admin."}
    </div>
  );
}

function detectEnvironment() {
  if (typeof window === "undefined") return null;
  const host = window.location.hostname;
  if (host === "bridgebot.tech" || host === "www.bridgebot.tech") {
    return { label: "PRODUCTION", color: "#F43F5E", bg: "rgba(244,63,94,0.12)", border: "rgba(244,63,94,0.4)" };
  }
  if (host.includes("preview.emergentagent.com") || host.includes("localhost") || host.includes("127.0.0.1")) {
    return { label: "PREVIEW · SANDBOX", color: "#FBBF24", bg: "rgba(251,191,36,0.12)", border: "rgba(251,191,36,0.4)" };
  }
  return null;
}

function EnvironmentBanner() {
  const env = detectEnvironment();
  if (!env) return null;
  return (
    <div
      data-testid="env-banner"
      style={{
        position: "fixed", top: 0, left: 0, right: 0,
        height: "26px",
        backgroundColor: env.bg,
        borderBottom: `1px solid ${env.border}`,
        display: "flex", alignItems: "center", justifyContent: "center",
        gap: "8px",
        zIndex: 1000,
        fontFamily: fonts.mono, fontSize: "10px", fontWeight: "700",
        color: env.color,
        letterSpacing: "0.15em",
        backdropFilter: "blur(8px)",
      }}
    >
      <span style={{
        width: "6px", height: "6px", borderRadius: "50%",
        backgroundColor: env.color,
        boxShadow: `0 0 8px ${env.color}`,
      }} />
      ENV: {env.label}
      <span style={{ opacity: 0.5, fontWeight: "400" }}>·</span>
      <span style={{ opacity: 0.7, fontWeight: "400", textTransform: "lowercase", letterSpacing: "0.05em" }}>
        {typeof window !== "undefined" ? window.location.hostname : ""}
      </span>
    </div>
  );
}

export default function AdminLayout() {
  const { user, instances, selectedInstance, selectInstance, logout } = useAuth();
  const navigate = useNavigate();
  const [dropdownOpen, setDropdownOpen] = useState(false);

  // Discord Drafts (spec 034, 037): @mentions and Replies to the bot for the sidebar badge, checked every
  // minute; a new follow-up (a member replied to the bot's answer) also shows a notification.
  const [feed, setFeed] = useState(null);
  const lastFollowUps = useRef(null);
  useEffect(() => {
    if (!selectedInstance) { setFeed(null); return undefined; }
    lastFollowUps.current = null;
    let stopped = false;
    const check = () => api.get("/discord/drafts-counts").then(({ data }) => {
      if (stopped) return;
      setFeed(data);
      if (lastFollowUps.current !== null && data.follow_ups > lastFollowUps.current) {
        toast("A member replied to the bot in Discord", {
          description: "It's in Discord Drafts → Replies.",
          action: { label: "Open", onClick: () => navigate("/admin/discord-drafts") },
        });
      }
      lastFollowUps.current = data.follow_ups;
    }).catch(() => {});
    check();
    const timer = setInterval(check, 60000);
    return () => { stopped = true; clearInterval(timer); };
  }, [selectedInstance]); // eslint-disable-line react-hooks/exhaustive-deps

  const navItems = ALL_NAV_ITEMS.filter(
    (item) => !item.adminOnly || user?.role === "superadmin"
  );

  const handleLogout = () => { logout(); navigate("/login"); };
  const handleInstanceSwitch = (inst) => { selectInstance(inst); setDropdownOpen(false); };

  return (
    <div style={{ display: "flex", minHeight: "100vh", backgroundColor: colors.bg.base, paddingTop: "26px" }}>
      <EnvironmentBanner />
      <aside style={{
        width: "250px", backgroundColor: colors.bg.surface,
        borderRight: `1px solid ${colors.border.default}`,
        display: "flex", flexDirection: "column",
        position: "fixed", top: "26px", left: 0, height: "calc(100vh - 26px)", zIndex: 10,
      }}>
        {/* Logo */}
        <div style={{ padding: "20px 20px 16px", borderBottom: `1px solid ${colors.border.default}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
            <div style={{
              width: "36px", height: "36px",
              background: `linear-gradient(135deg, ${colors.brand.primary}, ${colors.brand.light})`,
              borderRadius: radius.md, display: "flex", alignItems: "center", justifyContent: "center",
              boxShadow: "0 4px 12px rgba(59, 130, 246, 0.3)",
            }}>
              <Bot size={20} color="#FFFFFF" />
            </div>
            <div>
              <span style={{
                fontFamily: fonts.heading, fontSize: "18px", fontWeight: "700",
                color: colors.text.primary, letterSpacing: "-0.3px",
              }}>
                Bridge<span style={{ color: colors.brand.light }}>Bot</span>
              </span>
              <p style={{
                fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted,
                textTransform: "uppercase", letterSpacing: "0.15em", margin: 0,
              }}>AI Platform</p>
            </div>
          </div>

          {/* Instance selector */}
          {instances.length > 0 && (
            <div style={{ position: "relative" }}>
              <button
                data-testid="instance-switcher"
                onClick={() => setDropdownOpen(!dropdownOpen)}
                style={{
                  width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
                  padding: "9px 12px", backgroundColor: colors.bg.panel,
                  border: `1px solid ${colors.border.default}`, borderRadius: radius.md,
                  cursor: "pointer", transition: "border-color 0.25s, box-shadow 0.25s",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                  <div style={{
                    width: "22px", height: "22px",
                    background: `linear-gradient(135deg, rgba(59,130,246,0.2), rgba(96,165,250,0.1))`,
                    borderRadius: radius.sm, display: "flex", alignItems: "center", justifyContent: "center",
                    flexShrink: 0,
                  }}>
                    <Bot size={11} color={colors.brand.light} />
                  </div>
                  <span style={{
                    fontFamily: fonts.body, fontSize: "12px", fontWeight: "500",
                    color: selectedInstance ? colors.text.primary : colors.text.muted,
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}>
                    {selectedInstance ? selectedInstance.name : "Select workspace"}
                  </span>
                </div>
                <ChevronDown size={13} color={colors.text.muted} style={{ transition: "transform 0.2s", transform: dropdownOpen ? "rotate(180deg)" : "none" }} />
              </button>

              {dropdownOpen && (
                <div style={{
                  position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0,
                  backgroundColor: colors.bg.panel, border: `1px solid ${colors.border.default}`,
                  borderRadius: radius.md, zIndex: 100, overflow: "hidden",
                  boxShadow: "0 12px 32px rgba(0, 0, 0, 0.4)",
                }}>
                  {instances.map(inst => (
                    <button
                      key={inst.id}
                      data-testid={`switch-instance-${inst.id}`}
                      onClick={() => handleInstanceSwitch(inst)}
                      style={{
                        width: "100%", padding: "10px 14px",
                        backgroundColor: selectedInstance?.id === inst.id ? colors.bg.hover : "transparent",
                        border: "none", textAlign: "left", cursor: "pointer",
                        borderBottom: `1px solid ${colors.border.muted}`,
                        transition: "background-color 0.15s",
                        fontFamily: fonts.body, fontSize: "12px", fontWeight: "500",
                        color: selectedInstance?.id === inst.id ? colors.brand.light : colors.text.primary,
                      }}
                    >
                      {inst.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {!selectedInstance && <NoInstanceBanner isSuperAdmin={user?.role === "superadmin"} />}

        {/* Nav */}
        <nav style={{ flex: 1, padding: "10px 12px", overflowY: "auto" }}>
          {user?.role === "superadmin" && (
            <p style={{
              fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted,
              textTransform: "uppercase", letterSpacing: "0.15em",
              margin: "4px 14px 8px", display: "flex", alignItems: "center", gap: "6px",
            }}>
              <Shield size={9} /> Admin
            </p>
          )}
          {navItems.map(({ path, label, icon: Icon, exact, adminOnly }, idx) => {
            const prev = navItems[idx - 1];
            const showDivider = prev && prev.adminOnly && !adminOnly;
            return (
              <div key={path}>
                {showDivider && (
                  <>
                    <div style={{
                      height: "1px", backgroundColor: colors.border.subtle,
                      margin: "10px 8px",
                    }} />
                    <p style={{
                      fontFamily: fonts.mono, fontSize: "9px", color: colors.text.muted,
                      textTransform: "uppercase", letterSpacing: "0.15em",
                      margin: "0 14px 8px",
                    }}>
                      Workspace
                    </p>
                  </>
                )}
                <NavLink
                  to={path} end={exact}
                  data-testid={`nav-${label.toLowerCase().replace(/\s+/g, '-')}`}
                  style={({ isActive }) => ({
                    display: "flex", alignItems: "center", gap: "10px",
                    padding: "9px 14px", marginBottom: "2px", borderRadius: radius.md,
                    textDecoration: "none",
                    fontFamily: fonts.body, fontSize: "13px", fontWeight: isActive ? "600" : "400",
                    color: isActive ? colors.brand.light : colors.text.secondary,
                    backgroundColor: isActive ? "rgba(59, 130, 246, 0.1)" : "transparent",
                    transition: "all 0.2s ease",
                  })}
                >
                  <Icon size={16} />
                  {label}
                  {path === "/admin/discord-drafts" && (feed?.new || 0) + (feed?.follow_ups || 0) > 0 && (
                    <span data-testid="discord-feed-badge" title={`${feed.new || 0} @mention${feed.new === 1 ? "" : "s"}, ${feed.follow_ups || 0} repl${feed.follow_ups === 1 ? "y" : "ies"} to the bot`}
                      style={{ marginLeft: "auto", minWidth: "20px", padding: "1px 6px", borderRadius: "10px", fontSize: "11px", fontWeight: 600, textAlign: "center",
                        color: "#fff", backgroundColor: feed.follow_ups ? colors.brand.warning : colors.brand.blue }}>
                      {(feed.new || 0) + (feed.follow_ups || 0)}
                    </span>
                  )}
                </NavLink>
              </div>
            );
          })}
        </nav>

        {/* Bottom */}
        <div style={{ padding: "12px 16px", borderTop: `1px solid ${colors.border.default}` }}>
          <a
            href={`/chat${selectedInstance ? `?instance=${selectedInstance.id}` : ""}`}
            target="_blank" rel="noopener noreferrer"
            data-testid="nav-open-chat"
            style={{
              display: "flex", alignItems: "center", gap: "8px",
              color: colors.brand.light, fontSize: "12px",
              fontFamily: fonts.body, fontWeight: "500",
              textDecoration: "none", marginBottom: "14px",
              transition: "color 0.2s",
            }}
          >
            <ExternalLink size={12} /> Open Chat Demo
          </a>
          <a
            href="/docs" target="_blank" rel="noopener noreferrer"
            data-testid="docs-link"
            style={{
              display: "flex", alignItems: "center", gap: "7px",
              color: colors.text.secondary, fontSize: "12px",
              fontFamily: fonts.body, fontWeight: "500",
              textDecoration: "none", marginBottom: "14px",
              transition: "color 0.2s",
            }}
          >
            <HelpCircle size={12} /> Documentation
          </a>
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "10px 0",
          }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p style={{
                fontFamily: fonts.body, fontSize: "12px", fontWeight: "500",
                color: colors.text.primary, margin: 0,
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}>{user?.username || user?.email}</p>
              <p style={{
                fontFamily: fonts.mono, fontSize: "9px",
                color: user?.role === "superadmin" ? colors.brand.light : colors.text.muted,
                margin: "2px 0 0", textTransform: "uppercase", letterSpacing: "0.12em",
              }}>{user?.role === "superadmin" ? "Admin" : "User"}</p>
            </div>
            <button
              data-testid="logout-btn" onClick={handleLogout} title="Sign out"
              style={{
                background: "none", border: "none", cursor: "pointer",
                padding: "6px", borderRadius: radius.sm, marginLeft: "8px",
                display: "flex", alignItems: "center", transition: "opacity 0.2s",
              }}
            >
              <LogOut size={15} color={colors.text.secondary} />
            </button>
          </div>
        </div>
      </aside>

      <main style={{ marginLeft: "250px", flex: 1, minHeight: "100vh", backgroundColor: colors.bg.base }}
        onClick={() => dropdownOpen && setDropdownOpen(false)}
      >
        <Outlet />
      </main>
    </div>
  );
}

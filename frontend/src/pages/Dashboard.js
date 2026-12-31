import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { Activity, ArrowRight, Coins, Headphones, LayoutDashboard, Radar, RefreshCw, Zap } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import KeyActivity, { money, num } from "@/components/KeyActivity";
import { TAB_SCALE, PAGE_COLUMN, S, Row, Pill, PageHeader, SummaryItem, SummaryDivider, SummaryBar, OutlineButton } from "@/components/SettingsUI";

const REFRESH_MS = 60000;
const when = (ts) => (ts ? new Date(ts).toLocaleString() : null);
const failedLast = (s) => s?.last_failure && (!s.last_success || s.last_failure.timestamp > s.last_success.timestamp);

// An agent BridgeBot reaches over HTTP (ZD agent, MARS): off / down / warn / up.
function agentState(s) {
  if (!s) return "checking";
  if (s.error) return "error";
  if (!s.configured || s.enabled === false) return "off";
  if (!s.health?.ok) return "down";
  return failedLast(s) ? "warn" : "up";
}

// The Discord bot runs inside BridgeBot: online or not, and whether its latest draft failed.
function discordState(status, drafts) {
  if (!status) return "checking";
  if (status.error) return "error";
  if (status.status !== "online") return "down";
  return failedLast(drafts) ? "warn" : "up";
}

const PILLS = {
  checking: ["off", "Checking…"], up: ["ok", "Up and responding"], warn: ["warn", "Up, latest run failed"],
  down: ["bad", "Not responding"], off: ["off", "Not set up"], error: ["bad", "Couldn’t check"],
};

function StatePill({ state, testId }) {
  const [tone, text] = PILLS[state] || PILLS.error;
  return <Pill tone={tone} testId={testId}>{text}</Pill>;
}

function Detail({ children, testId }) {
  return (
    <p data-testid={testId} style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: "10px 0 0 42px",
      lineHeight: 1.55, overflowWrap: "anywhere" }}>{children}</p>
  );
}

function runsLine(s) {
  const parts = [`${num(s.runs_24h)} run${s.runs_24h === 1 ? "" : "s"} in the last 24 hours`];
  if (s.failures_24h) parts.push(`${num(s.failures_24h)} failed`);
  if (s.last_success) parts.push(`last success ${when(s.last_success.timestamp)}`);
  if (failedLast(s)) parts.push(`last failure ${when(s.last_failure.timestamp)}${s.last_failure.error ? ` (${s.last_failure.error})` : ""}`);
  return parts.join(" · ");
}

function healthProblem(s) {
  const h = s?.health || {};
  return s?.configured && !h.ok && (h.error || h.message) ? ` · ${h.error || h.message}` : "";
}

const sectionTitle = { fontFamily: fonts.heading, fontSize: "24px", fontWeight: 600, color: colors.text.primary, margin: 0 };

// Dashboard: whether every agent is up and responding, and what this workspace's API keys are spending.
export default function Dashboard() {
  const { selectedInstance, user } = useAuth();
  const id = selectedInstance?.id;
  const navigate = useNavigate();
  const [discord, setDiscord] = useState(null);
  const [drafts, setDrafts] = useState(null);
  const [zd, setZd] = useState(null);
  const [gridscan, setGridscan] = useState(null);
  const [usage, setUsage] = useState(null);
  const [checkedAt, setCheckedAt] = useState(null);
  const [reload, setReload] = useState(0);
  const admin = user?.role === "superadmin";  // spec 053: a regular user sees only their own spend and calls

  const check = useCallback(() => {
    const failed = { error: true };
    Promise.all([
      api.get("/discord/status").then(({ data }) => setDiscord(data)).catch(() => setDiscord(failed)),
      api.get("/discord/draft-agent/status").then(({ data }) => setDrafts(data)).catch(() => setDrafts(null)),
      api.get("/zendesk/agent/status").then(({ data }) => setZd(data)).catch(() => setZd(failed)),
      api.get("/api-integrations/agent/status").then(({ data }) => setGridscan(data)).catch(() => setGridscan(failed)),
      api.get("/admin/key-activity?limit=1").then(({ data }) => setUsage(data)).catch(() => setUsage(null)),
    ]).then(() => setCheckedAt(new Date()));
  }, []);

  useEffect(() => {
    if (!id) return undefined;
    setDiscord(null); setDrafts(null); setZd(null); setGridscan(null); setUsage(null); setCheckedAt(null);
    check();
    const timer = setInterval(check, REFRESH_MS);
    return () => clearInterval(timer);
  }, [id, check]);

  if (!id) {
    return (
      <div style={{ ...T.page, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
        <p style={{ fontFamily: fonts.heading, fontSize: "22px", fontWeight: "700", color: colors.text.primary, margin: "0 0 8px" }}>No workspace selected</p>
        <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary }}>
          {user?.role === "superadmin" ? "Create an instance from the Instances page, then select it from the sidebar."
            : "Contact your admin to get access to a workspace."}
        </p>
      </div>
    );
  }

  const states = { discord: discordState(discord, drafts), zd: agentState(zd), gridscan: agentState(gridscan) };
  const all = Object.values(states);
  const checking = all.includes("checking");
  const setUp = all.filter((s) => s !== "off");
  const healthy = all.filter((s) => s === "up").length;
  const allPill = checking ? <Pill tone="off" testId="agents-overall-pill">Checking…</Pill>
    : healthy === setUp.length ? <Pill tone="ok" testId="agents-overall-pill">All up</Pill>
    : setUp.some((s) => s === "down" || s === "error") ? <Pill tone="bad" testId="agents-overall-pill">Needs attention</Pill>
    : <Pill tone="warn" testId="agents-overall-pill">Recent failure</Pill>;
  const t = usage?.totals || {};
  const spend = (period) => (usage ? money(t[period]?.cost) : "…");

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<LayoutDashboard size={40} color={colors.brand.lighter} />} title="Dashboard"
        subtitle={admin ? "Whether every agent is up and responding, and what the API keys are spending."
          : "Whether every agent is up and responding, and what your own work with the bot has cost."} />

      <SummaryBar testId="dashboard-summary">
        <SummaryItem icon={<Activity size={24} color={colors.brand.lighter} />} label="Agents"
          value={checking ? "…" : `${healthy} of ${setUp.length} up`} extra={allPill} />
        <SummaryDivider />
        <SummaryItem icon={<Coins size={24} color={colors.text.primary} />} label={admin ? "Spend today" : "My spend today"} value={spend("today")} />
        <SummaryDivider />
        <SummaryItem icon={<Coins size={24} color={colors.text.primary} />} label={admin ? "Last 7 days" : "My last 7 days"} value={spend("days_7")} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Coins size={24} color={colors.text.primary} />} label={admin ? "Last 30 days" : "My last 30 days"} value={spend("days_30")} />
        </div>
        <OutlineButton icon={RefreshCw} onClick={() => { check(); setReload((n) => n + 1); }} testId="dashboard-refresh">Check again</OutlineButton>
      </SummaryBar>

      <div style={{ marginTop: "34px" }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "12px", marginBottom: "14px" }}>
          <h2 style={sectionTitle}>Agents</h2>
          <span style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary }} data-testid="dashboard-checked-at">
            {checkedAt ? `Checked at ${checkedAt.toLocaleTimeString()} · checks again every minute` : "Checking…"}
          </span>
        </div>
        <div style={{ ...S.card, padding: "6px 28px" }} data-testid="dashboard-agents">
          <Row first inline icon={Zap} title="Discord bot" testId="agent-discord"
            desc={discord?.bot_name ? `Online as ${discord.bot_name}. Answers in Discord and writes drafts (Answer this).`
              : "Answers in Discord and writes drafts (Answer this)."}
            aside={drafts && <Detail testId="agent-discord-detail">Drafts: {runsLine(drafts)}{drafts.pending_drafts ? ` · ${num(drafts.pending_drafts)} waiting` : ""}</Detail>}>
            <StatePill state={states.discord} testId="agent-discord-pill" />
          </Row>
          <Row inline icon={Headphones} title="ZD agent" testId="agent-zd" desc="Writes Zendesk ticket summaries and suggested replies."
            aside={zd && !zd.error && <Detail testId="agent-zd-detail">
              {!zd.configured ? "TICKET_AGENT_URL isn't set in BridgeBot's backend .env."
                : zd.enabled === false ? "Turned off for this workspace (Zendesk Settings)."
                : `${zd.url} · ${runsLine(zd)}${healthProblem(zd)}`}</Detail>}>
            <StatePill state={states.zd} testId="agent-zd-pill" />
          </Row>
          <Row inline icon={Radar} title="MARS" testId="agent-gridscan"
            desc={gridscan && !gridscan.error ? `Live Cardano lookups for the bot. Bot access is ${gridscan.bot_access ? "on" : "off"}.` : "Live Cardano lookups for the bot."}
            aside={gridscan && !gridscan.error && <Detail testId="agent-gridscan-detail">
              {gridscan.configured ? `${gridscan.url} · ${runsLine(gridscan)}${healthProblem(gridscan)}` : "MARS_URL isn't set in BridgeBot's backend .env."}</Detail>}>
            <StatePill state={states.gridscan} testId="agent-gridscan-pill" />
          </Row>
        </div>
        <div style={{ display: "flex", gap: "10px", marginTop: "12px", flexWrap: "wrap", ...TAB_SCALE }}>
          {[["Discord Settings", "/admin/discord"], ["Zendesk Settings", "/admin/zendesk-settings?tab=agent"], ["API Integrations", "/admin/api-integrations"]].map(([label, to]) => (
            <button key={to} type="button" onClick={() => navigate(to)} style={T.btnGhost}>{label} <ArrowRight size={11} /></button>
          ))}
        </div>
      </div>

      <div style={{ marginTop: "34px" }} data-testid="dashboard-key-usage">
        <h2 style={{ ...sectionTitle, marginBottom: "14px" }}>{admin ? "API key usage" : "My usage"}</h2>
        <div style={TAB_SCALE}>
          <KeyActivity key={`activity-${id}-${reload}`} instanceId={id} />
        </div>
      </div>
     </div>
    </div>
  );
}

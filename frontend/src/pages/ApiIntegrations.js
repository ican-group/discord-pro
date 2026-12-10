import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { Activity, Bot, Key, ListTree, Loader2, Plug, Radar, ShieldCheck } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import GridScanAgentStatus from "@/components/GridScanAgentStatus";
import IntegrationKeySettings from "@/components/IntegrationKeySettings";
import KeyActivity from "@/components/KeyActivity";
import { TAB_SCALE, PAGE_COLUMN, S, Row, Pill, Toggle, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  noteStyle } from "@/components/SettingsUI";

const SOURCES = { web: "Web chat", discord: "Discord", api: "External API", tester: "Tester" };
const STATUS = { ok: ["OK", colors.brand.success], partial: ["Partly failed", colors.brand.warning],
  no_call: ["From memory", colors.text.secondary], unavailable: ["Failed", colors.brand.error] };
const TABS = [
  { id: "access", label: "Bot access", icon: ShieldCheck },
  { id: "lookups", label: "Recent lookups", icon: ListTree },
  { id: "key", label: "API key", icon: Key },
  { id: "usage", label: "Usage & activity", icon: Activity },
];

function detail(e, fallback) {
  const d = e?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

// The API calls the agent made for the bot's latest lookups (from the lookup log).
function RecentLookups({ instanceId, reloadKey }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api.get("/api-integrations/activity").then(({ data }) => setRows(data.activity || [])).catch(() => setRows([]));
  }, [instanceId, reloadKey]);
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="recent-lookups">
      <p style={T.sectionTitle}>Recent Lookups</p>
      <p style={T.sectionSub}>The bot's latest questions to the GridScan agent and the API endpoints it called (no arguments are stored).</p>
      {!rows ? <p style={T.sectionSub}>Loading…</p> : !rows.length ? <p style={T.sectionSub}>No lookups yet.</p> : (
        <div style={{ maxHeight: "520px", overflowY: "auto" }}>
          {rows.slice(0, 30).map((r, i) => {
            const [label, color] = STATUS[r.status] || [r.status, colors.text.secondary];
            const calls = r.agent_calls || [];
            return (
              <div key={`${r.at}-${i}`} style={{ padding: "8px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary }}>
                    {new Date(r.at).toLocaleString()} · {SOURCES[r.source] || r.source}{r.raw ? " · raw JSON" : ""}
                  </span>
                  <span style={{ fontFamily: fonts.mono, fontSize: "11px", color }}>{label}</span>
                </div>
                <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.primary, margin: "3px 0 0" }}>
                  {calls.length ? calls.map((c) => `${c.tool}${c.ok ? "" : " (failed)"}`).join(", ") : r.reason || "No API call"}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// API Integrations: the bot's live Cardano lookups, only through the GridScan Agent (spec 033).
// Bot access saves as soon as it's switched, so this page has no Save button.
export default function ApiIntegrations() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => (TABS.some(t => t.id === searchParams.get("tab")) ? searchParams.get("tab") : "access"));
  const setTab = (t) => { setTabState(t); setSearchParams(t === "access" ? {} : { tab: t }, { replace: true }); };
  const [state, setState] = useState(null);
  const [agent, setAgent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(() => {
    api.get("/api-integrations/agent/status").then(({ data }) => setAgent(data)).catch(() => setAgent(null));
    return api.get("/api-integrations").then(({ data }) => setState(data))
      .catch((e) => toast.error(detail(e, "Couldn’t load API Integrations")));
  }, []);
  useEffect(() => { if (instanceId) load(); }, [instanceId, load]);

  async function toggleAccess() {
    setBusy(true);
    try {
      const { data } = await api.put("/api-integrations/settings", { bot_access: !state.bot_access });
      toast.success(data.bot_access ? "Live lookups turned on: the bot uses the GridScan agent" : "Live lookups turned off");
      await load();
      setVersion((v) => v + 1);
    } catch (e) { toast.error(detail(e, "Couldn’t change bot access")); }
    finally { setBusy(false); }
  }

  if (!instanceId) return <div style={T.page}><p style={T.sectionSub}>Select a workspace first.</p></div>;

  const h = agent?.health || {};
  const agentFailedLast = agent?.last_failure && (!agent.last_success || agent.last_failure.timestamp > agent.last_success.timestamp);
  const agentPill = !agent ? <Pill tone="off" testId="gridscan-agent-pill">Checking…</Pill>
    : !agent.configured ? <Pill tone="bad" testId="gridscan-agent-pill">Not set up</Pill>
    : !h.ok ? <Pill tone="bad" testId="gridscan-agent-pill">Not reachable</Pill>
    : agentFailedLast ? <Pill tone="warn" testId="gridscan-agent-pill">Recent failure</Pill>
    : <Pill tone="ok" testId="gridscan-agent-pill">Healthy</Pill>;
  const accessPill = !state ? null : state.bot_access ? <Pill tone="ok" testId="bot-access-pill">On</Pill> : <Pill tone="off" testId="bot-access-pill">Off</Pill>;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<Plug size={40} color={colors.brand.lighter} />} title="API Integrations"
        subtitle="Live Cardano lookups for the bot, through the GridScan agent." />

      <SummaryBar testId="api-summary">
        <SummaryItem icon={<Radar size={24} color={colors.brand.lighter} />} label="GridScan agent" value={agentPill} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Bot size={24} color={colors.text.primary} />} label={`Bot access for ${selectedInstance?.name || "this workspace"}`} value={accessPill || "…"} />
        </div>
        <OutlineButton icon={ListTree} onClick={() => setTab("lookups")} testId="view-lookups-btn">View lookups</OutlineButton>
      </SummaryBar>

      <TabBar label="API Integrations" tabs={TABS} value={tab} onChange={setTab} testPrefix="api-tab" />

      {!state ? <p style={{ ...T.sectionSub, marginTop: "30px" }}><Loader2 size={14} className="animate-spin" /> Loading…</p> : <>
        {tab === "access" && (
          <div style={{ marginTop: "30px" }}>
            <div style={{ ...S.card, padding: "6px 28px" }}>
              <Row first icon={ShieldCheck} title="Bot access" testId="bot-access-card"
                desc="When on, Discord, web chat and the External API can ask the GridScan agent for live data.">
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "10px" }}>
                  <Toggle on={state.bot_access} label="Bot access" testId="bot-access-toggle"
                    onChange={() => { if (!busy && (state.bot_access || state.agent_available)) toggleAccess(); }} />
                  <p style={{ ...noteStyle, margin: 0, textAlign: "right" }}>
                    {!state.agent_available ? "The agent isn't set up on this server, so this can't be turned on."
                      : "Saved as soon as you switch it."}
                  </p>
                </div>
              </Row>
              <Row icon={Radar} title="How lookups work" testId="lookups-explainer"
                desc="Addresses, transactions, blocks and network status.">
                <p style={{ ...noteStyle, margin: 0 }}>
                  The bot's live Cardano lookups go only through the GridScan agent, which picks and chains the GridScan
                  API's endpoints. It's set up on the server, so there's no API to import or configure here.
                </p>
                {state.direct_removed > 0 && (
                  <p style={noteStyle} data-testid="direct-removed-note">
                    This workspace had {state.direct_removed} direct API integration{state.direct_removed === 1 ? "" : "s"} (imported
                    endpoints and saved lookups). They're no longer used and can't be edited; the bot uses only the GridScan agent.
                  </p>
                )}
              </Row>
            </div>
            <div style={{ marginTop: "20px", ...TAB_SCALE }}>
              <GridScanAgentStatus instanceId={instanceId} agentId={state.agent?.id} reloadKey={version} />
            </div>
          </div>
        )}

        {tab === "lookups" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-lookups-tab">
            <RecentLookups instanceId={instanceId} reloadKey={version} />
          </div>
        )}

        {tab === "key" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-key-tab">
            <IntegrationKeySettings key={`key-${instanceId}`} instanceId={instanceId} integration="gridscan" showActivity={false} />
          </div>
        )}

        {tab === "usage" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-usage-tab">
            <KeyActivity key={`activity-${instanceId}-${version}`} instanceId={instanceId} scope="gridscan" />
          </div>
        )}
      </>}
     </div>
    </div>
  );
}

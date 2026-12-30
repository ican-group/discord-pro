import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { Activity, Bot, Boxes, Key, ListTree, Loader2, Plug, Radar, ShieldCheck } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import GridScanAgentStatus from "@/components/GridScanAgentStatus";
import IntegrationKeySettings from "@/components/IntegrationKeySettings";
import KeyActivity from "@/components/KeyActivity";
import LookupModelSetting from "@/components/LookupModelSetting";
import MarsApis from "@/components/MarsApis";
import { TAB_SCALE, PAGE_COLUMN, S, Row, Pill, Toggle, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  noteStyle } from "@/components/SettingsUI";

const SOURCES = { web: "Web chat", discord: "Discord", api: "External API", tester: "Tester" };
const STATUS = { ok: ["OK", colors.brand.success], partial: ["Partly failed", colors.brand.warning],
  no_call: ["From memory", colors.text.secondary], no_result: ["Nothing found", colors.text.secondary],
  unavailable: ["Failed", colors.brand.error] };
const KINDS = { blockchain: "Blockchain", knowledge: "Knowledge", api: "Workspace API", combined: "Several APIs", none: "No API data" };
// cardano_kb: the knowledge base's id before MARS renamed it bridgebot_kb (old log rows).
const API_NAMES = { gridscan: "Gridscan API", bridgebot_kb: "Knowledge Base", cardano_kb: "Knowledge Base", midnight: "Midnight" };
const TABS = [
  { id: "access", label: "Bot access", icon: ShieldCheck },
  { id: "apis", label: "APIs", icon: Boxes },
  { id: "lookups", label: "Recent lookups", icon: ListTree },
  { id: "key", label: "API key & model", icon: Key },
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
      <p style={T.sectionSub}>The bot's latest requests to MARS: blockchain lookups, knowledge searches and
        combined questions, with the APIs used, the outcome and the time taken. Questions, answers, arguments and knowledge
        text are not stored.</p>
      {!rows ? <p style={T.sectionSub}>Loading…</p> : !rows.length ? <p style={T.sectionSub}>No lookups yet.</p> : (
        <div style={{ maxHeight: "520px", overflowY: "auto" }}>
          {rows.slice(0, 30).map((r, i) => {
            const [label, color] = STATUS[r.status] || [r.status, colors.text.secondary];
            const calls = r.agent_calls || [];
            const ev = r.evidence;
            const what = r.type === "knowledge_evidence"
              ? (ev ? `Knowledge search: ${ev.count} result${ev.count === 1 ? "" : "s"}${Object.keys(ev.classes || {}).length ? ` (${Object.entries(ev.classes).map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}` : "Knowledge search")
                + (r.status === "unavailable" && r.reason ? ` · ${r.reason}` : "")
              : calls.length ? calls.map((c) => `${c.tool}${c.ok ? "" : " (failed)"}`).join(", ") : r.reason || "No API call";
            return (
              <div key={`${r.at}-${i}`} style={{ padding: "8px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary }}>
                    {new Date(r.at).toLocaleString()} · {SOURCES[r.source] || r.source}{r.kind ? ` · ${KINDS[r.kind] || r.kind}` : ""}
                    {r.raw ? " · raw JSON" : ""}{r.duration_ms != null ? ` · ${r.duration_ms} ms` : ""}
                  </span>
                  <span style={{ fontFamily: fonts.mono, fontSize: "11px", color }}>{label}</span>
                </div>
                <p style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.primary, margin: "3px 0 0" }}>{what}</p>
                {(r.apis || []).length > 0 && (
                  <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0" }}>
                    APIs used: {r.apis.map((a) => API_NAMES[a] || a).join(", ")}
                    {(r.apis_unavailable || []).length ? ` · unavailable: ${r.apis_unavailable.map((a) => API_NAMES[a] || a).join(", ")}` : ""}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Lookups by request type, API and outcome, from BridgeBot's existing lookup log.
function LookupUsage({ instanceId, reloadKey }) {
  const [days, setDays] = useState(7);
  const [u, setU] = useState(null);
  useEffect(() => {
    api.get(`/api-integrations/usage?days=${days}`).then(({ data }) => setU(data)).catch(() => setU({ error: true }));
  }, [instanceId, reloadKey, days]);
  const cell = { fontFamily: fonts.mono, fontSize: "12px", color: colors.text.primary, padding: "5px 10px 5px 0" };
  const head = { ...cell, color: colors.text.secondary, fontSize: "11px" };
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="lookup-usage">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
        <p style={T.sectionTitle}>Lookups by type</p>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={T.input} data-testid="lookup-usage-days">
          <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
        </select>
      </div>
      <p style={T.sectionSub}>Requests to MARS by type and outcome, and calls by API.</p>
      {!u ? <p style={T.sectionSub}>Loading…</p> : u.error ? <p style={T.sectionSub}>Couldn’t load usage.</p> : !u.total ? <p style={T.sectionSub}>No lookups in this period.</p> : (
        <>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Type", "Total", "OK", "Partly failed", "Failed", "Other"].map((x) => <th key={x} style={{ ...head, textAlign: "left" }}>{x}</th>)}</tr></thead>
            <tbody>
              {Object.entries(u.by_kind).map(([k, v]) => (
                <tr key={k}>
                  <td style={cell}>{KINDS[k] || (k === "legacy" ? "Earlier lookups" : k)}</td><td style={cell}>{v.total}</td>
                  <td style={cell}>{v.ok || 0}</td><td style={cell}>{v.partial || 0}</td><td style={cell}>{v.unavailable || 0}</td>
                  <td style={cell}>{v.total - (v.ok || 0) - (v.partial || 0) - (v.unavailable || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ ...T.hint, marginTop: "10px" }}>
            {Object.entries(u.by_api).map(([a, v]) => `${API_NAMES[a] || a}: ${v.calls} call${v.calls === 1 ? "" : "s"}, ${v.failed} failed`).join(" · ") || "No API calls"}
            {u.avg_duration_ms != null ? ` · average ${u.avg_duration_ms} ms per request` : ""}
          </p>
        </>
      )}
    </div>
  );
}

// Who authenticates to whom. No secret values: only whether each credential is set and accepted.
function AuthenticationOverview({ agent }) {
  const c = agent?.caller || {};
  const up = agent?.last_check?.upstream || {};
  const row = (title, text) => (
    <div style={{ padding: "8px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
      <p style={{ fontFamily: fonts.body, fontSize: "13px", color: colors.text.primary, margin: 0 }}>{title}</p>
      <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0", lineHeight: 1.5 }}>{text}</p>
    </div>
  );
  const upText = (id, name) => up[id] ? `${name}: ${up[id].auth_ok ? "credentials accepted" : "credentials refused or failed"} at the last connection test.`
    : `${name}: run Test the connection (Bot access tab) to check.`;
  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="auth-overview">
      <p style={T.sectionTitle}>Authentication</p>
      <p style={T.sectionSub}>Four separate credentials are involved. Secret values are never shown here.</p>
      {row("BridgeBot → MARS", !agent?.token_configured ? "No access key set (MARS_TOKEN in BridgeBot's backend .env)."
        : c.authenticated ? `Access key set (MARS_TOKEN). MARS accepts it as ${c.caller_id || "BridgeBot"}${c.knowledge_tier ? `, with ${c.knowledge_tier} knowledge only (${(c.knowledge_classes || []).join(", ")})` : ""}, for this workspace.`
        : `Access key set (MARS_TOKEN), but MARS didn't accept it${c.error ? `: ${c.error}` : ""}.`)}
      {row("MARS → Gridscan API", `Managed on the server (MARS's key, not stored in BridgeBot). ${upText("gridscan", "Gridscan API")}`)}
      {row("MARS → Knowledge Base API", `Managed on the server (MARS's service keys, not stored in BridgeBot); MARS limits what BridgeBot's requests can see. ${upText(up.bridgebot_kb ? "bridgebot_kb" : "cardano_kb", "Knowledge Base")}`)}
      {row("Anthropic key for MARS's answers", "MARS has no key of its own. Each lookup sends the API Integrations key (set below), else this workspace's key (Bot Settings), else the server key, and it is used for that request only.")}
    </div>
  );
}

// API Integrations: the bot's Cardano blockchain and knowledge requests, through MARS.
// Bot access saves as soon as it's switched, so this page has no Save button.
export default function ApiIntegrations() {
  const { user, selectedInstance } = useAuth();
  // Spec 053: everyone sees Usage & activity; a regular user sees only the calls they started. The lookup
  // log (Recent Lookups, lookup counts) is the bot's work for members, so it stays with administrators.
  const admin = user?.role === "superadmin";
  const tabs = admin ? TABS : TABS.filter((t) => t.id !== "lookups");
  const instanceId = selectedInstance?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState(() => (tabs.some(t => t.id === searchParams.get("tab")) ? searchParams.get("tab") : "access"));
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
      toast.success(data.bot_access ? "Live lookups turned on: the bot uses MARS" : "Live lookups turned off");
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
        subtitle="Live data and knowledge for the bot, through MARS: the ready-made APIs and this workspace's own." />

      <SummaryBar testId="api-summary">
        <SummaryItem icon={<Radar size={24} color={colors.brand.lighter} />} label="MARS" value={agentPill} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Bot size={24} color={colors.text.primary} />} label={`Bot access for ${selectedInstance?.name || "this workspace"}`} value={accessPill || "…"} />
        </div>
        <OutlineButton icon={ListTree} onClick={() => setTab("lookups")} testId="view-lookups-btn">View lookups</OutlineButton>
      </SummaryBar>

      <TabBar label="API Integrations" tabs={tabs} value={tab} onChange={setTab} testPrefix="api-tab" />

      {!state ? <p style={{ ...T.sectionSub, marginTop: "30px" }}><Loader2 size={14} className="animate-spin" /> Loading…</p> : <>
        {tab === "access" && (
          <div style={{ marginTop: "30px" }}>
            <div style={{ ...S.card, padding: "6px 28px" }}>
              <Row first icon={ShieldCheck} title="Bot access" testId="bot-access-card"
                desc={agent?.retrieval_backend === "v2"
                  ? "MARS is the bot's central Cardano blockchain and knowledge service. Discord, web chat and the External API always get their knowledge-base evidence through it; when this is on, they can also ask it for live blockchain data and combined questions."
                  : "When on, Discord, web chat and the External API can ask MARS for live data."}>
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
                desc="Live data, documentation and FAQs, or several in one answer.">
                <p style={{ ...noteStyle, margin: 0 }}>
                  For each question, MARS chooses which of this workspace's APIs it needs (see the APIs tab: the ready-made
                  ones, such as the Gridscan API and the Knowledge Base, and any this workspace added), then chains their
                  calls and answers from what they return. It only gives the bot knowledge this workspace's public answers
                  may use: saved ticket solutions, Tech Notes and internal documents stay with authorised staff tools.
                </p>
                {agent && agent.retrieval_backend !== "v2" && (
                  <p style={noteStyle} data-testid="retrieval-backend-note">
                    Knowledge for bot answers currently comes from BridgeBot's own search (public knowledge only), not the agent.
                  </p>
                )}
                {state.direct_removed > 0 && (
                  <p style={noteStyle} data-testid="direct-removed-note">
                    This workspace had {state.direct_removed} direct API integration{state.direct_removed === 1 ? "" : "s"} (imported
                    endpoints and saved lookups). They're no longer used and can't be edited; the bot uses only MARS.
                  </p>
                )}
              </Row>
            </div>
            <div style={{ marginTop: "20px", ...TAB_SCALE }}>
              <GridScanAgentStatus instanceId={instanceId} agentId={state.agent?.id} reloadKey={version} />
            </div>
          </div>
        )}

        {tab === "apis" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-apis-tab">
            <MarsApis key={`apis-${instanceId}`} instanceId={instanceId} />
          </div>
        )}

        {tab === "lookups" && admin && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-lookups-tab">
            <RecentLookups instanceId={instanceId} reloadKey={version} />
          </div>
        )}

        {tab === "key" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-key-tab">
            <AuthenticationOverview agent={agent} />
            <IntegrationKeySettings key={`key-${instanceId}`} instanceId={instanceId} integration="gridscan" showActivity={false} />
            <LookupModelSetting key={`model-${instanceId}`} instanceId={instanceId} />
          </div>
        )}

        {tab === "usage" && (
          <div style={{ marginTop: "30px", ...TAB_SCALE }} data-testid="api-usage-tab">
            {admin && <LookupUsage instanceId={instanceId} reloadKey={version} />}
            <KeyActivity key={`activity-${instanceId}-${version}`} instanceId={instanceId} scope="gridscan" />
          </div>
        )}
      </>}
     </div>
    </div>
  );
}

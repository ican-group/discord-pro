import { useCallback, useEffect, useState } from "react";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import GridScanAgentStatus from "@/components/GridScanAgentStatus";
import IntegrationKeySettings from "@/components/IntegrationKeySettings";

const SOURCES = { web: "Web chat", discord: "Discord", api: "External API", tester: "Tester" };
const STATUS = { ok: ["OK", colors.brand.success], partial: ["Partly failed", colors.brand.warning],
  no_call: ["From memory", colors.text.secondary], unavailable: ["Failed", colors.brand.error] };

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
        <div style={{ maxHeight: "360px", overflowY: "auto" }}>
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
export default function ApiIntegrations() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id;
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(() => api.get("/api-integrations").then(({ data }) => setState(data))
    .catch((e) => toast.error(detail(e, "Couldn’t load API Integrations"))), []);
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

  return (
    <div style={T.page}>
      <p style={T.overline}>Live data</p>
      <h1 style={T.h1}>API Integrations</h1>
      <p style={{ ...T.sectionSub, maxWidth: "760px" }}>
        The bot's live Cardano lookups (addresses, transactions, blocks, network status) go only through the GridScan
        agent, which picks and chains the GridScan API's endpoints. It's set up on the server, so there's no API to
        import or configure here.
      </p>

      {!state ? <p style={T.sectionSub}><Loader2 size={14} className="animate-spin" /> Loading…</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "24px", alignItems: "start" }}>
          <div>
            <div style={{ ...T.card, display: "flex", justifyContent: "space-between", alignItems: "center", gap: "16px", marginBottom: "20px" }}
              data-testid="bot-access-card">
              <div>
                <p style={{ ...T.sectionTitle, margin: 0 }}>Bot access for {selectedInstance?.name || "this workspace"}</p>
                <p style={{ ...T.hint, margin: "4px 0 0" }}>
                  When on, Discord, web chat and the External API can ask the GridScan agent for live data.
                  {!state.agent_available && " The agent isn't set up on this server, so this can't be turned on."}
                </p>
              </div>
              <button onClick={toggleAccess} disabled={busy || (!state.bot_access && !state.agent_available)} data-testid="bot-access-toggle"
                aria-pressed={state.bot_access} style={state.bot_access ? T.btnPrimary : T.btnSecondary}>
                {state.bot_access ? "On" : "Off"}
              </button>
            </div>
            {state.direct_removed > 0 && (
              <p style={{ ...T.hint, marginBottom: "20px" }} data-testid="direct-removed-note">
                This workspace had {state.direct_removed} direct API integration{state.direct_removed === 1 ? "" : "s"} (imported
                endpoints and saved lookups). They're no longer used and can't be edited; the bot uses only the GridScan agent.
              </p>
            )}
            <GridScanAgentStatus instanceId={instanceId} agentId={state.agent?.id} reloadKey={version} />
            <RecentLookups instanceId={instanceId} reloadKey={version} />
          </div>
          <div>
            <IntegrationKeySettings key={`key-${instanceId}`} instanceId={instanceId} integration="gridscan" />
          </div>
        </div>
      )}
    </div>
  );
}

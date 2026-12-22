import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { RefreshCw } from "lucide-react";
import { colors, fonts, T } from "@/theme";

export const MODEL_NAMES = {
  "claude-haiku-5-5": "Haiku 5.5", "claude-sonnet-5-5": "Sonnet 5.5", "claude-opus-5-5": "Opus 5.5",
  "claude-fable-5-2": "Fable 5.2",
};

export function money(value) {
  if (value === null || value === undefined) return "—";
  if (value > 0 && value < 0.01) return "<$0.01";
  return `$${value.toFixed(2)}`;
}

export const num = (n) => (n || 0).toLocaleString();

export function keyText(k) {
  if (!k) return "—";
  const label = k.label || (k.source === "server" ? "Server key" : "Workspace key");
  return k.last4 ? `${label} …${k.last4}` : label;
}

const SOURCE_LABELS = { server: "Server key", workspace: "Workspace key", discord: "Discord key", zendesk: "Zendesk key", gridscan: "API Integrations key", agent_own: "Drafts agent's own key (before Draft Mode)", gridscan_own: "GridScan agent's own key" };

export function rowKey(r) {
  if (!r.key_source) return "Not recorded";
  const label = r.key_label || SOURCE_LABELS[r.key_source] || "Key";
  return r.key_last4 ? `${label} …${r.key_last4}` : label;
}

const PERIODS = [["today", "Today"], ["days_7", "Last 7 days"], ["days_30", "Last 30 days"]];

function Totals({ totals }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "10px", marginBottom: "16px" }}>
      {PERIODS.map(([key, label]) => {
        const t = totals?.[key] || {};
        return (
          <div key={key} style={{ backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px", padding: "12px 14px" }}>
            <p style={{ ...T.monoLabel, margin: 0 }}>{label}</p>
            <p style={{ fontFamily: fonts.heading, fontSize: "20px", fontWeight: 600, color: colors.text.primary, margin: "6px 0 2px" }}>{money(t.cost)}</p>
            <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: 0 }}>
              {num(t.requests)} requests · {num(t.input_tokens)} in / {num(t.output_tokens)} out tokens
              {t.unpriced ? ` · ${t.unpriced} without a price` : ""}
            </p>
          </div>
        );
      })}
    </div>
  );
}

const BOT = "bot";  // the user filter's value for calls the bot made by itself (no user)

// Requests, tokens and estimated cost per group, for today, 7 and 30 days. Clicking a row filters the calls
// below to it; clicking it again clears the filter. Spec 054: per model; spec 055: per user (administrators).
function Breakdown({ title, rows, field, name, selected, onSelect, testId }) {
  if (!rows?.length) return null;
  const cell = (t) => (
    <>
      <span style={{ display: "block", fontFamily: fonts.mono, fontSize: "12px", color: colors.text.primary }}>{money(t?.cost)}</span>
      <span style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary }}>
        {num(t?.requests)} req · {num(t?.input_tokens)} / {num(t?.output_tokens)} tok{t?.unpriced ? ` · ${t.unpriced} unpriced` : ""}
      </span>
    </>
  );
  return (
    <div style={{ overflowX: "auto", marginBottom: "16px" }} data-testid={testId}>
      <p style={{ ...T.monoLabel, margin: "0 0 8px" }}>{title}</p>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={T.th}>{field === "model" ? "Model" : "User"}</th>
            {PERIODS.map(([key, label]) => <th key={key} style={{ ...T.th, textAlign: "right" }}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const value = field === "model" ? m.model : (m.user_id || BOT);
            const active = Boolean(value) && selected === value;
            return (
              <tr key={value || "none"} onClick={() => value && onSelect(active ? "" : value)}
                title={value ? (active ? "Show every call" : "Show only these calls") : undefined}
                style={{ cursor: value ? "pointer" : "default", backgroundColor: active ? colors.bg.panel : "transparent" }}
                data-testid={`${field}-row-${value || "none"}`}>
                <td style={{ ...T.td, whiteSpace: "nowrap", fontWeight: 600 }}>{name(m)}</td>
                {PERIODS.map(([key]) => <td key={key} style={{ ...T.td, textAlign: "right" }}>{cell(m[key])}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// No user: the bot's own work, or any call from before 22 December 2026 (when users started being recorded).
const userName = (r) => (r.user_id ? (r.user || "Unknown user") : "Bot / not recorded");

export function ActivityTable({ rows, showWorkspace = false, showKey = true, showUser = false }) {
  if (!rows?.length) return <p style={T.sectionSub}>No Claude calls in the last 30 days.</p>;
  return (
    <div style={{ overflowX: "auto", maxHeight: "520px", overflowY: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }} data-testid="key-activity-table">
        <thead>
          <tr>
            <th style={T.th}>Date and time</th>
            {showWorkspace && <th style={T.th}>Workspace</th>}
            {showUser && <th style={T.th}>Started by</th>}
            <th style={T.th}>Work done</th>
            <th style={T.th}>Model</th>
            <th style={{ ...T.th, textAlign: "right" }}>Tokens in / out</th>
            <th style={{ ...T.th, textAlign: "right" }}>Est. cost</th>
            {showKey && <th style={T.th}>Key</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.timestamp}-${i}`}>
              <td style={{ ...T.td, whiteSpace: "nowrap", fontFamily: fonts.mono, fontSize: "11px" }}>{new Date(r.timestamp).toLocaleString()}</td>
              {showWorkspace && <td style={T.td}>{r.workspace || r.instance_id}</td>}
              {showUser && <td style={{ ...T.td, whiteSpace: "nowrap", color: r.user_id ? colors.text.primary : colors.text.muted }}>{userName(r)}</td>}
              <td style={T.td}>
                {r.work}
                {!r.success && <span style={{ color: colors.brand.error, marginLeft: 6 }}>failed{r.error_type ? ` (${r.error_type})` : ""}</span>}
                {r.success && r.used_fallback && <span style={{ color: colors.brand.warning, marginLeft: 6 }}>fallback model</span>}
              </td>
              <td style={{ ...T.td, whiteSpace: "nowrap" }}>{MODEL_NAMES[r.model] || r.model || "—"}</td>
              <td style={{ ...T.td, textAlign: "right", whiteSpace: "nowrap", fontFamily: fonts.mono, fontSize: "11px" }}>{num(r.input_tokens)} / {num(r.output_tokens)}</td>
              <td style={{ ...T.td, textAlign: "right", fontFamily: fonts.mono, fontSize: "11px" }}>{money(r.cost)}</td>
              {showKey && <td style={{ ...T.td, whiteSpace: "nowrap", color: r.key_source ? colors.text.primary : colors.text.muted }}>{rowKey(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// This workspace's Claude calls in the last 30 days, and which Anthropic key paid for each.
// scope="discord": Discord work only (replies and drafts), with the keys Discord uses.
// mine: the signed-in user's own calls in every workspace they can access (My profile, spec 053); no key details.
export default function KeyActivity({ instanceId, scope = "", style, mine = false }) {
  const { user } = useAuth();
  // Spec 053: administrators see every call; a regular user sees only the calls they started (the server
  // filters them), without key details. mine: the user's own calls in every workspace (My profile).
  const own = mine || user?.role !== "superadmin";
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [task, setTask] = useState("");
  const [model, setModel] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams();
    if (task) params.set("task", task);
    if (model) params.set("model", model);
    if (scope) params.set("scope", scope);
    if (userFilter && !own) params.set("user", userFilter);
    setError("");
    api.get(`${mine ? "/me/usage" : "/admin/key-activity"}?${params}`).then(({ data }) => setData(data))
      .catch(() => setError(mine ? "Couldn’t load your usage." : "Couldn’t load the API key activity."));
  }, [instanceId, task, model, reload, scope, mine, userFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  const discord = scope === "discord";
  const zendesk = scope === "zendesk";
  const gridscan = scope === "gridscan";

  return (
    <div style={{ ...T.card, ...style }} data-testid={mine ? "my-activity" : scope ? `${scope}-key-activity` : "key-activity"}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
        <div>
          <p style={T.sectionTitle}>{own ? (discord ? "My Discord usage & activity" : zendesk ? "My Zendesk usage & activity"
            : gridscan ? "My API Integrations usage & activity" : "My usage & activity") : discord ? "Discord API Key Activity" : zendesk ? "Zendesk API Key Activity" : gridscan ? "API Integrations Key Activity" : "API Key Activity"}</p>
          <p style={T.sectionSub}>
            {own ? `The Claude calls you started${mine ? "" : discord ? " for Discord in this workspace" : zendesk ? " for Zendesk in this workspace" : gridscan ? " for lookups in this workspace" : " in this workspace"} in the last 30 days${scope ? "" : ", such as Zendesk summaries and suggested replies and Discord drafts (Answer this)"}.`
              : discord ? "Every Discord reply and draft (Answer this) in the last 30 days, and the key that paid for it."
              : zendesk ? "Every ZD agent analysis and Zendesk spam check in the last 30 days, and the key that paid for it."
              : gridscan ? "Every GridScan agent lookup the bot made in the last 30 days, the API calls it made, and the key that paid for it."
              : "Every Claude call this workspace made in the last 30 days, and the key that paid for it."}
            {!own && gridscan && data?.gridscan_keys && <> Lookups now use <strong style={{ color: colors.text.primary }}>{keyText(data.gridscan_keys.key)}</strong>.</>}
            {!own && zendesk && data?.zendesk_keys && <> Zendesk now uses <strong style={{ color: colors.text.primary }}>{keyText(data.zendesk_keys.key)}</strong>.</>}
            {!own && !scope && data?.key && <> Calls now use <strong style={{ color: colors.text.primary }}>{keyText(data.key)}</strong>
              {data.key.source === "server" ? " (the server-wide key, because this workspace has no key of its own)." : " (this workspace's own key)."}</>}
            {!own && discord && data?.discord_keys && <> Replies now use <strong style={{ color: colors.text.primary }}>{keyText(data.discord_keys.replies)}</strong>;
              drafts use <strong style={{ color: colors.text.primary }}>{keyText(data.discord_keys.drafts)}</strong>.</>}
          </p>
        </div>
        <button onClick={() => setReload((n) => n + 1)} style={T.btnGhost} data-testid="key-activity-refresh">
          <RefreshCw size={11} /> Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && <>
        <Totals totals={data.totals} />
        <Breakdown title="Cost by model" rows={data.by_model} field="model" testId="model-breakdown"
          name={(m) => (m.model ? (MODEL_NAMES[m.model] || m.model) : "Not recorded")} selected={model} onSelect={setModel} />
        {!own && <Breakdown title="Cost by user" rows={data.by_user} field="user_id" testId="user-breakdown"
          name={userName} selected={userFilter} onSelect={setUserFilter} />}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
          <select value={task} onChange={(e) => setTask(e.target.value)} style={{ ...T.input, width: "auto" }} aria-label="Agent or feature">
            <option value="">All agents and features</option>
            {data.tasks.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <select value={model} onChange={(e) => setModel(e.target.value)} style={{ ...T.input, width: "auto" }} aria-label="Model">
            <option value="">All models</option>
            {data.models.map((m) => <option key={m} value={m}>{MODEL_NAMES[m] || m}</option>)}
          </select>
          {!own && data.by_user && (
            <select value={userFilter} onChange={(e) => setUserFilter(e.target.value)} style={{ ...T.input, width: "auto" }} aria-label="User">
              <option value="">All users and the bot</option>
              {data.by_user.map((u) => <option key={u.user_id || BOT} value={u.user_id || BOT}>{userName(u)}</option>)}
            </select>
          )}
        </div>
        <ActivityTable rows={data.rows} showWorkspace={mine} showKey={!own} showUser={!own} />
        <p style={T.hint}>
          Costs are estimates from token counts and each model's price; the Anthropic Console has the actual bill.
          {own ? " Replies the bot writes by itself (in Discord, web chat and the API) aren't yours and aren't listed; calls from before 22 December 2026 weren't linked to a user."
            : <> Calls made before key tracking was added show the key as "Not recorded".{" "}
          {discord ? "Drafts use the same key as the bot's live replies. Older drafts made by the retired Drafts agent show as \"Drafts agent's own key (before Draft Mode)\"."
            : gridscan ? "Answers the agent gives from its memory of the conversation make no model call and aren't listed."
            : zendesk ? "A ZD agent result is reused for a few minutes when the same ticket is opened again; reused results aren't charged and don't appear here."
            : data.own_key_agents_note}</>}
        </p>
      </>}
    </div>
  );
}

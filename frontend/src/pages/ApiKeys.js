import { useCallback, useEffect, useState } from "react";
import api from "@/utils/api";
import { Activity, Coins, Key, KeyRound, RefreshCw, Server } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { ActivityTable, keyText, money, num } from "@/components/KeyActivity";
import { TAB_SCALE, PAGE_COLUMN, S, Pill, PageHeader, SummaryItem, SummaryDivider, SummaryBar, OutlineButton, noteStyle } from "@/components/SettingsUI";

// Super admins: every Anthropic key on this server, the workspaces using it and its last 30 days.
export default function ApiKeys() {
  const [keys, setKeys] = useState(null);
  const [labelEnv, setLabelEnv] = useState("ANTHROPIC_API_KEY_LABEL");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [rows, setRows] = useState(null);

  const load = useCallback(() => {
    setError("");
    api.get("/admin/keys").then(({ data }) => {
      setKeys(data.keys || []);
      if (data.server_label_env) setLabelEnv(data.server_label_env);
    }).catch(() => setError("Couldn’t load the API keys."));
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selected?.key_id) return;
    setRows(null);
    api.get(`/admin/keys/${selected.key_id}/activity`).then(({ data }) => setRows(data.rows || []))
      .catch(() => setError("Couldn’t load that key's activity."));
  }, [selected]);

  const all = keys || [];
  const cost = all.reduce((sum, k) => sum + (k.usage?.cost || 0), 0);
  const requests = all.reduce((sum, k) => sum + (k.usage?.requests || 0), 0);

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<KeyRound size={40} color={colors.brand.lighter} />} title="API Keys"
        subtitle="Every Anthropic key BridgeBot uses, the workspaces using it, and its last 30 days." />

      <SummaryBar testId="api-keys-summary">
        <SummaryItem icon={<Key size={24} color={colors.brand.lighter} />} label="Keys" value={keys ? num(all.length) : "…"} />
        <SummaryDivider />
        <SummaryItem icon={<Coins size={24} color={colors.text.primary} />} label="Spend, last 30 days" value={keys ? money(cost) : "…"} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Activity size={24} color={colors.text.primary} />} label="Requests, last 30 days" value={keys ? num(requests) : "…"} />
        </div>
        <OutlineButton icon={RefreshCw} onClick={() => { load(); setSelected(null); }} testId="api-keys-refresh">Refresh</OutlineButton>
      </SummaryBar>

      {error && <p role="alert" style={{ ...noteStyle, color: colors.brand.error }}>{error}</p>}

      <div style={{ ...S.card, marginTop: "30px", padding: "6px 28px" }} data-testid="api-keys-list">
        {!keys ? <p style={{ ...noteStyle, margin: "20px 0" }}>Loading…</p>
          : !all.length ? <p style={{ ...noteStyle, margin: "20px 0" }}>No keys configured.</p>
          : all.map((k, i) => {
            const active = selected?.key_id === k.key_id;
            const server = k.source === "server";
            const KeyIcon = server ? Server : Key;
            return (
              <button key={k.key_id} type="button" onClick={() => setSelected(active ? null : k)} aria-pressed={active}
                data-testid={`api-key-${k.key_id}`}
                style={{ width: "calc(100% + 28px)", boxSizing: "border-box", margin: "0 -14px", padding: "22px 14px",
                  display: "flex", alignItems: "center", gap: "18px", textAlign: "left", cursor: "pointer",
                  background: active ? `${colors.brand.light}14` : "none", border: "none", borderRadius: "10px",
                  borderTop: i === 0 || active ? "none" : `1px solid ${colors.border.subtle}` }}>
                <KeyIcon size={26} color={colors.text.primary} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ ...S.rowTitle, display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    {keyText(k)} <Pill tone={server ? "ok" : "off"}>{server ? "Server-wide" : "Workspace"}</Pill>
                  </span>
                  <span style={{ ...S.rowDesc, display: "block" }}>
                    Used by {k.workspaces.length ? k.workspaces.map((w) => w.name).join(", ") : "no workspace"}
                    {server && k.workspaces.length ? " (workspaces without their own key)" : ""}
                    {k.last_used ? ` · last used ${new Date(k.last_used).toLocaleString()}` : ""}
                  </span>
                </span>
                <span style={{ textAlign: "right", flexShrink: 0 }}>
                  <span style={{ display: "block", fontFamily: fonts.heading, fontSize: "22px", fontWeight: 600, color: colors.text.primary }}>{money(k.usage?.cost)}</span>
                  <span style={{ display: "block", fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, marginTop: "2px" }}>
                    {num(k.usage?.requests)} requests · <span style={{ color: colors.brand.light }}>{active ? "Hide activity" : "View activity"}</span>
                  </span>
                </span>
              </button>
            );
          })}
      </div>
      <p style={noteStyle}>
        The server-wide key is <code>ANTHROPIC_API_KEY</code>, labelled with <code>{labelEnv}</code> in the backend's .env; workspace keys
        come from Bot Settings. Keys are shown by label and last 4 characters only. Usage covers the last 30 days of calls made since key
        tracking was added, and costs are estimates. The Discord Drafts and GridScan agents' own keys aren't included.
      </p>

      {selected && (
        <div style={{ ...T.card, marginTop: "24px", ...TAB_SCALE }} data-testid="api-key-activity">
          <p style={T.sectionTitle}>Activity for {keyText(selected)}</p>
          <p style={T.sectionSub}>The latest calls made with this key in the last 30 days, across workspaces.</p>
          {rows ? <ActivityTable rows={rows} showWorkspace /> : <p style={T.sectionSub}>Loading…</p>}
        </div>
      )}
     </div>
    </div>
  );
}

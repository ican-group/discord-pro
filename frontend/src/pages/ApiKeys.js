import { useEffect, useState } from "react";
import api from "@/utils/api";
import { Key } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { ActivityTable, keyText, money, num } from "@/components/KeyActivity";

// Super admins: every Anthropic key on this server, the workspaces using it and its last 30 days.
export default function ApiKeys() {
  const [keys, setKeys] = useState(null);
  const [labelEnv, setLabelEnv] = useState("ANTHROPIC_API_KEY_LABEL");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [rows, setRows] = useState(null);

  useEffect(() => {
    api.get("/admin/keys").then(({ data }) => {
      setKeys(data.keys || []);
      setLabelEnv(data.server_label_env || labelEnv);
    }).catch(() => setError("Couldn’t load the API keys."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selected?.key_id) return;
    setRows(null);
    api.get(`/admin/keys/${selected.key_id}/activity`).then(({ data }) => setRows(data.rows || []))
      .catch(() => setError("Couldn’t load that key's activity."));
  }, [selected]);

  return (
    <div style={T.page}>
      <p style={T.overline}>Super admin</p>
      <h1 style={T.h1}>API Keys</h1>
      <p style={{ ...T.sectionSub, maxWidth: 760 }}>
        Every Anthropic key BridgeBot uses: the server-wide key (<code>ANTHROPIC_API_KEY</code>, labelled with{" "}
        <code>{labelEnv}</code> in the backend's .env) and each workspace's own key from Bot Settings. Keys are shown by
        label and last 4 characters only. Usage covers the last 30 days of calls made since key tracking was added; costs
        are estimates. The Discord Drafts and GridScan agents use their own keys and aren't included.
      </p>
      {error && <p role="alert">{error}</p>}
      {keys && !keys.length && <p style={T.sectionSub}>No keys configured.</p>}
      <div style={{ display: "grid", gap: "12px", marginTop: "16px" }}>
        {(keys || []).map((k) => {
          const active = selected?.key_id === k.key_id;
          return (
            <button key={k.key_id} type="button" onClick={() => setSelected(active ? null : k)} aria-pressed={active}
              data-testid={`api-key-${k.key_id}`}
              style={{ ...T.card, textAlign: "left", cursor: "pointer", border: `1px solid ${active ? colors.brand.light : colors.border.default}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", flexWrap: "wrap" }}>
                <div>
                  <p style={{ ...T.sectionTitle, display: "flex", alignItems: "center", gap: "8px" }}>
                    <Key size={13} /> {keyText(k)}
                  </p>
                  <p style={{ ...T.sectionSub, margin: 0 }}>
                    {k.source === "server" ? "Server-wide key" : "Workspace key"} · used by{" "}
                    {k.workspaces.length ? k.workspaces.map((w) => w.name).join(", ") : "no workspace"}
                    {k.source === "server" && k.workspaces.length ? " (workspaces without their own key)" : ""}
                  </p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <p style={{ fontFamily: fonts.heading, fontSize: "18px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>{money(k.usage?.cost)}</p>
                  <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: "2px 0 0" }}>
                    {num(k.usage?.requests)} requests in 30 days
                    {k.last_used ? ` · last used ${new Date(k.last_used).toLocaleString()}` : ""}
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {selected && (
        <div style={{ ...T.card, marginTop: "20px" }}>
          <p style={T.sectionTitle}>Activity for {keyText(selected)}</p>
          <p style={T.sectionSub}>The latest calls made with this key in the last 30 days, across workspaces.</p>
          {rows ? <ActivityTable rows={rows} showWorkspace /> : <p style={T.sectionSub}>Loading…</p>}
        </div>
      )}
    </div>
  );
}

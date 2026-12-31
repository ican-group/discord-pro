import { useCallback, useEffect, useState } from "react";
import api from "@/utils/api";
import { Copy, Database, Plus, RotateCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { ACCENT, S, Pill, OutlineButton, noteStyle } from "@/components/SettingsUI";

// Knowledge base API keys (spec 063): keys for bridgebot-kb-api, each bound to one workspace. Other agents use them
// to read that workspace's knowledge base. The key is shown once, when it is created or replaced.

const primary = { ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "12px 20px", fontSize: "15px", fontWeight: 600, borderRadius: "10px" };
const SCOPE_TEXT = { "kb.read": "Web pages & FAQs", "kb.internal": "Notes & documents", "kb.restricted": "Customer tickets", "kb.export": "Export", "ticket.analyze": "Zendesk agent" };

function detail(e, fallback) {
  const d = e?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

// Shows a newly issued key once, with a copy button.
export function KbKeyReveal({ keyData, onDone }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(keyData.key); setCopied(true); }
    catch { toast.error("Couldn’t copy. Select the key and copy it by hand."); }
  }
  return (
    <div data-testid="kb-key-reveal" style={{ padding: "18px 20px", borderRadius: "10px", margin: "16px 0",
      border: `1px solid ${colors.brand.success}55`, backgroundColor: `${colors.brand.success}10` }}>
      <p style={{ ...S.rowTitle, fontSize: "17px", margin: "0 0 6px" }}>Knowledge base API key for {keyData.name}</p>
      <p style={{ ...noteStyle, margin: "0 0 12px" }}>
        Copy it now: it won’t be shown again. Give it to the agent as the <code>X-API-Key</code> header for bridgebot-kb-api.
        It only reads this workspace’s knowledge base.
      </p>
      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <code data-testid="kb-key-value" style={{ flex: 1, minWidth: "260px", padding: "12px 14px", borderRadius: "8px", fontFamily: fonts.mono,
          fontSize: "14px", color: colors.text.primary, backgroundColor: colors.bg.panel, overflowWrap: "anywhere", userSelect: "all" }}>
          {keyData.key}
        </code>
        <OutlineButton icon={Copy} onClick={copy} testId="kb-key-copy">{copied ? "Copied" : "Copy"}</OutlineButton>
        {onDone && <button type="button" onClick={onDone} data-testid="kb-key-done" style={primary}>Done</button>}
      </div>
    </div>
  );
}

// Super admins: the knowledge base API keys of one workspace at a time.
export function KbApiKeysSection() {
  const [instances, setInstances] = useState(null);
  const [instanceId, setInstanceId] = useState("");
  const [keys, setKeys] = useState(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get("/admin/instances").then(({ data }) => {
      setInstances(data);
      if (data.length) setInstanceId((cur) => cur || data[0].id);
    }).catch(() => setError("Couldn’t load the workspaces."));
  }, []);

  const load = useCallback(() => {
    if (!instanceId) return;
    setKeys(null); setError("");
    api.get(`/admin/instances/${instanceId}/kb-keys`).then(({ data }) => setKeys(data))
      .catch((e) => setError(detail(e, "Couldn’t load the knowledge base API keys.")));
  }, [instanceId]);
  useEffect(() => { setRevealed(null); load(); }, [load]);

  async function run(fn, failText) {
    setBusy(true);
    try { const { data } = await fn(); if (data?.key) setRevealed(data); load(); }
    catch (e) { toast.error(detail(e, failText)); }
    finally { setBusy(false); }
  }
  const create = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    run(() => api.post(`/admin/instances/${instanceId}/kb-keys`, { name: name.trim() }), "Couldn’t create the key.").then(() => setName(""));
  };
  const rotate = (k) => {
    if (!window.confirm(`Replace “${k.name}”? The current key stops working straight away.`)) return;
    run(() => api.post(`/admin/kb-keys/${k.key_id}/rotate`), "Couldn’t replace the key.");
  };
  const revoke = (k) => {
    if (!window.confirm(`Revoke “${k.name}”? Agents using it lose access straight away.`)) return;
    run(() => api.delete(`/admin/kb-keys/${k.key_id}`), "Couldn’t revoke the key.");
  };

  const list = keys || [];
  return (
    <div style={{ ...S.card, marginTop: "30px", padding: "24px 28px" }} data-testid="kb-api-keys">
      <div style={{ display: "flex", alignItems: "center", gap: "14px", marginBottom: "6px" }}>
        <Database size={26} color={colors.text.primary} />
        <p style={{ ...S.rowTitle, margin: 0 }}>Knowledge base API keys</p>
      </div>
      <p style={{ ...S.rowDesc, margin: "0 0 18px" }}>
        Keys other agents use to read one workspace’s knowledge base through bridgebot-kb-api. Each workspace gets one when it’s
        created; add one per agent so each can be revoked on its own. Changes apply straight away.
      </p>

      {error && <p role="alert" style={{ ...noteStyle, color: colors.brand.error }}>{error}</p>}

      {!instances ? <p style={noteStyle}>Loading…</p> : !instances.length ? <p style={noteStyle}>No workspaces yet.</p> : (
        <>
          <label style={{ ...S.rowDesc, display: "block", margin: "0 0 6px" }} htmlFor="kb-key-workspace">Workspace</label>
          <select id="kb-key-workspace" data-testid="kb-key-workspace" value={instanceId} onChange={(e) => setInstanceId(e.target.value)}
            style={{ ...T.input, fontSize: "15px", padding: "12px 16px", maxWidth: "420px" }}>
            {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>

          {revealed && <KbKeyReveal keyData={revealed} onDone={() => setRevealed(null)} />}

          <div style={{ marginTop: "18px" }} data-testid="kb-key-list">
            {!keys ? <p style={noteStyle}>Loading…</p> : !list.length ? <p style={noteStyle}>No keys for this workspace yet.</p>
              : list.map((k, i) => (
                <div key={k.key_id} data-testid={`kb-key-${k.key_id}`} style={{ display: "flex", alignItems: "center", gap: "14px", padding: "14px 0",
                  borderTop: i === 0 ? "none" : `1px solid ${colors.border.subtle}`, opacity: k.disabled ? 0.55 : 1, flexWrap: "wrap" }}>
                  <span style={{ flex: 1, minWidth: "220px" }}>
                    <span style={{ ...S.rowTitle, fontSize: "16px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      {k.name} <Pill tone={k.disabled ? "off" : "ok"}>{k.disabled ? "Revoked" : "Active"}</Pill>
                    </span>
                    <span style={{ ...S.rowDesc, display: "block" }}>
                      <code>bbkb_{k.key_id}_…</code> · {k.scopes.map((s) => SCOPE_TEXT[s] || s).join(", ")}
                      {k.created_at ? ` · created ${new Date(k.created_at).toLocaleDateString()}` : ""}
                    </span>
                  </span>
                  {!k.disabled && (
                    <span style={{ display: "flex", gap: "8px" }}>
                      <OutlineButton icon={RotateCw} onClick={() => rotate(k)} testId={`kb-key-rotate-${k.key_id}`}>Replace</OutlineButton>
                      <OutlineButton icon={Trash2} onClick={() => revoke(k)} testId={`kb-key-revoke-${k.key_id}`}>Revoke</OutlineButton>
                    </span>
                  )}
                </div>
              ))}
          </div>

          <form onSubmit={create} style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name, e.g. MARS" aria-label="New key name"
              data-testid="kb-key-name" onFocus={onFocus} onBlur={onBlur} maxLength={100}
              style={{ ...T.input, flex: 1, minWidth: "240px", width: "auto", fontSize: "15px", padding: "12px 16px" }} />
            <button type="submit" disabled={busy || !name.trim()} data-testid="kb-key-create"
              style={{ ...primary, display: "inline-flex", alignItems: "center", gap: "8px", opacity: busy || !name.trim() ? 0.5 : 1,
                cursor: busy || !name.trim() ? "not-allowed" : "pointer" }}>
              <Plus size={16} /> Create key
            </button>
          </form>
        </>
      )}
    </div>
  );
}

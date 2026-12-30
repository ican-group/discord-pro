import { useCallback, useEffect, useState } from "react";
import api from "@/utils/api";
import { toast } from "sonner";
import { CheckCircle2, Eye, EyeOff, FileUp, Loader2, Pencil, Plus, Save, Trash2, Wrench, X, XCircle } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { Pill, Toggle, noteStyle } from "@/components/SettingsUI";

// Spec 065: each workspace's own set of APIs for MARS. Ready-made APIs (the ones MARS offers) are switched on
// or off for this workspace; its own APIs are added from their OpenAPI description. Everyone can see the
// set; only administrators can change it. Keys are write-only: never shown after saving.

function detail(e, fallback) {
  const d = e?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

const EMPTY = { api_id: "", name: "", description: "", base_url: "", source: "url", openapi_url: "", openapi_document: null,
  file_name: "", auth_header: "", auth_prefix: "", key: "", operations: null, auth_check: "", enabled: true };

function suggestId(name) {
  return (name || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").replace(/_+$/, "").slice(0, 31) || "";
}

function marsState(a) {
  const m = a.mars;
  if (!a.enabled) return <Pill tone="off">Off</Pill>;
  if (!m) return <Pill tone="warn">Not loaded</Pill>;
  if (m.healthy) return <Pill tone="ok">{`Loaded · ${m.tools} tool${m.tools === 1 ? "" : "s"}`}</Pill>;
  return <Pill tone="bad">Not loaded</Pill>;
}

function ReadyMade({ items, canEdit, onChange }) {
  const [keys, setKeys] = useState({});
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const inUse = items.filter((r) => r.in_use).map((r) => r.id);
  const available = items.filter((r) => !r.in_use);
  const status = (r) => (r.loaded ? `Loaded on the server · ${r.tools} tools` : `Not available on this server${r.reason ? `: ${r.reason}` : ""}`);

  async function save(ids, keyChanges = {}) {
    setBusy(true);
    try {
      const { data } = await api.put("/api-integrations/apis/ready-made", { ids, keys: keyChanges });
      toast.success(data.mars?.ok ? "Saved and sent to MARS" : `Saved, but MARS didn't take it: ${data.mars?.error || "unknown"}`);
      setKeys({});
      onChange();
    } catch (e) { toast.error(detail(e, "Couldn’t save")); }
    finally { setBusy(false); }
  }

  return (
    <div style={{ ...T.card, marginBottom: "20px" }} data-testid="mars-ready-made">
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ flex: 1 }}>
          <p style={T.sectionTitle}>Ready-made APIs</p>
          <p style={T.sectionSub}>APIs MARS offers on this server that this workspace uses. A new workspace starts with its own Knowledge Base.</p>
        </div>
        {canEdit && available.length > 0 && !adding && (
          <button type="button" onClick={() => setAdding(true)} style={T.btnPrimary} data-testid="add-ready-made-btn">
            <Plus size={13} /> Add a ready-made API</button>
        )}
      </div>
      {adding && (
        <div style={{ border: `1px solid ${colors.brand.primary}55`, borderRadius: "10px", padding: "8px 14px", margin: "10px 0" }}
          data-testid="ready-made-available">
          <div style={{ display: "flex", alignItems: "center" }}>
            <p style={{ ...T.hint, flex: 1, margin: "6px 0" }}>Choose one to add to this workspace:</p>
            <button type="button" onClick={() => setAdding(false)} style={T.btnGhost} aria-label="Close"><X size={14} /></button>
          </div>
          {available.map((r) => (
            <div key={r.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 0", borderTop: `1px solid ${colors.border.subtle}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>{r.name}</p>
                {r.description && <p style={{ ...T.hint, margin: "2px 0 0" }}>{r.description}</p>}
                <p style={{ ...T.hint, margin: "2px 0 0" }}>{status(r)}</p>
              </div>
              <button type="button" disabled={busy} onClick={async () => { await save([...inUse, r.id]); setAdding(false); }}
                style={T.btnSecondary} data-testid={`ready-made-add-${r.id}`}><Plus size={13} /> Add</button>
            </div>
          ))}
        </div>
      )}
      {inUse.length === 0 && !adding && <p style={{ ...T.hint, marginTop: "8px" }} data-testid="ready-made-none">None in use.</p>}
      {items.filter((r) => r.in_use).map((r) => (
        <div key={r.id} style={{ padding: "12px 0", borderTop: `1px solid ${colors.border.subtle}` }} data-testid={`ready-made-${r.id}`}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>
                {r.name} <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.muted }}>{r.id}</span>
              </p>
              {r.description && <p style={{ ...T.hint, margin: "2px 0 0" }}>{r.description}</p>}
              <p style={{ ...T.hint, margin: "2px 0 0" }}>{status(r)}</p>
              {r.workspace_key && (
                <p style={{ ...T.hint, margin: "2px 0 0", fontFamily: fonts.mono, color: r.key_set ? colors.brand.success : colors.brand.warning }}
                  data-testid={`ready-made-workspace-key-${r.id}`}>
                  {r.key_set ? `This workspace's own key (read-only, this workspace only), ends in ${r.key_last4 || "…"}`
                    : "This workspace's own key is being created"}
                </p>
              )}
            </div>
            {r.loaded ? <Pill tone="ok">In use</Pill> : <Pill tone="warn">Not available</Pill>}
            {canEdit && (
              <button type="button" disabled={busy} style={T.btnSecondary} data-testid={`ready-made-remove-${r.id}`}
                onClick={() => { if (window.confirm(`Remove ${r.name} from this workspace? The bot stops using it straight away.`)) save(inUse.filter((x) => x !== r.id)); }}>
                <Trash2 size={13} /> Remove</button>
            )}
          </div>
          {r.takes_key && r.in_use && (
            <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px" }}>
              <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: r.key_set ? colors.brand.success : colors.text.secondary }}>
                {r.key_set ? `This workspace's own key, ends in ${r.key_last4 || "…"}` : "Uses the server's key"}
              </span>
              {canEdit && <>
                <input type="password" autoComplete="off" value={keys[r.id] || ""} placeholder="Workspace key (optional)"
                  onChange={(e) => setKeys({ ...keys, [r.id]: e.target.value })} onFocus={onFocus} onBlur={onBlur}
                  style={{ ...T.input, maxWidth: "260px", fontFamily: fonts.mono, fontSize: "12px" }} data-testid={`ready-made-key-${r.id}`} />
                <button type="button" disabled={busy || !keys[r.id]} onClick={() => save(inUse, { [r.id]: keys[r.id] })}
                  style={{ ...T.btnSecondary, opacity: busy || !keys[r.id] ? 0.6 : 1 }}><Save size={13} /> Save key</button>
                {r.key_set && <button type="button" disabled={busy} onClick={() => save(inUse, { [r.id]: "" })} style={T.btnSecondary}>
                  <Trash2 size={13} /> Use the server's key</button>}
              </>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ApiForm({ initial, limits, onDone, onCancel }) {
  const editing = Boolean(initial);
  const [f, setF] = useState(() => initial ? { ...EMPTY, ...initial, source: initial.openapi_url ? "url" : "file", key: "",
    openapi_document: null, file_name: initial.openapi_document_bytes ? `uploaded (${Math.round(initial.openapi_document_bytes / 1024)} KB)` : "" } : EMPTY);
  const [ops, setOps] = useState(null);
  const [loadingOps, setLoadingOps] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [removeKey, setRemoveKey] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  function pickFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > limits.document_bytes) { toast.error("The file is larger than 2 MB"); return; }
    const reader = new FileReader();
    reader.onload = () => setF((x) => ({ ...x, openapi_document: String(reader.result || ""), file_name: file.name }));
    reader.readAsText(file);
  }

  async function loadOperations() {
    setLoadingOps(true);
    try {
      const body = { base_url: f.base_url.trim(), ...(f.source === "url" ? { openapi_url: f.openapi_url.trim() } : { openapi_document: f.openapi_document }) };
      const { data } = await api.post("/api-integrations/apis/preview", body);
      setOps(data.operations || []);
      const usable = (data.operations || []).filter((o) => o.usable).map((o) => o.operation_id);
      setF((x) => ({ ...x, operations: x.operations?.length ? x.operations.filter((o) => usable.includes(o)) : usable.slice(0, limits.operations),
        name: x.name || data.title || "", description: x.description || data.description || "",
        api_id: x.api_id || suggestId(x.name || data.title) }));
    } catch (e) { toast.error(detail(e, "MARS couldn’t read the description")); }
    finally { setLoadingOps(false); }
  }

  async function save() {
    setSaving(true);
    try {
      const body = { api_id: f.api_id || suggestId(f.name), name: f.name.trim(), description: f.description.trim(),
        base_url: f.base_url.trim(), auth_header: f.auth_header.trim(), auth_prefix: f.auth_prefix, operations: f.operations,
        auth_check: f.auth_check, enabled: f.enabled,
        key: removeKey ? "" : (f.key ? f.key : (editing ? null : "")) };
      if (f.source === "url") body.openapi_url = f.openapi_url.trim();
      else if (f.openapi_document) body.openapi_document = f.openapi_document;
      const { data } = editing ? await api.put(`/api-integrations/apis/${initial.api_id}`, body)
        : await api.post("/api-integrations/apis", body);
      const why = data.mars?.unavailable?.[data.api.api_id];
      if (!data.mars?.ok) toast.warning(`Saved, but MARS didn't take the set: ${data.mars?.error || "unknown"}`);
      else if (why) toast.warning(`Saved, but MARS couldn't load it: ${why}`);
      else toast.success(`Saved: MARS loaded ${data.api.name}`);
      onDone();
    } catch (e) { toast.error(detail(e, "Couldn’t save the API")); }
    finally { setSaving(false); }
  }

  const label = (t, hint) => <label style={T.label}>{t}{hint && <span style={{ ...T.hint, marginLeft: "6px" }}>{hint}</span>}</label>;
  const input = (k, { mono, ...props } = {}) => <input value={f[k] || ""} onChange={(e) => set(k, e.target.value)} onFocus={onFocus} onBlur={onBlur}
    style={{ ...T.input, marginBottom: "12px", ...(mono ? { fontFamily: fonts.mono, fontSize: "12px" } : {}) }} data-testid={`api-form-${k}`} {...props} />;
  const chosen = new Set(f.operations || []);
  const canLoad = f.base_url.trim() && (f.source === "url" ? f.openapi_url.trim() : f.openapi_document);

  return (
    <div style={{ ...T.card, marginBottom: "20px", border: `1px solid ${colors.brand.primary}55` }} data-testid="api-form">
      <div style={{ display: "flex", alignItems: "center" }}>
        <p style={{ ...T.sectionTitle, flex: 1 }}>{editing ? `Edit ${initial.name}` : "Add an API"}</p>
        <button type="button" onClick={onCancel} style={T.btnGhost} aria-label="Close"><X size={14} /></button>
      </div>
      {label("Name")}
      {input("name", { maxLength: 100, placeholder: "e.g. Weather forecasts",
        onChange: (e) => setF((x) => ({ ...x, name: e.target.value, api_id: editing || x.id_touched ? x.api_id : suggestId(e.target.value) })) })}
      {label("Id", editing ? "can't be changed" : "tools are named <id>_<operation>")}
      {input("api_id", { mono: true, maxLength: 31, disabled: editing,
        onChange: (e) => setF((x) => ({ ...x, api_id: e.target.value, id_touched: true })) })}
      {label("Description", "MARS reads this to decide when a question needs this API: say what data it has, specifically")}
      <textarea value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={2000} rows={3}
        placeholder="e.g. Hourly and daily weather forecasts (temperature, rain, wind) for any place, up to 16 days ahead."
        style={{ ...T.textarea, marginBottom: "12px" }} data-testid="api-form-description" />
      {label("Base URL", "https only")}
      {input("base_url", { mono: true, placeholder: "https://api.example.com" })}
      {label("OpenAPI description")}
      <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
        {["url", "file"].map((s) => (
          <button key={s} type="button" onClick={() => set("source", s)} style={{ ...T.btnSecondary,
            borderColor: f.source === s ? colors.brand.primary : undefined }} data-testid={`api-form-source-${s}`}>
            {s === "url" ? "Its URL" : "Upload a file"}</button>
        ))}
      </div>
      {f.source === "url" ? input("openapi_url", { mono: true, placeholder: "https://api.example.com/openapi.json" }) : (
        <div style={{ marginBottom: "12px" }}>
          <label style={{ ...T.btnSecondary, display: "inline-flex", cursor: "pointer" }}>
            <FileUp size={13} /> Choose JSON or YAML (up to 2 MB)
            <input type="file" accept=".json,.yaml,.yml,application/json,application/yaml" onChange={pickFile} style={{ display: "none" }}
              data-testid="api-form-file" />
          </label>
          {f.file_name && <span style={{ ...T.hint, marginLeft: "10px" }}>{f.file_name}</span>}
        </div>
      )}
      <div style={{ display: "flex", gap: "12px" }}>
        <div style={{ flex: 1 }}>{label("Auth header", "empty: no key")}{input("auth_header", { mono: true, placeholder: "Authorization or X-API-Key" })}</div>
        <div style={{ width: "160px" }}>{label("Prefix")}{input("auth_prefix", { mono: true, placeholder: "Bearer " })}</div>
      </div>
      {label(editing && initial.key_set ? "Replace key" : "Key")}
      <div style={{ position: "relative", marginBottom: "4px" }}>
        <input type={showKey ? "text" : "password"} autoComplete="off" value={f.key} onChange={(e) => set("key", e.target.value)}
          placeholder={editing && initial.key_set ? `Set, ends in ${initial.key_last4 || "…"}. Leave blank to keep it.` : "The API's key"}
          style={{ ...T.input, paddingRight: "40px", fontFamily: fonts.mono, fontSize: "12px" }} onFocus={onFocus} onBlur={onBlur}
          data-testid="api-form-key" />
        <button type="button" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? "Hide key" : "Show key"}
          style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none",
            cursor: "pointer", color: colors.text.muted, display: "flex", padding: "4px" }}>{showKey ? <EyeOff size={14} /> : <Eye size={14} />}</button>
      </div>
      <p style={T.hint}>Stored encrypted and never shown again after saving.
        {editing && initial.key_set && <label style={{ marginLeft: "10px" }}><input type="checkbox" checked={removeKey}
          onChange={(e) => setRemoveKey(e.target.checked)} /> Remove the saved key</label>}</p>

      <div style={{ margin: "12px 0" }}>
        <button type="button" onClick={loadOperations} disabled={!canLoad || loadingOps}
          style={{ ...T.btnSecondary, opacity: !canLoad || loadingOps ? 0.6 : 1 }} data-testid="api-form-load-ops">
          {loadingOps ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />} Load operations
        </button>
        <span style={{ ...T.hint, marginLeft: "10px" }}>
          {ops ? `${ops.filter((o) => o.usable).length} usable of ${ops.length}` : f.operations ? `${f.operations.length} chosen` : "MARS reads the description and lists its operations"}
        </span>
      </div>
      {ops && (
        <div style={{ maxHeight: "260px", overflowY: "auto", border: `1px solid ${colors.border.subtle}`, borderRadius: "8px", padding: "8px 12px", marginBottom: "12px" }}
          data-testid="api-form-ops">
          {ops.map((o) => (
            <label key={`${o.method} ${o.path}`} style={{ display: "flex", gap: "8px", alignItems: "flex-start", padding: "4px 0",
              opacity: o.usable ? 1 : 0.5, cursor: o.usable ? "pointer" : "default" }}>
              <input type="checkbox" disabled={!o.usable} checked={o.usable && chosen.has(o.operation_id)}
                onChange={(e) => set("operations", e.target.checked ? [...chosen, o.operation_id] : [...chosen].filter((x) => x !== o.operation_id))} />
              <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.primary }}>{o.method} {o.path}</span>
              <span style={{ ...T.hint, margin: 0 }}>{o.usable ? o.summary : "not supported: changes data"}</span>
            </label>
          ))}
        </div>
      )}
      {(ops || f.operations) && (
        <>
          {label("Key check", "optional: an operation without arguments, called to check the key")}
          <select value={f.auth_check} onChange={(e) => set("auth_check", e.target.value)} style={{ ...T.input, marginBottom: "12px" }}
            data-testid="api-form-auth-check">
            <option value="">None</option>
            {[...chosen].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", margin: "6px 0 12px" }}>
        <Toggle on={f.enabled} onChange={(on) => set("enabled", on)} label="Enabled" testId="api-form-enabled" />
        <span style={T.hint}>{f.enabled ? "The bot may use it" : "Saved but not used"}</span>
      </div>
      <button type="button" onClick={save} disabled={saving || !f.name.trim() || !f.description.trim() || !f.base_url.trim()}
        style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1 }} data-testid="api-form-save">
        <Save size={13} /> {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

export default function MarsApis({ instanceId }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);     // null | "new" | api
  const [testing, setTesting] = useState(null);
  const [tests, setTests] = useState({});

  const load = useCallback(() => api.get("/api-integrations/apis").then(({ data }) => setData(data))
    .catch((e) => toast.error(detail(e, "Couldn’t load the workspace's APIs"))), []);
  useEffect(() => { if (instanceId) { setData(null); setForm(null); setTests({}); load(); } }, [instanceId, load]);

  async function remove(a) {
    if (!window.confirm(`Delete ${a.name}? The bot stops using it straight away.`)) return;
    try { await api.delete(`/api-integrations/apis/${a.api_id}`); toast.success(`${a.name} deleted`); load(); }
    catch (e) { toast.error(detail(e, "Couldn’t delete it")); }
  }

  async function test(a) {
    setTesting(a.api_id);
    try { const { data } = await api.post(`/api-integrations/apis/${a.api_id}/test`); setTests((t) => ({ ...t, [a.api_id]: data })); load(); }
    catch (e) { toast.error(detail(e, "Couldn’t test it")); }
    finally { setTesting(null); }
  }

  if (!data) return <p style={T.sectionSub}><Loader2 size={14} className="animate-spin" /> Loading…</p>;
  const canEdit = data.can_edit;

  return (
    <div data-testid="mars-apis">
      {!data.mars_available && <p style={{ ...noteStyle, marginBottom: "16px" }}>MARS isn't reachable right now, so loading results aren't shown.</p>}
      {!canEdit && <p style={{ ...noteStyle, marginBottom: "16px" }}>Only an administrator can change this workspace's APIs.</p>}
      {!data.ready_made.some((r) => r.in_use) && !data.apis.some((a) => a.enabled) && (
        <p style={{ ...noteStyle, marginBottom: "16px" }} data-testid="mars-no-apis">
          This workspace has no APIs yet, so its bot makes no lookups. {canEdit ? "Add a ready-made API or one of your own below." : ""}
        </p>
      )}
      <ReadyMade items={data.ready_made} canEdit={canEdit} onChange={load} />

      <div style={{ ...T.card, marginBottom: "20px" }} data-testid="mars-own-apis">
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{ flex: 1 }}>
            <p style={T.sectionTitle}>Your APIs</p>
            <p style={T.sectionSub}>APIs this workspace added: only its bot uses them. Read-only: the bot can look data up, never change it.
              Up to {data.limits.apis} APIs, {data.limits.operations} operations each.</p>
          </div>
          {canEdit && !form && data.apis.length < data.limits.apis && (
            <button type="button" onClick={() => setForm("new")} style={T.btnPrimary} data-testid="add-api-btn"><Plus size={13} /> Add API</button>
          )}
        </div>
        {form && <ApiForm initial={form === "new" ? null : form} limits={data.limits}
          onDone={() => { setForm(null); load(); }} onCancel={() => setForm(null)} />}
        {data.apis.length === 0 && !form && <p style={{ ...T.hint, marginTop: "8px" }}>None yet.</p>}
        {data.apis.map((a) => {
          const t = tests[a.api_id];
          return (
            <div key={a.api_id} style={{ padding: "12px 0", borderTop: `1px solid ${colors.border.subtle}` }} data-testid={`own-api-${a.api_id}`}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>
                    {a.name} <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.muted }}>{a.api_id}</span>
                  </p>
                  <p style={{ ...T.hint, margin: "2px 0 0", fontFamily: fonts.mono }}>{a.base_url}</p>
                  <p style={{ ...T.hint, margin: "2px 0 0" }}>
                    {a.operations ? `${a.operations.length} operation${a.operations.length === 1 ? "" : "s"}` : "Every GET operation"}
                    {" · "}{a.key_set ? `key set, ends in ${a.key_last4 || "…"}` : "no key"}
                    {a.mars && a.mars.reachable === false ? " · base URL not reachable" : ""}
                    {a.mars && a.mars.auth_ok === false ? " · key refused" : ""}
                    {a.mars && !a.mars.healthy && a.mars.reason ? ` · ${a.mars.reason}` : ""}
                  </p>
                </div>
                {marsState(a)}
              </div>
              {t && (
                <p style={{ ...T.hint, margin: "6px 0 0", color: t.ok ? colors.brand.success : colors.brand.error }} data-testid={`own-api-test-${a.api_id}`}>
                  {t.ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />}{" "}
                  {t.ok ? `MARS loaded it (${t.mars?.tools} tools)${t.mars?.reachable === false ? ", but the base URL didn't answer" : ""}${t.mars?.auth_ok === false ? ", but the key was refused" : t.mars?.auth_ok ? ", key accepted" : ""}.`
                    : `Not loaded: ${t.reason || t.mars?.reason || "unknown"}`}
                </p>
              )}
              {canEdit && (
                <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                  <button type="button" onClick={() => setForm(a)} style={T.btnSecondary} data-testid={`edit-api-${a.api_id}`}><Pencil size={13} /> Edit</button>
                  <button type="button" onClick={() => test(a)} disabled={testing === a.api_id} style={T.btnSecondary} data-testid={`test-api-${a.api_id}`}>
                    {testing === a.api_id ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />} Test</button>
                  <button type="button" onClick={() => remove(a)} style={T.btnSecondary} data-testid={`delete-api-${a.api_id}`}><Trash2 size={13} /> Delete</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

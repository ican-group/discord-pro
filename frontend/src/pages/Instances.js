import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { Plus, Trash2, UserPlus, UserMinus, Bot, Shield, Users } from "lucide-react";
import { toast } from "sonner";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { KbKeyReveal } from "@/components/KbApiKeys";
import { ACCENT, PAGE_COLUMN, S, Pill, PageHeader, Expandable, SummaryItem, SummaryDivider, SummaryBar, OutlineButton, noteStyle } from "@/components/SettingsUI";

const bigInput = { ...T.input, fontSize: "15px", padding: "12px 16px" };
const primary = { ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "12px 20px", fontSize: "15px", fontWeight: 600, borderRadius: "10px" };

function CreateInstanceModal({ onClose, onCreate }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState(null);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    try {
      const { data } = await api.post("/admin/instances", { name: name.trim(), description });
      toast.success("Instance created");
      onCreate();
      // Its knowledge base API key is shown once (spec 063); without one, a key can be created on the API Keys page.
      if (data?.kb_api_key?.key) setCreated(data);
      else onClose();
    } catch (err) {
      toast.error(err.response?.data?.detail || "Failed to create instance");
    } finally { setLoading(false); }
  };

  return (
    <div style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}>
      <div style={{ ...S.card, padding: "32px", width: "100%", maxWidth: "520px" }}>
        <h2 style={{ ...S.rowTitle, fontSize: "24px", margin: "0 0 24px" }}>{created ? `${created.name} created` : "New bot instance"}</h2>
        {created ? <KbKeyReveal keyData={created.kb_api_key} onDone={onClose} /> : (
        <form onSubmit={handleCreate}>
          <label style={{ ...S.rowDesc, display: "block", margin: "0 0 6px" }}>Instance name</label>
          <input data-testid="new-instance-name" value={name} onChange={e => setName(e.target.value)}
            placeholder="e.g. Acme Corp Support Bot" style={{ ...bigInput, marginBottom: "18px" }} required onFocus={onFocus} onBlur={onBlur} />
          <label style={{ ...S.rowDesc, display: "block", margin: "0 0 6px" }}>Description (optional)</label>
          <input data-testid="new-instance-desc" value={description} onChange={e => setDescription(e.target.value)}
            placeholder="What this workspace is for" style={{ ...bigInput, marginBottom: "26px" }} onFocus={onFocus} onBlur={onBlur} />
          <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
            <button type="button" onClick={onClose} style={{ ...T.btnGhost, padding: "12px 20px", fontSize: "15px" }}>Cancel</button>
            <button data-testid="create-instance-submit" type="submit" style={{ ...primary, opacity: loading ? 0.7 : 1 }} disabled={loading}>
              {loading ? "Creating…" : "Create instance"}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}

function InstanceCard({ instance, onRefresh }) {
  const [expanded, setExpanded] = useState(false);
  const [assignEmail, setAssignEmail] = useState("");
  const [assigning, setAssigning] = useState(false);
  const users = instance.assigned_users || [];

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${instance.name}"? This removes all its knowledge, conversations, and config.`)) return;
    try { await api.delete(`/admin/instances/${instance.id}`); toast.success("Instance deleted"); onRefresh(); }
    catch (err) { toast.error(err.response?.data?.detail || "Delete failed"); }
  };

  const handleAssign = async (e) => {
    e.preventDefault();
    if (!assignEmail.trim()) return;
    setAssigning(true);
    try { await api.post(`/admin/instances/${instance.id}/assign-user`, { user_email: assignEmail.trim() }); toast.success(`Assigned ${assignEmail}`); setAssignEmail(""); onRefresh(); }
    catch (err) { toast.error(err.response?.data?.detail || "Assignment failed"); }
    finally { setAssigning(false); }
  };

  const handleUnassign = async (userId, email) => {
    try { await api.delete(`/admin/instances/${instance.id}/unassign-user/${userId}`); toast.success(`Removed ${email}`); onRefresh(); }
    catch { toast.error("Failed to remove user"); }
  };

  return (
    <Expandable icon={Bot} title={instance.name} desc={instance.description || "No description"} open={expanded} onToggle={() => setExpanded(!expanded)}
      testId={`instance-${instance.id}`}
      pill={<Pill tone={users.length ? "ok" : "off"}>{users.length} user{users.length !== 1 ? "s" : ""}</Pill>}>
      <p style={{ ...S.rowTitle, fontSize: "17px", margin: "22px 0 10px" }}>Assign a user</p>
      <form onSubmit={handleAssign} style={{ display: "flex", gap: "10px" }}>
        <input data-testid={`assign-email-${instance.id}`} type="email" value={assignEmail} onChange={e => setAssignEmail(e.target.value)}
          placeholder="user@example.com" style={{ ...bigInput, flex: 1, width: "auto" }} onFocus={onFocus} onBlur={onBlur} />
        <button data-testid={`assign-submit-${instance.id}`} type="submit" style={{ ...primary, opacity: assigning ? 0.7 : 1 }} disabled={assigning}>
          <UserPlus size={16} /> {assigning ? "Assigning…" : "Assign user"}
        </button>
      </form>
      <p style={{ ...noteStyle, margin: "8px 0 0" }}>They must have registered first. They'll see this workspace the next time they sign in.</p>

      <p style={{ ...S.rowTitle, fontSize: "17px", margin: "24px 0 10px" }}>Assigned users</p>
      {users.length === 0 ? <p style={{ ...noteStyle, margin: 0 }}>No users assigned to this instance yet.</p> : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {users.map(u => (
            <div key={u.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px",
              padding: "10px 14px", backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
                <div style={{ ...S.tile, width: "34px", height: "34px", borderRadius: "50%" }}>
                  <span style={{ fontFamily: fonts.heading, fontSize: "14px", color: colors.text.secondary, fontWeight: 700 }}>{u.email[0].toUpperCase()}</span>
                </div>
                <span style={{ fontFamily: fonts.body, fontSize: "15px", color: colors.text.primary, overflowWrap: "anywhere" }}>{u.email}</span>
                {u.is_verified === false && <Pill tone="warn">Unverified</Pill>}
              </div>
              <button data-testid={`unassign-user-${u.id}`} onClick={() => handleUnassign(u.id, u.email)} style={{ ...T.btnGhost, fontSize: "14px", padding: "8px 14px", flexShrink: 0 }}>
                <UserMinus size={15} /> Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap",
        marginTop: "24px", paddingTop: "18px", borderTop: `1px solid ${colors.border.subtle}` }}>
        <span style={{ fontFamily: fonts.mono, fontSize: "12px", color: colors.text.muted }}>ID: {instance.id}</span>
        <button type="button" data-testid={`delete-instance-${instance.id}`} onClick={handleDelete}
          style={{ ...T.btnGhost, fontSize: "14px", padding: "8px 14px", color: colors.brand.error, borderColor: "rgba(244,63,94,0.3)" }}>
          <Trash2 size={15} /> Delete instance
        </button>
      </div>
    </Expandable>
  );
}

// Bot Instances (super admins): each workspace, and who is assigned to it.
export default function Instances() {
  const [instances, setInstances] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const { refreshInstances } = useAuth();

  const fetchInstances = useCallback(async () => {
    try { const res = await api.get("/admin/instances"); setInstances(res.data); }
    catch { toast.error("Failed to load instances"); }
    finally { setLoading(false); }
  }, []);

  const handleRefresh = useCallback(async () => {
    await Promise.all([fetchInstances(), refreshInstances()]);
  }, [fetchInstances, refreshInstances]);

  useEffect(() => { fetchInstances(); }, [fetchInstances]);

  const assignedUsers = new Set(instances.flatMap(i => (i.assigned_users || []).map(u => u.id))).size;
  const empty = instances.filter(i => !(i.assigned_users || []).length).length;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
      {showCreate && <CreateInstanceModal onClose={() => setShowCreate(false)} onCreate={handleRefresh} />}
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<Shield size={40} color={colors.brand.lighter} />} title="Bot Instances"
        subtitle="Each workspace has its own bot, knowledge and settings. Expand one to manage who can use it." />

      <SummaryBar testId="instances-summary">
        <SummaryItem icon={<Bot size={24} color={colors.brand.lighter} />} label="Instances" value={loading ? "…" : instances.length} />
        <SummaryDivider />
        <SummaryItem icon={<Users size={24} color={colors.text.primary} />} label="Users assigned" value={loading ? "…" : assignedUsers} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<Users size={24} color={colors.text.primary} />} label="Instances with no users" value={loading ? "…" : empty}
            extra={!loading && empty > 0 && <Pill tone="warn">Needs users</Pill>} />
        </div>
        <OutlineButton icon={Plus} onClick={() => setShowCreate(true)} testId="create-instance-btn">New instance</OutlineButton>
      </SummaryBar>

      <div style={{ marginTop: "10px" }}>
        {loading ? <p style={{ ...noteStyle, marginTop: "30px" }}>Loading…</p> : instances.length === 0 ? (
          <div style={{ ...S.card, marginTop: "30px", padding: "48px", textAlign: "center" }}>
            <Bot size={32} color={colors.text.muted} style={{ marginBottom: "16px" }} />
            <p style={{ ...S.rowTitle, marginBottom: "8px" }}>No instances yet</p>
            <p style={{ ...noteStyle, margin: "0 0 20px" }}>Create your first bot instance to get started.</p>
            <button onClick={() => setShowCreate(true)} style={primary}><Plus size={16} /> Create first instance</button>
          </div>
        ) : instances.map(inst => <InstanceCard key={inst.id} instance={inst} onRefresh={handleRefresh} />)}
      </div>
     </div>
    </div>
  );
}

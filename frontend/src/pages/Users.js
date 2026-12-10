import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import api from "@/utils/api";
import { toast } from "sonner";
import { Users as UsersIcon, UserCheck, UserX, Shield, Trash2 } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import { PAGE_COLUMN, S, Pill, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton, noteStyle } from "@/components/SettingsUI";

const chip = {
  display: "inline-flex", alignItems: "center", padding: "4px 12px", borderRadius: "999px", fontSize: "14px", fontFamily: fonts.body,
  backgroundColor: "rgba(59,130,246,0.1)", color: colors.brand.light, border: "1px solid rgba(59,130,246,0.25)",
};
const joined = (ts) => (ts ? new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");

function UserRow({ user, first, deleting, onDelete }) {
  const admin = user.role === "superadmin";
  const instances = user.assigned_instances || [];
  return (
    <div data-testid={`user-row-${user.id}`} style={{ display: "flex", alignItems: "center", gap: "18px", padding: "20px 0",
      borderTop: first ? "none" : `1px solid ${colors.border.subtle}` }}>
      <div style={{ ...S.tile, borderRadius: "50%", width: "44px", height: "44px" }}>
        <span style={{ fontFamily: fonts.heading, fontSize: "18px", fontWeight: 700, color: colors.text.secondary }}>{(user.email || "?")[0].toUpperCase()}</span>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ ...S.rowTitle, fontSize: "18px", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <span style={{ overflowWrap: "anywhere" }}>{user.email}</span>
          {admin ? <Pill tone="ok">Admin</Pill> : null}
          {user.is_verified ? <span data-testid={`verified-${user.id}`}><Pill tone="ok">Verified</Pill></span>
            : <span data-testid={`unverified-${user.id}`}><Pill tone="warn">Pending</Pill></span>}
        </p>
        <p style={{ ...S.rowDesc, margin: "6px 0 0" }}>
          {user.username ? `@${user.username} · ` : ""}Joined {joined(user.created_at)}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "10px" }}>
          {admin ? <span style={{ ...S.rowDesc, margin: 0, fontStyle: "italic" }}>All instances</span>
            : instances.length ? instances.map((inst) => <span key={inst.id} style={chip}>{inst.name}</span>)
            : <Pill tone="warn">Unassigned</Pill>}
        </div>
      </div>
      {!admin && (
        <button type="button" onClick={() => onDelete(user)} disabled={deleting} data-testid={`delete-user-${user.id}`} aria-label={`Delete ${user.email}`}
          style={{ ...T.btnGhost, fontSize: "14px", padding: "8px 14px", color: colors.brand.error, borderColor: "rgba(244,63,94,0.3)", opacity: deleting ? 0.4 : 1,
            cursor: deleting ? "not-allowed" : "pointer", flexShrink: 0 }}>
          <Trash2 size={15} /> Delete
        </button>
      )}
    </div>
  );
}

// Assign Users (super admins): every registered user and the workspaces they're assigned to.
export default function Users() {
  const navigate = useNavigate();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("all");
  const [deleting, setDeleting] = useState(null);

  const fetchUsers = useCallback(async () => {
    try { const res = await api.get("/admin/users"); setUsers(res.data); }
    catch { toast.error("Failed to load users"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  const deleteUser = async (user) => {
    if (!window.confirm(`Delete user "${user.email}"?\n\nThis will permanently remove their account and unassign them from all instances. They will need to register again.`)) return;
    setDeleting(user.id);
    try {
      await api.delete(`/admin/users/${user.id}`);
      toast.success(`User ${user.email} deleted`);
      setUsers(prev => prev.filter(u => u.id !== user.id));
    } catch (e) { toast.error(e.response?.data?.detail || "Failed to delete user"); }
    finally { setDeleting(null); }
  };

  const assigned = users.filter(u => u.assigned_instances?.length > 0);
  const unassigned = users.filter(u => !u.assigned_instances?.length);
  const waiting = unassigned.filter(u => u.role !== "superadmin").length;
  const filtered = tab === "assigned" ? assigned : tab === "unassigned" ? unassigned : users;
  const tabs = [
    { id: "all", label: `All (${users.length})`, icon: UsersIcon },
    { id: "assigned", label: `Assigned (${assigned.length})`, icon: UserCheck },
    { id: "unassigned", label: `Unassigned (${unassigned.length})`, icon: UserX },
  ];

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<UsersIcon size={40} color={colors.brand.lighter} />} title="Assign Users"
        subtitle="Everyone who has registered, and the workspaces they can use." />

      <SummaryBar testId="users-summary">
        <SummaryItem icon={<UsersIcon size={24} color={colors.brand.lighter} />} label="Users" value={loading ? "…" : users.length} />
        <SummaryDivider />
        <SummaryItem icon={<UserCheck size={24} color={colors.text.primary} />} label="Assigned to a workspace" value={loading ? "…" : assigned.length} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<UserX size={24} color={colors.text.primary} />} label="Waiting for a workspace"
            value={loading ? "…" : waiting} extra={!loading && waiting > 0 && <span data-testid="unassigned-count"><Pill tone="warn">Needs a workspace</Pill></span>} />
        </div>
        <OutlineButton icon={Shield} onClick={() => navigate("/admin/instances")} testId="go-to-instances-btn">Assign in Bot Instances</OutlineButton>
      </SummaryBar>

      <TabBar label="Users" tabs={tabs} value={tab} onChange={setTab} testPrefix="tab" />

      <div style={{ ...S.card, marginTop: "30px", padding: "6px 28px" }} data-testid="users-list">
        {loading ? <p style={{ ...noteStyle, margin: "20px 0" }}>Loading…</p>
          : !filtered.length ? (
            <div style={{ textAlign: "center", padding: "50px 0" }}>
              <UsersIcon size={32} color={colors.text.muted} style={{ display: "block", margin: "0 auto 12px" }} />
              <p style={{ ...noteStyle, margin: 0 }}>No users in this category</p>
            </div>
          ) : filtered.map((u, i) => <UserRow key={u.id} user={u} first={i === 0} deleting={deleting === u.id} onDelete={deleteUser} />)}
      </div>
      <p style={noteStyle}>To give someone access to a workspace, open Bot Instances, expand the workspace and add their email.</p>
     </div>
    </div>
  );
}

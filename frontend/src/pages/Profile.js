import { useEffect, useState } from "react";
import api from "@/utils/api";
import { useAuth } from "@/context/AuthContext";
import { Mail, Shield, UserRound, Users } from "lucide-react";
import { colors, fonts, T } from "@/theme";
import KeyActivity from "@/components/KeyActivity";
import { TAB_SCALE, PAGE_COLUMN, S, Row, PageHeader } from "@/components/SettingsUI";

const value = { fontFamily: fonts.body, fontSize: "16px", color: colors.text.primary, margin: 0 };

// My profile (spec 053): the signed-in user's account and the Claude calls they started themselves.
// A workspace's overall usage is for administrators only.
export default function Profile() {
  const { user } = useAuth();
  const [me, setMe] = useState(null);

  useEffect(() => {
    api.get("/auth/me").then(({ data }) => setMe(data)).catch(() => setMe({ error: true }));
  }, []);

  const admin = user?.role === "superadmin";
  const workspaces = me?.instances?.map((i) => i.name || i.id) || [];

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<UserRound size={40} color={colors.brand.lighter} />} title="My profile"
        subtitle="Your account, and the work you've asked the bot to do." />

      <div style={{ ...S.card, marginTop: "28px", padding: "6px 28px" }} data-testid="profile-details">
        <Row first inline icon={UserRound} title="Name" desc="How you appear in BridgeBot.">
          <p style={value}>{me?.username || user?.username || "—"}</p>
        </Row>
        <Row inline icon={Mail} title="Email" desc="Used to sign in.">
          <p style={value}>{me?.email || user?.email || "—"}</p>
        </Row>
        <Row inline icon={Shield} title="Role" desc={admin ? "Administrators manage every workspace and see all usage." : "Ask an administrator to change your access."}>
          <p style={value}>{admin ? "Admin" : "User"}</p>
        </Row>
        <Row inline icon={Users} title="Workspaces" desc={admin ? "Administrators can open every workspace." : "The workspaces assigned to you."}>
          <p style={value} data-testid="profile-workspaces">{me ? (me.error ? "Couldn’t load" : workspaces.join(", ") || "None yet") : "…"}</p>
        </Row>
      </div>

      <div style={{ marginTop: "30px", ...TAB_SCALE }}>
        <KeyActivity mine />
      </div>
     </div>
    </div>
  );
}

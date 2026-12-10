import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import axios from "axios";
import { AlertCircle, ArrowRight, Bot, Eye, EyeOff, KeyRound, LogIn, UserRound } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { ACCENT, S } from "@/components/SettingsUI";

const BASE = `/api`;
const HERO_ART = "/assets/robot-hero.png";

const inputStyle = { ...T.input, fontSize: "16px", padding: "13px 16px 13px 46px" };
const fieldLabel = { display: "block", fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary, margin: "0 0 8px" };

// An input with an icon at the left (and, for passwords, Show / Hide at the right).
function Field({ icon: Icon, label, type = "text", value, onChange, placeholder, testId, autoComplete, children }) {
  const [show, setShow] = useState(false);
  const secret = type === "password";
  return (
    <div style={{ marginBottom: "20px" }}>
      <label style={fieldLabel}>
        {label}
        <span style={{ position: "relative", display: "block", marginTop: "8px", fontWeight: 400 }}>
          <Icon size={18} color={colors.text.muted} style={{ position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
          <input data-testid={testId} type={secret && !show ? "password" : secret ? "text" : type} value={value} onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder} autoComplete={autoComplete} required onFocus={onFocus} onBlur={onBlur}
            style={{ ...inputStyle, paddingRight: secret ? "48px" : "16px" }} />
          {secret && (
            <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}
              style={{ position: "absolute", right: "12px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none",
                cursor: "pointer", color: colors.text.muted, padding: "4px", display: "flex" }}>
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          )}
        </span>
      </label>
      {children}
    </div>
  );
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(""); setLoading(true);
    try {
      const res = await axios.post(`${BASE}/auth/login`, { email_or_username: email, password });
      const { token, user, instances } = res.data;
      login(token, user, instances);
      navigate(instances.length > 1 ? "/select-instance" : "/admin");
    } catch (err) {
      setError(err.response?.data?.detail || "Login failed. Check your credentials.");
    } finally { setLoading(false); }
  };

  return (
    <div style={{ minHeight: "100vh", backgroundColor: colors.bg.base, display: "flex", alignItems: "center", justifyContent: "center",
      padding: "32px 24px", fontFamily: fonts.body }}>
      <div style={{ ...S.card, width: "100%", maxWidth: "1100px", overflow: "hidden" }} className="grid min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Form */}
        <div style={{ padding: "48px 52px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "40px" }}>
            <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: ACCENT, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Bot size={24} color="#FFFFFF" />
            </div>
            <span style={{ fontFamily: fonts.heading, fontSize: "24px", fontWeight: 700, color: colors.text.primary }}>
              Bridge<span style={{ color: colors.brand.light }}>Bot</span>
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "18px", marginBottom: "32px" }}>
            <div style={{ ...S.tile, width: "60px", height: "60px", borderRadius: "14px" }}><LogIn size={30} color={colors.brand.lighter} /></div>
            <div>
              <h1 style={{ ...T.h1, fontSize: "34px", margin: 0, lineHeight: 1.1 }}>Welcome back</h1>
              <p style={{ fontFamily: fonts.body, fontSize: "17px", color: colors.text.secondary, margin: "6px 0 0" }}>Sign in to your AI workspace.</p>
            </div>
          </div>

          {error && (
            <div role="alert" data-testid="login-error" style={{ display: "flex", alignItems: "flex-start", gap: "10px", padding: "12px 16px", marginBottom: "20px",
              borderRadius: "10px", backgroundColor: `${colors.brand.error}14`, border: `1px solid ${colors.brand.error}55`,
              color: colors.brand.error, fontSize: "15px", lineHeight: 1.5 }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: "2px" }} /> {error}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <Field icon={UserRound} label="Email or username" value={email} onChange={setEmail} testId="login-email"
              placeholder="you@example.com or username" autoComplete="username" />
            <Field icon={KeyRound} label="Password" type="password" value={password} onChange={setPassword} testId="login-password"
              placeholder="Enter your password" autoComplete="current-password">
              <div style={{ textAlign: "right", marginTop: "10px" }}>
                <Link to="/forgot-password" data-testid="forgot-password-link"
                  style={{ fontSize: "15px", color: colors.brand.light, textDecoration: "none" }}>Forgot password?</Link>
              </div>
            </Field>

            <button data-testid="login-submit" type="submit" disabled={loading}
              style={{ ...T.btnPrimary, background: ACCENT, boxShadow: "none", width: "100%", justifyContent: "center", padding: "15px",
                fontSize: "17px", fontWeight: 600, borderRadius: "10px", opacity: loading ? 0.7 : 1, marginTop: "6px" }}>
              {loading ? "Signing in…" : <>Sign in <ArrowRight size={18} /></>}
            </button>
          </form>

          <p style={{ textAlign: "center", marginTop: "28px", paddingTop: "24px", borderTop: `1px solid ${colors.border.subtle}`,
            fontSize: "16px", color: colors.text.secondary }}>
            Don't have an account?{" "}
            <Link to="/register" style={{ color: colors.brand.light, textDecoration: "none", fontWeight: 600 }}>Create one</Link>
          </p>
        </div>

        {/* Artwork (hidden on narrow screens) */}
        <div className="hidden min-[900px]:block" style={{ position: "relative", minHeight: "640px", backgroundColor: colors.bg.panel }}>
          <img src={HERO_ART} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none",
            background: `linear-gradient(to right, ${colors.bg.surface} 0%, transparent 18%)` }} />
        </div>
      </div>
    </div>
  );
}

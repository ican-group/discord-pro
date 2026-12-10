import { useState } from "react";
import { AlertCircle, Bot, Check, CheckCircle, Eye, EyeOff } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "@/theme";
import { ACCENT, S } from "@/components/SettingsUI";

// Shared pieces for the sign-in pages (Login, Register...): one centred card with the form on the left
// and the robot artwork on the right (hidden on narrow screens).

const HERO_ART = "/assets/robot-hero.png";
const inputStyle = { ...T.input, fontSize: "16px", padding: "13px 16px 13px 46px" };
const fieldLabel = { display: "block", fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary, margin: "0 0 8px" };

export const authButton = { ...T.btnPrimary, background: ACCENT, boxShadow: "none", width: "100%", justifyContent: "center", padding: "15px",
  fontSize: "17px", fontWeight: 600, borderRadius: "10px", marginTop: "6px" };

export const authLink = { color: colors.brand.light, textDecoration: "none", fontWeight: 600 };

// The 6-digit code input: large, spaced digits.
export const codeInputStyle = { fontFamily: fonts.mono, fontSize: "24px", letterSpacing: "0.4em", padding: "11px 16px 11px 46px" };

// An input with an icon at the left (and, for passwords, Show / Hide at the right).
export function Field({ icon: Icon, label, type = "text", value, onChange, placeholder, testId, autoComplete, children, gap = "20px", inputStyle: extraStyle, inputProps }) {
  const [show, setShow] = useState(false);
  const secret = type === "password";
  return (
    <div style={{ marginBottom: gap }}>
      <label style={fieldLabel}>
        {label}
        <span style={{ position: "relative", display: "block", marginTop: "8px", fontWeight: 400 }}>
          <Icon size={18} color={colors.text.muted} style={{ position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
          <input data-testid={testId} type={secret && !show ? "password" : secret ? "text" : type} value={value} onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder} autoComplete={autoComplete} required onFocus={onFocus} onBlur={onBlur}
            style={{ ...inputStyle, paddingRight: secret ? "48px" : "16px", ...extraStyle }} {...inputProps} />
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

// A red (error) or green (success) message box.
export function AuthAlert({ tone = "error", testId, children }) {
  const c = tone === "success" ? colors.brand.success : colors.brand.error;
  const Icon = tone === "success" ? CheckCircle : AlertCircle;
  return (
    <div role={tone === "success" ? "status" : "alert"} data-testid={testId}
      style={{ display: "flex", alignItems: "flex-start", gap: "10px", padding: "12px 16px", marginBottom: "20px", borderRadius: "10px",
        backgroundColor: `${c}14`, border: `1px solid ${c}55`, color: c, fontSize: "15px", lineHeight: 1.5 }}>
      <Icon size={18} style={{ flexShrink: 0, marginTop: "2px" }} /> <span>{children}</span>
    </div>
  );
}

// Numbered steps (1 Email, 2 Reset...): done steps show a tick, the current one is filled.
export function AuthSteps({ steps, current }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "28px" }} data-testid="auth-steps">
      {steps.map((label, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <div key={label} style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            {i > 0 && <span style={{ width: "40px", height: "2px", backgroundColor: done || active ? ACCENT : colors.border.default }} />}
            <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ width: "30px", height: "30px", borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
                fontFamily: fonts.heading, fontSize: "14px", fontWeight: 700,
                backgroundColor: active ? ACCENT : done ? `${colors.brand.success}22` : colors.bg.panel,
                color: active ? "#FFFFFF" : done ? colors.brand.success : colors.text.muted,
                border: `1px solid ${active ? ACCENT : done ? `${colors.brand.success}66` : colors.border.default}` }}>
                {done ? <Check size={16} /> : i + 1}
              </span>
              <span style={{ fontFamily: fonts.body, fontSize: "15px", fontWeight: active ? 600 : 400, whiteSpace: "nowrap",
                color: active ? colors.text.primary : done ? colors.text.secondary : colors.text.muted }}>{label}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

// The page: logo, an icon tile with the title and one line, the form (children) and a footer line.
export function AuthCard({ icon: Icon, title, subtitle, footer, children }) {
  return (
    <div style={{ minHeight: "100vh", backgroundColor: colors.bg.base, display: "flex", alignItems: "center", justifyContent: "center",
      padding: "32px 24px", fontFamily: fonts.body }}>
      <div style={{ ...S.card, width: "100%", maxWidth: "1100px", overflow: "hidden" }} className="grid min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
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
            <div style={{ ...S.tile, width: "60px", height: "60px", borderRadius: "14px" }}><Icon size={30} color={colors.brand.lighter} /></div>
            <div>
              <h1 style={{ ...T.h1, fontSize: "34px", margin: 0, lineHeight: 1.1 }}>{title}</h1>
              <p style={{ fontFamily: fonts.body, fontSize: "17px", color: colors.text.secondary, margin: "6px 0 0" }}>{subtitle}</p>
            </div>
          </div>

          {children}

          {footer && (
            <p style={{ textAlign: "center", marginTop: "28px", paddingTop: "24px", borderTop: `1px solid ${colors.border.subtle}`,
              fontSize: "16px", color: colors.text.secondary }}>{footer}</p>
          )}
        </div>

        <div className="hidden min-[900px]:block" style={{ position: "relative", minHeight: "640px", backgroundColor: colors.bg.panel }}>
          <img src={HERO_ART} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none",
            background: `linear-gradient(to right, ${colors.bg.surface} 0%, transparent 18%)` }} />
        </div>
      </div>
    </div>
  );
}

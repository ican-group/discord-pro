import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, ArrowRight, CheckCircle, Hash, KeyRound, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { colors, fonts } from "@/theme";
import { AuthAlert, AuthCard, AuthSteps, Field, authButton, authLink, codeInputStyle } from "@/components/AuthLayout";

const HEADERS = {
  email: { icon: LockKeyhole, title: "Forgot password?", subtitle: "We'll email you a 6-digit reset code." },
  code: { icon: KeyRound, title: "Reset password", subtitle: "Enter the code and choose a new password." },
  done: { icon: CheckCircle, title: "Password reset", subtitle: "You can now sign in with your new password." },
};
const STEP_INDEX = { email: 0, code: 1, done: 2 };

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState("email"); // email | code | done
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSendCode = async (e) => {
    e.preventDefault(); setError(""); setSuccess(""); setLoading(true);
    try {
      const res = await axios.post(`/api/auth/forgot-password`, { email });
      setSuccess(res.data.message || "Reset code sent if email is registered.");
      setStep("code");
    } catch (err) { setError(err.response?.data?.detail || "Something went wrong."); }
    finally { setLoading(false); }
  };

  const handleReset = async (e) => {
    e.preventDefault(); setError("");
    if (newPassword !== confirm) { setError("Passwords do not match"); return; }
    if (newPassword.length < 6) { setError("Password must be at least 6 characters"); return; }
    setLoading(true);
    try {
      const res = await axios.post(`/api/auth/reset-password`, { email, code, new_password: newPassword });
      setSuccess(res.data.message || "Password reset!");
      setStep("done");
      setTimeout(() => navigate("/login"), 2000);
    } catch (err) { setError(err.response?.data?.detail || "Reset failed."); }
    finally { setLoading(false); }
  };

  const handleResend = async () => {
    setError(""); setSuccess(""); setLoading(true);
    try {
      await axios.post(`/api/auth/forgot-password`, { email });
      setSuccess("New reset code sent!");
      setCode("");
    } catch (err) { setError(err.response?.data?.detail || "Failed to resend."); }
    finally { setLoading(false); }
  };

  const header = HEADERS[step];

  return (
    <AuthCard icon={header.icon} title={header.title} subtitle={header.subtitle}
      footer={<Link to="/login" style={{ ...authLink, display: "inline-flex", alignItems: "center", gap: "6px" }}><ArrowLeft size={16} /> Back to sign in</Link>}>
      <AuthSteps steps={["Email", "Reset", "Done"]} current={STEP_INDEX[step]} />

      {error && <AuthAlert testId="forgot-error">{error}</AuthAlert>}
      {success && <AuthAlert tone="success" testId="forgot-success">{success}</AuthAlert>}

      {step === "email" && (
        <form onSubmit={handleSendCode}>
          <Field icon={Mail} label="Email" type="email" value={email} onChange={setEmail} testId="forgot-email"
            placeholder="you@example.com" autoComplete="email" />
          <button data-testid="forgot-submit" type="submit" disabled={loading} style={{ ...authButton, opacity: loading ? 0.7 : 1 }}>
            {loading ? "Sending…" : <>Send reset code <ArrowRight size={18} /></>}
          </button>
        </form>
      )}

      {step === "code" && (
        <>
          <p style={{ fontFamily: fonts.body, fontSize: "16px", color: colors.text.secondary, margin: "0 0 20px" }}>
            Code sent to <strong style={{ color: colors.brand.light, fontWeight: 600 }}>{email}</strong>.{" "}
            <button type="button" onClick={() => { setStep("email"); setSuccess(""); setError(""); }}
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: colors.text.muted, fontFamily: fonts.body, fontSize: "15px", textDecoration: "underline" }}>
              Change email
            </button>
          </p>
          <form onSubmit={handleReset}>
            <Field icon={Hash} label="Reset code" value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} testId="reset-code"
              placeholder="000000" autoComplete="one-time-code" gap="16px" inputStyle={codeInputStyle}
              inputProps={{ maxLength: 6, inputMode: "numeric" }} />
            <Field icon={KeyRound} label="New password" type="password" value={newPassword} onChange={setNewPassword} testId="reset-new-password"
              placeholder="At least 6 characters" autoComplete="new-password" gap="16px" />
            <Field icon={ShieldCheck} label="Confirm password" type="password" value={confirm} onChange={setConfirm} testId="reset-confirm-password"
              placeholder="Repeat your new password" autoComplete="new-password" />
            <button data-testid="reset-submit" type="submit" disabled={loading} style={{ ...authButton, opacity: loading ? 0.7 : 1 }}>
              {loading ? "Resetting…" : "Reset password"}
            </button>
          </form>
          <p style={{ textAlign: "center", marginTop: "18px", fontSize: "15px", color: colors.text.secondary }}>
            Didn't receive the code?{" "}
            <button onClick={handleResend} disabled={loading} data-testid="resend-code-btn"
              style={{ ...authLink, background: "none", border: "none", cursor: "pointer", fontFamily: fonts.body, fontSize: "15px", padding: 0 }}>
              Resend
            </button>
          </p>
        </>
      )}

      {step === "done" && (
        <p style={{ fontFamily: fonts.body, fontSize: "16px", color: colors.text.secondary, margin: 0 }}>Taking you to sign in…</p>
      )}
    </AuthCard>
  );
}

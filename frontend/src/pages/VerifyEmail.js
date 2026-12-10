import { useState, useEffect } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, Hash, Mail, MailCheck } from "lucide-react";
import { colors, fonts } from "@/theme";
import { AuthAlert, AuthCard, AuthSteps, Field, authButton, authLink, codeInputStyle } from "@/components/AuthLayout";

const BASE = `/api`;

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [verified, setVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const navigate = useNavigate();

  useEffect(() => { const e = searchParams.get("email"); if (e) setEmail(e); }, [searchParams]);

  const handleVerify = async (e) => {
    e.preventDefault(); setError(""); setSuccess(""); setLoading(true);
    try {
      await axios.post(`${BASE}/auth/verify`, { email, code });
      setVerified(true);
      setSuccess("Email verified! Taking you to sign in…");
      setTimeout(() => navigate("/login"), 1500);
    } catch (err) { setError(err.response?.data?.detail || "Verification failed."); }
    finally { setLoading(false); }
  };

  const handleResend = async () => {
    setResending(true); setError(""); setSuccess("");
    try { await axios.post(`${BASE}/auth/resend-code`, { email }); setSuccess("New code sent!"); }
    catch { setError("Failed to resend."); }
    finally { setResending(false); }
  };

  return (
    <AuthCard icon={MailCheck} title="Check your email" subtitle="Enter the 6-digit code we sent you."
      footer={<Link to="/login" style={{ ...authLink, display: "inline-flex", alignItems: "center", gap: "6px" }}><ArrowLeft size={16} /> Back to sign in</Link>}>
      <AuthSteps steps={["Sign up", "Verify", "Sign in"]} current={verified ? 2 : 1} />

      {error && <AuthAlert testId="verify-error">{error}</AuthAlert>}
      {success && <AuthAlert tone="success" testId="verify-success">{success}</AuthAlert>}

      {email && searchParams.get("email") && (
        <p style={{ fontFamily: fonts.body, fontSize: "16px", color: colors.text.secondary, margin: "0 0 20px" }}>
          Code sent to <strong style={{ color: colors.brand.light, fontWeight: 600 }}>{email}</strong>.
        </p>
      )}

      <form onSubmit={handleVerify}>
        {!searchParams.get("email") && (
          <Field icon={Mail} label="Email" type="email" value={email} onChange={setEmail} testId="verify-email"
            placeholder="you@example.com" autoComplete="email" gap="16px" />
        )}
        <Field icon={Hash} label="Verification code" value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} testId="verify-code"
          placeholder="000000" autoComplete="one-time-code" inputStyle={codeInputStyle} inputProps={{ maxLength: 6, inputMode: "numeric" }} />
        <button data-testid="verify-submit" type="submit" disabled={loading || verified} style={{ ...authButton, opacity: loading ? 0.7 : 1 }}>
          {loading ? "Verifying…" : "Verify email"}
        </button>
      </form>

      <p style={{ textAlign: "center", marginTop: "18px", fontSize: "15px", color: colors.text.secondary }}>
        Didn't get a code?{" "}
        <button data-testid="resend-code" onClick={handleResend} disabled={resending || verified}
          style={{ ...authLink, background: "none", border: "none", cursor: "pointer", fontFamily: fonts.body, fontSize: "15px", padding: 0 }}>
          {resending ? "Sending…" : "Resend"}
        </button>
      </p>
    </AuthCard>
  );
}

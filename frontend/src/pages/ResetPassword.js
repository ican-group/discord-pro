import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, Hash, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { AuthAlert, AuthCard, Field, authButton, authLink, codeInputStyle } from "@/components/AuthLayout";

export default function ResetPassword() {
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState(location.state?.email || "");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault(); setError("");
    if (newPassword !== confirm) { setError("Passwords do not match"); return; }
    if (newPassword.length < 6) { setError("Password must be at least 6 characters"); return; }
    setLoading(true);
    try { const res = await axios.post(`/api/auth/reset-password`, { email, code, new_password: newPassword }); setSuccess(res.data.message || "Password reset!"); setTimeout(() => navigate("/login"), 2000); }
    catch (err) { setError(err.response?.data?.detail || "Reset failed."); }
    finally { setLoading(false); }
  };

  return (
    <AuthCard icon={KeyRound} title="Reset password" subtitle="Enter your emailed code and a new password."
      footer={<Link to="/forgot-password" style={{ ...authLink, display: "inline-flex", alignItems: "center", gap: "6px" }}><ArrowLeft size={16} /> Send a new code</Link>}>
      {error && <AuthAlert testId="reset-error">{error}</AuthAlert>}
      {success && <AuthAlert tone="success" testId="reset-success">{success} Taking you to sign in…</AuthAlert>}
      {!success && (
        <form onSubmit={handleSubmit}>
          {!location.state?.email && (
            <Field icon={Mail} label="Email" type="email" value={email} onChange={setEmail} testId="reset-email"
              placeholder="you@example.com" autoComplete="email" gap="16px" />
          )}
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
      )}
    </AuthCard>
  );
}

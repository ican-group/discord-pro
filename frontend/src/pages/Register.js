import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import axios from "axios";
import { ArrowRight, AtSign, KeyRound, Mail, ShieldCheck, UserPlus } from "lucide-react";
import { AuthAlert, AuthCard, Field, authButton, authLink } from "@/components/AuthLayout";

const BASE = `/api`;

export default function Register() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault(); setError("");
    if (password !== confirm) { setError("Passwords do not match"); return; }
    if (password.length < 6) { setError("Password must be at least 6 characters"); return; }
    if (!username.trim()) { setError("Username is required"); return; }
    setLoading(true);
    try {
      await axios.post(`${BASE}/auth/register`, { email, password, username: username.trim() });
      setSuccess("Account created! Check your email for the verification code.");
      setTimeout(() => navigate(`/verify?email=${encodeURIComponent(email)}`), 1800);
    } catch (err) { setError(err.response?.data?.detail || "Registration failed."); }
    finally { setLoading(false); }
  };

  return (
    <AuthCard icon={UserPlus} title="Create account" subtitle="Join BridgeBot to get started."
      footer={<>Already have an account? <Link to="/login" style={authLink}>Sign in</Link></>}>
      {error && <AuthAlert testId="register-error">{error}</AuthAlert>}
      {success && <AuthAlert tone="success" testId="register-success">{success}</AuthAlert>}
      <form onSubmit={handleSubmit}>
        <Field icon={Mail} label="Email" type="email" value={email} onChange={setEmail} testId="register-email"
          placeholder="you@example.com" autoComplete="email" gap="16px" />
        <Field icon={AtSign} label="Username" value={username} onChange={setUsername} testId="register-username"
          placeholder="Choose a unique username" autoComplete="username" gap="16px" />
        <Field icon={KeyRound} label="Password" type="password" value={password} onChange={setPassword} testId="register-password"
          placeholder="At least 6 characters" autoComplete="new-password" gap="16px" />
        <Field icon={ShieldCheck} label="Confirm password" type="password" value={confirm} onChange={setConfirm} testId="register-confirm"
          placeholder="Repeat your password" autoComplete="new-password" />
        <button data-testid="register-submit" type="submit" disabled={loading || !!success} style={{ ...authButton, opacity: loading ? 0.7 : 1 }}>
          {loading ? "Creating account…" : <>Create account <ArrowRight size={18} /></>}
        </button>
      </form>
    </AuthCard>
  );
}

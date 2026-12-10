import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import axios from "axios";
import { ArrowRight, KeyRound, LogIn, UserRound } from "lucide-react";
import { colors } from "@/theme";
import { AuthAlert, AuthCard, Field, authButton, authLink } from "@/components/AuthLayout";

const BASE = `/api`;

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
    <AuthCard icon={LogIn} title="Welcome back" subtitle="Sign in to your AI workspace."
      footer={<>Don't have an account? <Link to="/register" style={authLink}>Create one</Link></>}>
      {error && <AuthAlert testId="login-error">{error}</AuthAlert>}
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
        <button data-testid="login-submit" type="submit" disabled={loading} style={{ ...authButton, opacity: loading ? 0.7 : 1 }}>
          {loading ? "Signing in…" : <>Sign in <ArrowRight size={18} /></>}
        </button>
      </form>
    </AuthCard>
  );
}

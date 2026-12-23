import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowRight } from "lucide-react";
import AuthLayout from "../components/AuthLayout";
import PasswordInput from "../components/PasswordInput";
import ProviderButtons from "../components/ProviderButtons";
import { useAuth } from "../context/contexts";
import { OAUTH_ERRORS, safeNext } from "../lib/format";

export default function Login({ mode }) {
  const isSignup = mode === "signup";
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const nextQuery = params.get("next") ? `?next=${encodeURIComponent(next)}` : "";
  const navigate = useNavigate();
  const { login, signup } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(() => OAUTH_ERRORS[params.get("error")] || "");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (isSignup && password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    setBusy(true);
    try {
      if (isSignup) await signup(email.trim(), password, name.trim());
      else await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <h1>{isSignup ? "Create your account" : "Sign in"}</h1>
      <p className="auth-sub">{isSignup ? "Save projects and track your scores." : "Welcome back."}</p>

      <div className="auth-form">
        <ProviderButtons next={next} />
        <div className="divider">or</div>
      </div>

      <form className="auth-form" onSubmit={submit} style={{ marginTop: 14 }}>
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle />
            <span>{error}</span>
          </div>
        )}

        {isSignup && (
          <div className="field">
            <label className="label" htmlFor="name">Name</label>
            <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
        )}

        <div className="field">
          <label className="label" htmlFor="email">Email</label>
          <input
            id="email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </div>

        <div className="field">
          <div className="field-row">
            <label className="label" htmlFor="password">Password</label>
            {!isSignup && (
              <Link to="/forgot-password" className="auth-small-link">Forgot password?</Link>
            )}
          </div>
          <PasswordInput
            id="password"
            value={password}
            onChange={setPassword}
            autoComplete={isSignup ? "new-password" : "current-password"}
            placeholder={isSignup ? "At least 8 characters" : undefined}
          />
        </div>

        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" /> : isSignup ? "Create account" : "Sign in"}
        </button>
      </form>

      <p className="auth-footer">
        {isSignup ? "Already have an account? " : "New here? "}
        <Link className="auth-link" to={(isSignup ? "/login" : "/signup") + nextQuery}>
          {isSignup ? "Sign in" : "Create an account"}
        </Link>
      </p>

      <div className="auth-guest">
        <Link to="/editor">
          Continue without an account <ArrowRight />
        </Link>
      </div>
    </AuthLayout>
  );
}

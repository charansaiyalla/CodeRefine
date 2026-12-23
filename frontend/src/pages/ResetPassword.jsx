import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle } from "lucide-react";
import AuthLayout from "../components/AuthLayout";
import PasswordInput from "../components/PasswordInput";
import { useAuth, useToast } from "../context/contexts";
import { api } from "../services/api";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const { toast } = useToast();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(token ? "" : "This reset link is missing its token.");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Password must be at least 8 characters");
    if (password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    try {
      const { user } = await api.resetPassword(token, password);
      setUser(user);
      toast("Password updated", "success");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <h1>Choose a new password</h1>
      <p className="auth-sub">You'll be signed out on other devices.</p>
      <form className="auth-form" onSubmit={submit}>
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle />
            <span>{error}</span>
          </div>
        )}
        <div className="field">
          <label className="label" htmlFor="password">New password</label>
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="new-password" placeholder="At least 8 characters" />
        </div>
        <div className="field">
          <label className="label" htmlFor="confirm">Confirm password</label>
          <PasswordInput id="confirm" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
        <button className="btn btn-primary btn-block" disabled={busy || !token}>
          {busy ? <span className="spinner" /> : "Update password"}
        </button>
      </form>
      <p className="auth-footer">
        <Link to="/forgot-password" className="auth-small-link">Need a new link?</Link>
      </p>
    </AuthLayout>
  );
}

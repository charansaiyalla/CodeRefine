import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, MailCheck } from "lucide-react";
import AuthLayout from "../components/AuthLayout";
import { api } from "../services/api";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      {sent ? (
        <>
          <div className="empty-icon" style={{ marginBottom: 14 }}>
            <MailCheck />
          </div>
          <h1>Check your email</h1>
          <p className="auth-sub">
            If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in 30 minutes.
          </p>
        </>
      ) : (
        <>
          <h1>Reset password</h1>
          <p className="auth-sub">We'll email you a link.</p>
          <form className="auth-form" onSubmit={submit}>
            {error && (
              <div className="form-error" role="alert">
                <AlertCircle />
                <span>{error}</span>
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
            <button className="btn btn-primary btn-block" disabled={busy}>
              {busy ? <span className="spinner" /> : "Send reset link"}
            </button>
          </form>
        </>
      )}
      <p className="auth-footer">
        <Link to="/login" className="auth-small-link" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <ArrowLeft size={14} /> Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

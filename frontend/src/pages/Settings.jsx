import { useState } from "react";
import AppHeader from "../components/AppHeader";
import PasswordInput from "../components/PasswordInput";
import { GitHubIcon, GoogleIcon } from "../components/ProviderButtons";
import { useAuth, useToast } from "../context/contexts";
import { api } from "../services/api";
import "../styles/dashboard.css";

export default function Settings() {
  return (
    <>
      <AppHeader />
      <main className="page page-narrow">
        <div className="page-head">
          <div>
            <h1>Settings</h1>
          </div>
        </div>
        <ProfileSection />
        <PasswordSection />
        <ConnectionsSection />
      </main>
    </>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState(user.name || "");
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.updateProfile(name);
      setUser(res.user);
      toast("Profile saved", "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card settings-section">
      <h2>Profile</h2>
      <form className="settings-form" onSubmit={save}>
        <div className="field">
          <label className="label" htmlFor="s-name">Name</label>
          <input id="s-name" className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="s-email">Email</label>
          <input id="s-email" className="input" value={user.email} disabled />
        </div>
        <button className="btn btn-secondary" disabled={busy || !name.trim() || name === user.name}>
          {busy ? <span className="spinner" /> : "Save"}
        </button>
      </form>
    </section>
  );
}

function PasswordSection() {
  const { user, setUser } = useAuth();
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (e) => {
    e.preventDefault();
    setError("");
    if (next.length < 8) return setError("Password must be at least 8 characters");
    setBusy(true);
    try {
      const res = await api.changePassword(current, next);
      setUser(res.user);
      setCurrent("");
      setNext("");
      toast(user.has_password ? "Password changed" : "Password set", "success");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card settings-section">
      <h2>{user.has_password ? "Password" : "Set a password"}</h2>
      <p>
        {user.has_password
          ? "Changing it signs you out on other devices."
          : "Lets you sign in with your email as well."}
      </p>
      <form className="settings-form" onSubmit={save}>
        {error && <div className="form-error">{error}</div>}
        {user.has_password && (
          <div className="field">
            <label className="label" htmlFor="s-current">Current password</label>
            <PasswordInput id="s-current" value={current} onChange={setCurrent} autoComplete="current-password" />
          </div>
        )}
        <div className="field">
          <label className="label" htmlFor="s-new">New password</label>
          <PasswordInput id="s-new" value={next} onChange={setNext} autoComplete="new-password" placeholder="At least 8 characters" />
        </div>
        <button className="btn btn-secondary" disabled={busy || !next}>
          {busy ? <span className="spinner" /> : user.has_password ? "Change password" : "Set password"}
        </button>
      </form>
    </section>
  );
}

const PROVIDERS = [
  { id: "google", label: "Google", Icon: GoogleIcon },
  { id: "github", label: "GitHub", Icon: GitHubIcon },
];

function ConnectionsSection() {
  const { user, setUser, providers } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);

  const disconnect = async (id) => {
    setBusy(id);
    try {
      const res = await api.disconnectProvider(id);
      setUser(res.user);
      toast("Disconnected", "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card settings-section">
      <h2>Connected accounts</h2>
      <p>Sign in with any connected account.</p>
      {PROVIDERS.map(({ id, label, Icon }) => {
        const connected = user.providers.includes(id);
        return (
          <div key={id} className="connection">
            <Icon />
            <div>
              <div className="connection-name">{label}</div>
              <div className="connection-status">
                {connected ? "Connected" : providers[id] ? "Not connected" : "Not available on this server"}
              </div>
            </div>
            {connected ? (
              <button className="btn btn-secondary btn-sm" disabled={busy === id} onClick={() => disconnect(id)}>
                Disconnect
              </button>
            ) : (
              <button
                className="btn btn-secondary btn-sm"
                disabled={!providers[id]}
                onClick={() => {
                  window.location.href = api.oauthUrl(id, "/settings");
                }}
              >
                Connect
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

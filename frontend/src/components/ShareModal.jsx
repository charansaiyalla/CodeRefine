import { useState } from "react";
import { Copy, ExternalLink, Globe, Lock } from "lucide-react";
import Modal from "./Modal";
import { api } from "../services/api";
import { useToast } from "../context/contexts";
import { shareUrl } from "../lib/format";

export default function ShareModal({ project, onChange, onClose }) {
  const { toast } = useToast();
  const [token, setToken] = useState(project.share_token);
  const [busy, setBusy] = useState(false);

  const set = async (on) => {
    setBusy(true);
    try {
      if (on) {
        const { token: t } = await api.share(project.id);
        setToken(t);
        onChange(t);
      } else {
        await api.unshare(project.id);
        setToken(null);
        onChange(null);
      }
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    navigator.clipboard.writeText(shareUrl(token)).then(
      () => toast("Link copied", "success"),
      () => toast("Couldn't copy", "error")
    );

  return (
    <Modal title="Share" onClose={onClose}>
      <div className="share-row">
        <div className={`share-icon ${token ? "on" : ""}`}>{token ? <Globe /> : <Lock />}</div>
        <div className="share-text">
          <strong>{token ? "Anyone with the link" : "Only you"}</strong>
          <span>{token ? "Can view the files and their analysis. They can't edit." : "This project is private."}</span>
        </div>
        <label className="switch">
          <input type="checkbox" checked={!!token} disabled={busy} onChange={(e) => set(e.target.checked)} aria-label="Public link" />
          <span />
        </label>
      </div>
      {token && (
        <div className="share-link">
          <input className="input mono" readOnly value={shareUrl(token)} onFocus={(e) => e.target.select()} aria-label="Share link" />
          <button className="btn btn-secondary" onClick={copy}>
            <Copy /> Copy
          </button>
          <a className="icon-btn" href={shareUrl(token)} target="_blank" rel="noreferrer" aria-label="Open link">
            <ExternalLink />
          </a>
        </div>
      )}
    </Modal>
  );
}

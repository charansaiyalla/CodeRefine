import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FolderOpen, LogOut, Settings } from "lucide-react";
import { useAuth } from "../context/contexts";
import { initials } from "../lib/format";

export default function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.type === "keydown" ? e.key === "Escape" : !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const go = (path) => {
    setOpen(false);
    navigate(path);
  };

  return (
    <div className="menu-wrap" ref={ref}>
      <button className="avatar" onClick={() => setOpen((o) => !o)} aria-label="Account menu" aria-expanded={open}>
        {initials(user?.name, user?.email)}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-header">
            <strong>{user?.name}</strong>
            <span>{user?.email}</span>
          </div>
          <button className="menu-item" onClick={() => go("/dashboard")} role="menuitem">
            <FolderOpen /> Projects
          </button>
          <button className="menu-item" onClick={() => go("/settings")} role="menuitem">
            <Settings /> Settings
          </button>
          <button
            className="menu-item danger"
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              // Leave protected pages first, or their guard redirects to /login.
              navigate("/", { replace: true });
              await logout();
            }}
          >
            <LogOut /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

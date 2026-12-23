import { useEffect, useRef, useState } from "react";

/**
 * Small menu. `items` is [{label, icon: Icon, onClick, danger, disabled, hint}] or "sep".
 * `trigger` gets ({open, toggle}) and returns the button.
 */
export default function Dropdown({ trigger, items, align = "right" }) {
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

  return (
    <div className="menu-wrap" ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div className={`menu ${align === "left" ? "menu-left" : ""}`} role="menu">
          {items.map((item, i) =>
            item === "sep" ? (
              <div key={i} className="menu-sep" />
            ) : (
              <button
                key={item.label}
                role="menuitem"
                className={`menu-item ${item.danger ? "danger" : ""}`}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.icon && <item.icon />}
                <span>{item.label}</span>
                {item.hint && <kbd className="menu-hint">{item.hint}</kbd>}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

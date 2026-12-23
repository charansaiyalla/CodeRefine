import { Link } from "react-router-dom";
import { CodeXml } from "lucide-react";

export default function Logo({ to = "/" }) {
  return (
    <Link to={to} className="logo" aria-label="CodeRefine home">
      <span className="logo-mark">
        <CodeXml strokeWidth={2.4} />
      </span>
      CodeRefine
    </Link>
  );
}

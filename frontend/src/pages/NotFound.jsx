import { Link } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";

export default function NotFound() {
  return (
    <AuthLayout>
      <p className="mono faint" style={{ fontSize: 13 }}>404</p>
      <h1 style={{ marginTop: 6 }}>Page not found</h1>
      <p className="auth-sub">The page you're looking for doesn't exist.</p>
      <Link to="/" className="btn btn-secondary btn-block" style={{ marginTop: 20 }}>
        Go home
      </Link>
    </AuthLayout>
  );
}

import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/contexts";
import { safeNext } from "../lib/format";

function Loader() {
  return (
    <div className="page-loader">
      <div className="spinner" />
    </div>
  );
}

export function RequireAuth({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loader />;
  if (!isAuthenticated) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}

export function GuestOnly({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loader />;
  if (isAuthenticated) {
    const next = new URLSearchParams(location.search).get("next");
    return <Navigate to={safeNext(next)} replace />;
  }
  return children;
}

export function WaitForAuth({ children }) {
  const { loading } = useAuth();
  return loading ? <Loader /> : children;
}


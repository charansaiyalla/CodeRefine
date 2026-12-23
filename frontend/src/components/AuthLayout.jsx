import Logo from "./Logo";
import ThemeToggle from "./ThemeToggle";
import "../styles/auth.css";

export default function AuthLayout({ children }) {
  return (
    <div className="auth-page">
      <div className="auth-top">
        <Logo />
        <ThemeToggle />
      </div>
      <main className="auth-main">
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}

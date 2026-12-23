import { Link } from "react-router-dom";
import { ArrowRight, Gauge, ShieldAlert, Sparkles } from "lucide-react";
import Logo from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import ScoreRing from "../components/ScoreRing";
import { useAuth } from "../context/contexts";
import "../styles/landing.css";

const PREVIEW_LINES = [
  ["def", " two_sum(nums, target):"],
  ["", "    for i in range(len(nums)):"],
  ["", "        for j in range(i + 1, len(nums)):", "warn"],
  ["", "            if nums[i] + nums[j] == target:"],
  ["", "                return [i, j]"],
  ["", "    return []"],
];

const FEATURES = [
  { icon: Gauge, title: "Complexity", text: "Time and space in Big-O." },
  { icon: ShieldAlert, title: "Issues", text: "Bugs and security risks, pinned to the line." },
  { icon: Sparkles, title: "Rewrite", text: "A cleaner version, shown as a diff." },
];

export default function Landing() {
  const { isAuthenticated } = useAuth();

  return (
    <div className="landing">
      <header className="landing-nav">
        <Logo />
        <div className="landing-nav-right">
          <ThemeToggle />
          {isAuthenticated ? (
            <Link to="/dashboard" className="btn btn-secondary btn-sm">Dashboard</Link>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link>
              <Link to="/signup" className="btn btn-secondary btn-sm">Sign up</Link>
            </>
          )}
        </div>
      </header>

      <main>
        <section className="hero">
          <span className="badge">Python · JavaScript · TypeScript · Java · C++ · C · SQL</span>
          <h1>
            Review your code
            <br />
            <span className="hero-accent">before anyone else does.</span>
          </h1>
          <p className="hero-sub">Paste code, get a score, fix what matters.</p>
          <div className="hero-cta">
            <Link to="/editor" className="btn btn-primary btn-lg">
              Open the editor <ArrowRight />
            </Link>
            {!isAuthenticated && (
              <Link to="/signup" className="btn btn-secondary btn-lg">Create account</Link>
            )}
          </div>
          <p className="hero-note">No sign-up needed to try it.</p>
        </section>

        <section className="preview" aria-hidden="true">
          <div className="preview-window">
            <div className="preview-bar">
              <span /> <span /> <span />
              <em>two_sum.py</em>
            </div>
            <div className="preview-body">
              <pre className="preview-code">
                {PREVIEW_LINES.map(([kw, rest, flag], i) => (
                  <div key={i} className={`preview-line ${flag ? "flagged" : ""}`}>
                    <span className="ln">{i + 1}</span>
                    <span>
                      {kw && <b>{kw}</b>}
                      {rest}
                    </span>
                  </div>
                ))}
              </pre>
              <div className="preview-panel">
                <div className="preview-score">
                  <ScoreRing score={72} size={64} stroke={6} />
                  <div>
                    <strong>Good</strong>
                    <span>Quality score</span>
                  </div>
                </div>
                <div className="preview-metric">
                  <span>Time</span>
                  <code>O(n²) → O(n)</code>
                </div>
                <div className="preview-issue">
                  <i className="dot dot-warn" />
                  <span>Nested loop over the same list</span>
                  <em>L3</em>
                </div>
                <div className="preview-issue">
                  <i className="dot dot-info" />
                  <span>Use a dict for O(1) lookups</span>
                  <em>L2</em>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="features">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="feature">
              <Icon />
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} CodeRefine</span>
        <Link to="/editor">Editor</Link>
      </footer>
    </div>
  );
}

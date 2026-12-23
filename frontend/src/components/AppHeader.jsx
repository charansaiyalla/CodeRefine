import { NavLink } from "react-router-dom";
import Logo from "./Logo";
import ThemeToggle from "./ThemeToggle";
import UserMenu from "./UserMenu";

export default function AppHeader() {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="app-header-left">
          <Logo to="/dashboard" />
          <nav className="app-nav">
            <NavLink to="/dashboard">Projects</NavLink>
            <NavLink to="/editor">Editor</NavLink>
            <NavLink to="/settings">Settings</NavLink>
          </nav>
        </div>
        <div className="app-header-right">
          <ThemeToggle />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}

import { createContext, useContext } from "react";

export const AuthContext = createContext(null);
export const ToastContext = createContext(null);
export const ThemeContext = createContext(null);

function use(ctx, name) {
  const value = useContext(ctx);
  if (!value) throw new Error(`${name} must be used inside its provider`);
  return value;
}

export const useAuth = () => use(AuthContext, "useAuth");
export const useToast = () => use(ToastContext, "useToast");
export const useTheme = () => use(ThemeContext, "useTheme");

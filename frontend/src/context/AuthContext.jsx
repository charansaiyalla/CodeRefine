import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../services/api";
import { AuthContext } from "./contexts";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState({ google: false, github: false });

  useEffect(() => {
    let alive = true;
    Promise.allSettled([api.me(), api.providers()]).then(([me, prov]) => {
      if (!alive) return;
      if (me.status === "fulfilled") setUser(me.value.user);
      if (prov.status === "fulfilled") setProviders(prov.value);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const { user } = await api.login(email, password);
    setUser(user);
    return user;
  }, []);

  const signup = useCallback(async (email, password, name) => {
    const { user } = await api.signup(email, password, name);
    setUser(user);
    return user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, setUser, loading, providers, isAuthenticated: !!user, login, signup, logout }),
    [user, loading, providers, login, signup, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

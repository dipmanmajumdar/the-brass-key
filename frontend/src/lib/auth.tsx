"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, tokenStore } from "./api";
import type { User } from "./types";

type AuthState = {
  user: User | null;
  permissions: string[];
  loading: boolean;
  isStaff: boolean;
  can: (...perms: string[]) => boolean;
  login: (identifier: string, password: string) => Promise<User>;
  register: (data: Record<string, unknown>) => Promise<User>;
  logout: () => void;
  refresh: () => Promise<void>;
  setUser: (u: User) => void;
};

const AuthContext = createContext<AuthState | null>(null);
type AuthResponse = { token: string; user: User; permissions: string[] };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setUser(null);
      setPermissions([]);
      setLoading(false);
      return;
    }
    try {
      const me = await api<{ user: User; permissions: string[] }>("/auth/me");
      setUser(me.user);
      setPermissions(me.permissions);
    } catch {
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const me = tokenStore.get() ? await api<{ user: User; permissions: string[] }>("/auth/me").catch(() => null) : await Promise.resolve(null);
      if (cancelled) return;
      setUser(me?.user ?? null);
      setPermissions(me?.permissions ?? []);
      setLoading(false);
    })();
    const onLogout = () => {
      setUser(null);
      setPermissions([]);
    };
    window.addEventListener("brasskey:logout", onLogout);
    return () => {
      cancelled = true;
      window.removeEventListener("brasskey:logout", onLogout);
    };
  }, []);

  const accept = (res: AuthResponse) => {
    tokenStore.set(res.token);
    setUser(res.user);
    setPermissions(res.permissions);
    return res.user;
  };

  const value = useMemo<AuthState>(
    () => ({
      user,
      permissions,
      loading,
      isStaff: !!user && user.role !== "GUEST",
      can: (...perms) => perms.some((p) => permissions.includes(p)),
      login: async (identifier, password) => accept(await api<AuthResponse>("/auth/login", { body: { identifier, password } })),
      register: async (data) => accept(await api<AuthResponse>("/auth/register", { body: data })),
      logout: () => {
        tokenStore.clear();
        setUser(null);
        setPermissions([]);
      },
      refresh,
      setUser,
    }),
    [user, permissions, loading, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

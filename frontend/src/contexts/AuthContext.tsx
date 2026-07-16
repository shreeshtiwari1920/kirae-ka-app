import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, saveToken, clearToken } from '../api/client';

export type User = {
  user_id: string;
  phone: string;
  name: string;
  role?: 'owner' | 'tenant' | null;
  linked_tenant_id?: string | null;
  linked_owner_id?: string | null;
  upi_vpa?: string | null;
};

type AuthCtx = {
  user: User | null;
  loading: boolean;
  loginWithFirebaseIdToken: (idToken: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setRole: (role: 'owner' | 'tenant') => Promise<void>;
  updateProfile: (p: { name?: string; upi_vpa?: string }) => Promise<void>;
};

const AuthContext = createContext<AuthCtx | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const t = await getToken();
      if (!t) { setUser(null); return; }
      const res = await api('/auth/me');
      setUser(res.user);
    } catch {
      await clearToken();
      setUser(null);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try { await refreshUser(); } finally { setLoading(false); }
    })();
  }, [refreshUser]);

  const loginWithFirebaseIdToken = useCallback(async (idToken: string) => {
    const res = await api('/auth/firebase', {
      method: 'POST',
      body: { id_token: idToken },
      auth: false,
    });
    await saveToken(res.session_token);
    setUser(res.user);
  }, []);

  const logout = useCallback(async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch {}
    await clearToken();
    setUser(null);
  }, []);

  const setRole = useCallback(async (role: 'owner' | 'tenant') => {
    const res = await api('/auth/set-role', { method: 'POST', body: { role } });
    setUser(res.user);
  }, []);

  const updateProfile = useCallback(async (p: { name?: string; upi_vpa?: string }) => {
    const res = await api('/auth/profile', { method: 'PATCH', body: p });
    setUser(res.user);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, loading, loginWithFirebaseIdToken, logout, refreshUser, setRole, updateProfile }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth outside provider');
  return c;
};

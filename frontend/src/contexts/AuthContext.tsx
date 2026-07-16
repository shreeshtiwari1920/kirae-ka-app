import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { api, getToken, saveToken, clearToken } from '../api/client';

export type User = {
  user_id: string;
  email: string;
  name: string;
  picture?: string | null;
  role?: 'owner' | 'tenant' | null;
  linked_tenant_id?: string | null;
  linked_owner_id?: string | null;
  upi_vpa?: string | null;
};

type AuthCtx = {
  user: User | null;
  loading: boolean;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setRole: (role: 'owner' | 'tenant') => Promise<void>;
  updateProfile: (p: { name?: string; upi_vpa?: string }) => Promise<void>;
};

const AuthContext = createContext<AuthCtx | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const processSessionId = useCallback(async (sessionId: string) => {
    const res = await api('/auth/session', {
      method: 'POST',
      body: { session_id: sessionId },
      auth: false,
    });
    await saveToken(res.session_token);
    setUser(res.user);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const t = await getToken();
      if (!t) {
        setUser(null);
        return;
      }
      const res = await api('/auth/me');
      setUser(res.user);
    } catch {
      await clearToken();
      setUser(null);
    }
  }, []);

  // Initial mount: web checks URL fragment; mobile checks cold-start deep link
  useEffect(() => {
    (async () => {
      try {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          const hash = window.location.hash || '';
          const search = window.location.search || '';
          const m = hash.match(/session_id=([^&]+)/) || search.match(/session_id=([^&]+)/);
          if (m) {
            await processSessionId(decodeURIComponent(m[1]));
            window.history.replaceState(null, '', window.location.pathname);
            setLoading(false);
            return;
          }
        } else {
          const initial = await Linking.getInitialURL();
          if (initial) {
            const m = initial.match(/session_id=([^&]+)/);
            if (m) {
              await processSessionId(decodeURIComponent(m[1]));
              setLoading(false);
              return;
            }
          }
        }
        await refreshUser();
      } catch (e) {
        console.warn('auth init err', e);
      } finally {
        setLoading(false);
      }
    })();
  }, [processSessionId, refreshUser]);

  const loginWithGoogle = useCallback(async () => {
    const redirectUrl =
      Platform.OS === 'web' && typeof window !== 'undefined'
        ? window.location.origin + '/'
        : Linking.createURL('');
    const authUrl = `https://auth.emergentagent.com/?redirect=${encodeURIComponent(redirectUrl)}`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') window.location.href = authUrl;
      return;
    }
    const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUrl);
    if (result.type === 'success' && result.url) {
      const m = result.url.match(/session_id=([^&]+)/);
      if (m) await processSessionId(decodeURIComponent(m[1]));
    }
  }, [processSessionId]);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {}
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
    <AuthContext.Provider value={{ user, loading, loginWithGoogle, logout, refreshUser, setRole, updateProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth outside provider');
  return c;
};

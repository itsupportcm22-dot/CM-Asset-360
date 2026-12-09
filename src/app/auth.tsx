import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, isDemo } from '../lib/supabase';
import { demoUser } from '../services/demo';
import type { Grant } from '../types/domain';
import { audit } from '../services/data';

export type AuthUser = { id: string; email?: string; name?: string };

const AuthContext = createContext<{
  user: AuthUser | null;
  loading: boolean;
  grants: Grant[];
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
}>({
  user: null,
  loading: true,
  grants: [],
  login: async () => {},
  logout: async () => {},
  refreshPermissions: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [grants, setGrants] = useState<Grant[]>([]);
  const currentUserIdRef = useRef<string | null>(null);
  const initializedRef = useRef(false);

  const loadUserMeta = useCallback(
    async (u: AuthUser): Promise<{ name?: string; grants: Grant[]; grantsOk: boolean }> => {
      if (!supabase) return { name: u.name, grants: [{ module: '*', action: 'manage' }], grantsOk: true };
      const [permRes, profileRes] = await Promise.all([
        supabase.rpc('my_permissions'),
        supabase.from('profiles').select('name').eq('id', u.id).maybeSingle(),
      ]);
      return {
        name: profileRes.data?.name ? String(profileRes.data.name) : u.name,
        grants: permRes.error ? [] : ((permRes.data ?? []) as Grant[]),
        grantsOk: !permRes.error,
      };
    },
    [],
  );

  const refreshPermissions = useCallback(async () => {
    if (!supabase || !currentUserIdRef.current) return;
    const { data, error } = await supabase.rpc('my_permissions');
    if (!error) setGrants((data ?? []) as Grant[]);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let active = true;

    const applySession = async (rawUser: { id: string; email?: string } | null) => {
      if (!active) return;
      const prevId = currentUserIdRef.current;
      const nextId = rawUser?.id ?? null;
      const isSameUser = initializedRef.current && nextId !== null && nextId === prevId;

      // Clear cached query data whenever switching accounts or signing out so shared PCs never leak data.
      if (prevId && prevId !== nextId) {
        queryClient.clear();
      }

      // Never unmount the active UI (wiping unsaved forms) during background token refreshes.
      if (!initializedRef.current) {
        setLoading(true);
      }

      currentUserIdRef.current = nextId;

      try {
        if (!rawUser) {
          setUser(null);
          setGrants([]);
          initializedRef.current = true;
          return;
        }

        const meta = await loadUserMeta(rawUser);
        if (!active) return;

        if (isSameUser) {
          setUser((prev) => ({ ...prev, ...rawUser, name: meta.name ?? prev?.name }));
          // Apply updated grants even when empty (e.g. role revocation), skipping only on transient RPC failure.
          if (meta.grantsOk) setGrants(meta.grants);
          return;
        }

        setUser({ id: rawUser.id, email: rawUser.email, name: meta.name });
        setGrants(meta.grants);
        initializedRef.current = true;
      } catch (err) {
        console.error('[CM Asset 360] Failed to synchronize session:', err);
        initializedRef.current = true;
      } finally {
        if (active && !isSameUser) setLoading(false);
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => applySession(data.session?.user ?? null))
      .catch((err) => {
        console.error('[CM Asset 360] Failed to read initial auth session:', err);
        initializedRef.current = true;
        if (active) setLoading(false);
      });

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // Initial session is already handled by getSession() above; skip duplicate fetch.
      if (event === 'INITIAL_SESSION' && initializedRef.current) return;
      setTimeout(() => void applySession(session?.user ?? null), 0);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [loadUserMeta, queryClient]);

  const login = async (email: string, password: string) => {
    if (isDemo) {
      await audit('auth', 'LOGIN').catch(() => {});
      currentUserIdRef.current = demoUser;
      initializedRef.current = true;
      setUser({ id: demoUser, email: 'demo@example.test', name: 'ผู้ดูแลระบบทดลอง' });
      setGrants([{ module: '*', action: 'manage' }]);
      return;
    }
    const { error } = await supabase!.auth.signInWithPassword({ email, password });
    if (error) throw new Error('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบอีเมลและรหัสผ่าน');
    void audit('auth', 'LOGIN').catch(() => {});
  };

  const logout = async () => {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) throw new Error('ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง');
    }
    currentUserIdRef.current = null;
    queryClient.clear();
    setUser(null);
    setGrants([]);
  };

  return (
    <AuthContext.Provider value={{ user, loading, grants, login, logout, refreshPermissions }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

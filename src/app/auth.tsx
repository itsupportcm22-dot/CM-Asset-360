import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase, isDemo } from '../lib/supabase';
import { demoUser } from '../services/demo';
import type { Grant } from '../types/domain';
import { audit } from '../services/data';
const AuthContext = createContext<{
  user: { id: string; email?: string } | null;
  loading: boolean;
  grants: Grant[];
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}>({ user: null, loading: true, grants: [], login: async () => {}, logout: async () => {} });
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<{ id: string; email?: string } | null>(null),
    [loading, setLoading] = useState(true),
    [grants, setGrants] = useState<Grant[]>([]);
  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let active = true;
    const update = async (u: { id: string; email?: string } | null) => {
      if (!active) return;
      setLoading(true);
      setUser(u);
      setGrants([]);
      if (u) {
        const { data, error } = await supabase!.rpc('my_permissions');
        if (active && !error) setGrants((data ?? []) as Grant[]);
      }
      if (active) setLoading(false);
    };
    void supabase.auth.getSession().then(({ data }) => update(data.session?.user ?? null));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => void update(session?.user ?? null), 0);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);
  const login = async (email: string, password: string) => {
    if (isDemo) {
      setUser({ id: demoUser, email: 'demo@example.test' });
      setGrants([{ module: '*', action: 'manage' }]);
      await audit('auth', 'LOGIN');
      return;
    }
    const { error } = await supabase!.auth.signInWithPassword({ email, password });
    if (error) throw new Error('Unable to sign in. Check your email and password.');
    await audit('auth', 'LOGIN');
  };
  const logout = async () => {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) throw new Error('Sign out failed. Please retry.');
    }
    setUser(null);
    setGrants([]);
  };
  return (
    <AuthContext.Provider value={{ user, loading, grants, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
export const useAuth = () => useContext(AuthContext);

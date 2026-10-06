import { useState } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
import { Boxes, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../app/auth';
import { supabase, isDemo, configurationError } from '../lib/supabase';
import { theme } from '../lib/theme';
export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const reset = location.pathname === '/reset-password';
  const [forgot, setForgot] = useState(false),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false);
  if (user && !reset) return <Navigate to="/dashboard" replace />;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (reset) {
        if (!supabase) throw new Error('Password reset requires Supabase.');
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw new Error('The reset link may have expired. Request a new link.');
        toast.success('Password updated');
        navigate('/dashboard');
      } else if (forgot) {
        const { error } = await supabase!.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + '/reset-password',
        });
        if (error) throw new Error('Unable to send reset email.');
        toast.success('If this account exists, a reset link has been sent.');
      } else await login(email, password);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <section className="login-story">
        <Boxes size={40} />
        <h1>
          Every asset.
          <br />A clearer picture.
        </h1>
        <p>One workspace for your equipment, people, and maintenance operations.</p>
        <div className="login-caption">
          CM / OPERATIONS PLATFORM <span>360° visibility</span>
        </div>
      </section>
      <section className="login-form">
        <div className="brand">
          <Boxes />
          <strong>{theme.name}</strong>
        </div>
        <h2>{reset ? 'Set a new password' : forgot ? 'Recover your account' : 'Welcome back'}</h2>
        <p className="muted">{theme.subtitle}</p>
        {configurationError && <p role="alert">{configurationError}</p>}
        {isDemo && (
          <p className="demo-note">
            DEMO MODE · Explore fictional data. Changes are held in memory and reset when you
            reload.
          </p>
        )}
        <form onSubmit={submit}>
          {!isDemo && !reset && (
            <label>
              Email address
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </label>
          )}
          {((!isDemo && !forgot) || reset) && (
            <label>
              Password
              <input
                type="password"
                minLength={8}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={reset ? 'new-password' : 'current-password'}
              />
            </label>
          )}
          <button className="primary" disabled={busy || !!configurationError}>
            {busy
              ? 'Please wait…'
              : isDemo
                ? 'Enter demo workspace'
                : reset
                  ? 'Update password'
                  : forgot
                    ? 'Send reset link'
                    : 'Sign in'}
            <ArrowRight size={17} />
          </button>
        </form>
        {!isDemo && !reset && (
          <button className="text-button" onClick={() => setForgot(!forgot)}>
            {forgot ? 'Back to sign in' : 'Forgot your password?'}
          </button>
        )}
        <small>Internal workspace · Authorized personnel only</small>
      </section>
    </div>
  );
}

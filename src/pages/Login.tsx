import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Monitor, QrCode, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../app/auth';
import { supabase, isDemo, configurationError } from '../lib/supabase';
import { theme } from '../lib/theme';
import { AppearanceMenu, ThemeToggle } from '../app/color-theme';

function safeReturnPath(state: unknown): string {
  const from =
    typeof state === 'object' && state && 'from' in state
      ? String((state as { from?: unknown }).from ?? '')
      : '';
  return from.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/dashboard';
}

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const reset = location.pathname === '/reset-password';
  const [forgot, setForgot] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const destination = safeReturnPath(location.state);
  if (user && !reset) return <Navigate to={destination} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (reset) {
        if (!supabase) throw new Error('ต้องเชื่อมต่อ Supabase ก่อนตั้งรหัสผ่านใหม่');
        if (password.length < 8) throw new Error('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
        if (password !== confirmPassword) throw new Error('รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน');
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw new Error('ลิงก์ตั้งรหัสผ่านใหม่อาจหมดอายุ กรุณาขอลิงก์ใหม่');
        toast.success('เปลี่ยนรหัสผ่านแล้ว');
        navigate('/dashboard', { replace: true });
      } else if (forgot) {
        const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin + '/reset-password',
        });
        if (error) throw new Error('ส่งอีเมลตั้งรหัสผ่านใหม่ไม่สำเร็จ');
        setForgotSent(true);
        setCooldown(60);
        toast.success('หากมีบัญชีนี้ในระบบ ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ให้ทางอีเมล');
      } else {
        await login(email, password);
        navigate(destination, { replace: true });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login-theme-toggle">
        <AppearanceMenu showSidebarToggle={false} />
        <ThemeToggle showLabel />
      </div>
      <section className="login-story">
        <div className="login-story-top">
          <img src={theme.logo} alt={theme.name} className="login-hero-logo" />
          <h1>
            ทุกทรัพย์สิน
            <br />
            เห็นภาพชัดเจนขึ้น
          </h1>
          <p>จัดการอุปกรณ์ งานซ่อมบำรุง คลังอะไหล่ และเครือข่ายไอทีในพื้นที่เดียว</p>
        </div>

        {/* Live Product UI Glimpse — cropped cleanly at lower edge per software hero craft */}
        <div className="login-ui-frame" role="img" aria-label="ตัวอย่างหน้าจอระบบจัดการทรัพย์สินและมอนิเตอร์">
          <div className="login-ui-bar">
            <span className="login-ui-title">ทะเบียนทรัพย์สินและมอนิเตอร์ LAN</span>
            <span className="login-ui-pill">
              <i className="login-ui-dot" /> ออนไลน์ 98%
            </span>
          </div>
          <div className="login-ui-stats">
            <div>
              <span>ทรัพย์สินใช้งาน</span>
              <strong>342</strong>
            </div>
            <div>
              <span>ใบงานซ่อมค้าง</span>
              <strong>4</strong>
            </div>
            <div>
              <span>แผน PM ตรงเวลา</span>
              <strong>96%</strong>
            </div>
          </div>
          <div className="login-ui-rows">
            <div className="login-ui-row">
              <Monitor size={14} />
              <div className="login-ui-row-main">
                <b>SRV-COLD-01</b>
                <span>192.168.0.10 · ห้องเซิร์ฟเวอร์</span>
              </div>
              <span className="login-ui-tag ok">2 ms</span>
            </div>
            <div className="login-ui-row">
              <QrCode size={14} />
              <div className="login-ui-row-main">
                <b>AST-000128 · เครื่องชั่งสายพาน #3</b>
                <span>ฝ่ายผลิต · ตรวจนับล่าสุดตรงตำแหน่ง</span>
              </div>
              <span className="login-ui-tag">ใช้งานอยู่</span>
            </div>
            <div className="login-ui-row">
              <Wrench size={14} />
              <div className="login-ui-row-main">
                <b>WO-2026-0041 · บำรุงรักษาคอมเพรสเซอร์</b>
                <span>SLA อยู่ในกำหนด · ช่างเทคนิค</span>
              </div>
              <span className="login-ui-tag warn">กำลังซ่อม</span>
            </div>
          </div>
        </div>

        <div className="login-caption">
          CM Asset 360 <span>ระบบปฏิบัติการทรัพย์สินและซ่อมบำรุง</span>
        </div>
      </section>
      <section className="login-form">
        <div className="brand">
          <img src={theme.logo} alt={theme.name} className="login-form-logo" />
          <strong>{theme.name}</strong>
        </div>
        <h2>{reset ? 'ตั้งรหัสผ่านใหม่' : forgot ? 'กู้คืนบัญชี' : 'ยินดีต้อนรับ'}</h2>
        <p className="muted">{theme.subtitle}</p>
        {configurationError && <p role="alert">{configurationError}</p>}
        {isDemo && (
          <p className="demo-note">
            ทดลองบนเครื่อง · เริ่มด้วยข้อมูลตัวอย่าง ข้อมูลและไฟล์แนบจะบันทึกในเบราว์เซอร์นี้
          </p>
        )}
        {forgot && forgotSent && (
          <p className="notice" role="status">
            ส่งคำขอตั้งรหัสผ่านใหม่ไปยัง <strong>{email}</strong> แล้ว กรุณาตรวจสอบกล่องจดหมายหรืออีเมลขยะ (Spam)
          </p>
        )}
        <form onSubmit={submit}>
          {!isDemo && !reset && (
            <label>
              ที่อยู่อีเมล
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
              {reset ? 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)' : 'รหัสผ่าน'}
              <div className="password-field">
                <input
                  type={showPassword ? 'text' : 'password'}
                  minLength={reset ? 8 : undefined}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={reset ? 'new-password' : 'current-password'}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
          )}
          {reset && (
            <label>
              ยืนยันรหัสผ่านใหม่
              <input
                type={showPassword ? 'text' : 'password'}
                minLength={8}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          )}
          <button
            className="primary"
            disabled={busy || !!configurationError || (forgot && cooldown > 0)}
          >
            {busy
              ? 'กรุณารอสักครู่…'
              : isDemo
                ? 'เข้าสู่ระบบทดลอง'
                : reset
                  ? 'เปลี่ยนรหัสผ่าน'
                  : forgot
                    ? cooldown > 0
                      ? `ส่งลิงก์อีกครั้งได้ใน ${cooldown} วินาที`
                      : 'ส่งลิงก์ตั้งรหัสผ่านใหม่'
                    : 'เข้าสู่ระบบ'}
            <ArrowRight size={17} className="m-arrow" />
          </button>
        </form>
        {!isDemo && !reset && (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              setForgot(!forgot);
              setForgotSent(false);
            }}
          >
            {forgot ? 'กลับไปเข้าสู่ระบบ' : 'ลืมรหัสผ่าน?'}
          </button>
        )}
        {reset && (
          <Link className="text-button" to="/login">
            กลับไปหน้าเข้าสู่ระบบ
          </Link>
        )}
        <small>ระบบภายในองค์กร · สำหรับผู้ได้รับสิทธิ์เท่านั้น</small>
      </section>
    </div>
  );
}

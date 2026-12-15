import { useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Mail, RefreshCw, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, Modal } from './ui';
import {
  createRealUser,
  generateSecurePassword,
  resetUserPassword,
} from '../services/admin-users';
import { copyText as safeCopyText } from '../lib/clipboard';
import { t } from '../lib/locale';
import type { Row } from '../types/domain';

type CreateUserModalProps = {
  roles: Row[];
  rolesLoading: boolean;
  rolesError: boolean;
  onRetryRoles: () => void;
  onCreated: () => void;
  onClose: () => void;
};

export function CreateUserModal({
  roles,
  rolesLoading,
  rolesError,
  onRetryRoles,
  onCreated,
  onClose,
}: CreateUserModalProps) {
  const [mode, setMode] = useState<'password' | 'invite'>('password');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [password, setPassword] = useState(() => generateSecurePassword(12));
  const [showPassword, setShowPassword] = useState(true);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [createdSummary, setCreatedSummary] = useState<{
    name: string;
    email: string;
    password?: string;
    mode: 'password' | 'invite';
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) {
      toast.error('กรุณาระบุชื่อ-นามสกุล');
      return;
    }
    if (!cleanEmail) {
      toast.error('กรุณาระบุอีเมล');
      return;
    }
    if (mode === 'password' && password.length < 8) {
      toast.error('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }

    setBusy(true);
    try {
      const user = await createRealUser({
        name: cleanName,
        email: cleanEmail,
        employee_code: employeeCode.trim() || undefined,
        mode,
        password: mode === 'password' ? password : undefined,
        role_ids: selectedRoles,
      });
      onCreated();
      toast.success(
        mode === 'invite'
          ? `ส่งอีเมลเชิญไปยัง ${user.email} แล้ว`
          : `สร้างบัญชีผู้ใช้ ${user.email} พร้อมใช้งานแล้ว`,
      );
      setCreatedSummary({
        name: user.name,
        email: user.email,
        password: mode === 'password' ? password : undefined,
        mode,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'สร้างบัญชีผู้ใช้งานไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function copyCredentials() {
    if (!createdSummary) return;
    const lines = [
      `บัญชีเข้าใช้งานระบบ CM Asset 360`,
      `ลิงก์เข้าสู่ระบบ: ${window.location.origin}/login`,
      `ชื่อผู้ใช้งาน: ${createdSummary.name}`,
      `อีเมล: ${createdSummary.email}`,
      ...(createdSummary.password
        ? [`รหัสผ่านเริ่มต้น: ${createdSummary.password}`]
        : ['วิธีเข้าใช้งาน: กรุณาเปิดอีเมลเพื่อตั้งรหัสผ่านจากลิงก์คำเชิญ']),
    ];
    const ok = await safeCopyText(lines.join('\n'));
    if (ok) {
      setCopied(true);
      toast.success('คัดลอกข้อมูลเข้าสู่ระบบแล้ว');
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('ไม่สามารถคัดลอกได้ กรุณาคัดลอกด้วยตนเอง');
    }
  }

  function resetFormForNext() {
    setCreatedSummary(null);
    setName('');
    setEmail('');
    setEmployeeCode('');
    setPassword(generateSecurePassword(12));
    setSelectedRoles([]);
    setCopied(false);
  }

  return (
    <Modal title="เพิ่มผู้ใช้งานใหม่" onClose={onClose} busy={busy}>
      {createdSummary ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="notice" style={{ margin: 0 }}>
            {createdSummary.mode === 'invite'
              ? `สร้างบัญชีและส่งลิงก์เชิญไปยัง ${createdSummary.email} เรียบร้อยแล้ว`
              : `สร้างบัญชีผู้ใช้งานเรียบร้อยแล้ว สามารถเข้าสู่ระบบได้ทันทีด้วยข้อมูลด้านล่าง`}
          </p>
          <div className="panel padded" style={{ display: 'grid', gap: 8 }}>
            <div>
              <span className="muted">ชื่อ-นามสกุล: </span>
              <strong>{createdSummary.name}</strong>
            </div>
            <div>
              <span className="muted">อีเมลเข้าสู่ระบบ: </span>
              <code>{createdSummary.email}</code>
            </div>
            {createdSummary.password && (
              <div>
                <span className="muted">รหัสผ่านเริ่มต้น: </span>
                <code>{createdSummary.password}</code>
              </div>
            )}
            <div>
              <span className="muted">ลิงก์เข้าสู่ระบบ: </span>
              <code>{window.location.origin}/login</code>
            </div>
          </div>
          <div className="form-actions">
            <button type="button" onClick={() => void copyCredentials()}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'คัดลอกแล้ว' : 'คัดลอกข้อมูลส่งให้พนักงาน'}
            </button>
            <button type="button" onClick={resetFormForNext}>
              <UserPlus size={15} />
              เพิ่มผู้ใช้คนถัดไป
            </button>
            <button type="button" className="primary" onClick={onClose}>
              เสร็จสิ้น
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: 14 }}>
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className={mode === 'password' ? 'primary' : undefined}
              disabled={busy}
              onClick={() => setMode('password')}
            >
              <KeyRound size={15} />
              ตั้งรหัสผ่านให้ทันที (แนะนำ)
            </button>
            <button
              type="button"
              className={mode === 'invite' ? 'primary' : undefined}
              disabled={busy}
              onClick={() => setMode('invite')}
            >
              <Mail size={15} />
              ส่งลิงก์เชิญทางอีเมล
            </button>
          </div>

          <div className="form-grid">
            <label>
              <span>
                ชื่อ-นามสกุล <span className="required">*</span>
              </span>
              <input
                type="text"
                required
                maxLength={120}
                placeholder="เช่น สมชาย ใจดี"
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              <span>
                อีเมลเข้าสู่ระบบ <span className="required">*</span>
              </span>
              <input
                type="email"
                required
                maxLength={254}
                placeholder="name@company.com"
                value={email}
                disabled={busy}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label>
              <span>รหัสพนักงาน</span>
              <input
                type="text"
                maxLength={60}
                placeholder="เช่น EMP-001 (ไม่บังคับ)"
                value={employeeCode}
                disabled={busy}
                onChange={(e) => setEmployeeCode(e.target.value)}
              />
            </label>
            {mode === 'password' && (
              <label>
                <span>
                  รหัสผ่านเริ่มต้น (อย่างน้อย 8 ตัวอักษร) <span className="required">*</span>
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                  <div className="password-field" style={{ flex: 1, marginTop: 0 }}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={128}
                      value={password}
                      disabled={busy}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label="สุ่มรหัสผ่านใหม่"
                    title="สุ่มรหัสผ่านใหม่"
                    disabled={busy}
                    onClick={() => setPassword(generateSecurePassword(12))}
                  >
                    <RefreshCw size={15} />
                    สุ่ม
                  </button>
                </div>
              </label>
            )}
          </div>

          <fieldset className="panel padded" style={{ margin: 0 }}>
            <legend>บทบาทของผู้ใช้</legend>
            <p className="muted" style={{ marginTop: 0 }}>
              เลือกได้หลายบทบาท (หากไม่เลือก ระบบจะกำหนดบทบาทเริ่มต้นเป็น &ldquo;ผู้แจ้งซ่อม&rdquo;)
            </p>
            {rolesLoading && <p className="muted">กำลังโหลดรายการบทบาท…</p>}
            {rolesError && <ErrorState retry={onRetryRoles} />}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                gap: '6px 14px',
              }}
            >
              {roles.map((role) => (
                <label className="check-row" key={role.id}>
                  <input
                    type="checkbox"
                    checked={selectedRoles.includes(role.id)}
                    disabled={busy}
                    onChange={(event) =>
                      setSelectedRoles((current) =>
                        event.target.checked
                          ? [...current, role.id]
                          : current.filter((roleId) => roleId !== role.id),
                      )
                    }
                  />
                  {t(String(role.name))}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="form-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="primary" disabled={busy || rolesLoading || rolesError}>
              <UserPlus size={15} />
              {busy
                ? 'กำลังสร้างบัญชี…'
                : mode === 'invite'
                  ? 'สร้างและส่งลิงก์เชิญ'
                  : 'สร้างบัญชีผู้ใช้งาน'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

type ResetPasswordModalProps = {
  user: Row;
  onClose: () => void;
};

export function ResetPasswordModal({ user, onClose }: ResetPasswordModalProps) {
  const [password, setPassword] = useState(() => generateSecurePassword(12));
  const [showPassword, setShowPassword] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savedPassword, setSavedPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      toast.error('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }
    setBusy(true);
    try {
      await resetUserPassword(user.id, password);
      toast.success(`ตั้งรหัสผ่านใหม่ให้ ${String(user.email ?? user.name)} แล้ว`);
      setSavedPassword(password);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function copyPassword() {
    if (!savedPassword) return;
    const text = `อีเมล: ${String(user.email ?? '')}\nรหัสผ่านใหม่: ${savedPassword}\nลิงก์เข้าสู่ระบบ: ${window.location.origin}/login`;
    const ok = await safeCopyText(text);
    if (ok) {
      setCopied(true);
      toast.success('คัดลอกรหัสผ่านใหม่แล้ว');
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <Modal title={'ตั้งรหัสผ่านใหม่ · ' + String(user.name ?? user.email ?? '')} onClose={onClose} busy={busy}>
      {savedPassword ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="notice" style={{ margin: 0 }}>
            เปลี่ยนรหัสผ่านเรียบร้อยแล้ว ผู้ใช้สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที
          </p>
          <div className="panel padded" style={{ display: 'grid', gap: 8 }}>
            <div>
              <span className="muted">อีเมล: </span>
              <code>{String(user.email ?? '—')}</code>
            </div>
            <div>
              <span className="muted">รหัสผ่านใหม่: </span>
              <code>{savedPassword}</code>
            </div>
          </div>
          <div className="form-actions">
            <button type="button" onClick={() => void copyPassword()}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'คัดลอกแล้ว' : 'คัดลอกส่งให้ผู้ใช้'}
            </button>
            <button type="button" className="primary" onClick={onClose}>
              ปิด
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: 14 }}>
          <p className="muted" style={{ margin: 0 }}>
            กำหนดรหัสผ่านใหม่ให้บัญชี <strong>{String(user.email ?? user.name ?? '')}</strong>
          </p>
          <label>
            <span>
              รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร) <span className="required">*</span>
            </span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
              <div className="password-field" style={{ flex: 1, marginTop: 0 }}>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  maxLength={128}
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <button
                type="button"
                aria-label="สุ่มรหัสผ่านใหม่"
                title="สุ่มรหัสผ่านใหม่"
                disabled={busy}
                onClick={() => setPassword(generateSecurePassword(12))}
              >
                <RefreshCw size={15} />
                สุ่ม
              </button>
            </div>
          </label>
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="primary" disabled={busy}>
              <KeyRound size={15} />
              {busy ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่านใหม่'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

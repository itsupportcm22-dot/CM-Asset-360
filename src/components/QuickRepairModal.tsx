import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Camera, CheckCircle2, ImagePlus, Trash2, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { all, save } from '../services/data';
import { invalidateModule } from '../services/query-cache';
import { isDemo, supabase } from '../lib/supabase';
import { deleteLocalBlob, putLocalBlob } from '../services/local-store';
import { useAuth } from '../app/auth';
import { friendlyError } from '../lib/permissions';
import { uuid } from '../lib/uuid';
import { Modal } from './ui';
import { t } from '../lib/locale';
import type { Row } from '../types/domain';

const MAX_PHOTOS = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;

type PreviewPhoto = {
  id: string;
  file: File;
  url: string;
};

function isAllowedImage(file: File): boolean {
  if (file.type && ALLOWED_IMAGE_MIMES.has(file.type)) return true;
  if (!file.type) return /\.(jpe?g|png|webp)$/i.test(file.name);
  return false;
}

export function QuickRepairModal({
  asset,
  locationText,
  onClose,
}: {
  asset: Row;
  locationText?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();

  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<(typeof PRIORITIES)[number]>('Medium');
  const [categoryId, setCategoryId] = useState('');
  const [issueType, setIssueType] = useState('');
  const [photos, setPhotos] = useState<PreviewPhoto[]>([]);
  const photoUrlsRef = useRef<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [createdRequest, setCreatedRequest] = useState<{
    row: Row;
    uploadedCount: number;
    failedCount: number;
  } | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['quick-repair-categories'],
    staleTime: 120_000,
    queryFn: () => all('maintenance_categories').catch(() => [] as Row[]),
  });

  useEffect(() => {
    const urls = photoUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, []);

  function addPhotos(fileList: FileList | null) {
    if (!fileList || !fileList.length) return;
    const incoming = Array.from(fileList);
    const next: PreviewPhoto[] = [];
    let remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) {
      toast.error(`แนบรูปได้สูงสุด ${MAX_PHOTOS} รูปต่อครั้ง`);
      return;
    }
    for (const file of incoming) {
      if (remaining <= 0) {
        toast.warning(`เลือกได้สูงสุด ${MAX_PHOTOS} รูป ระบบคัดเฉพาะ ${MAX_PHOTOS} รูปแรก`);
        break;
      }
      if (file.size > MAX_BYTES) {
        toast.error(`${file.name}: ขนาดไฟล์ต้องไม่เกิน 10 MB`);
        continue;
      }
      if (!isAllowedImage(file)) {
        toast.error(`${file.name}: รองรับเฉพาะไฟล์รูป JPG, PNG หรือ WebP`);
        continue;
      }
      const url = URL.createObjectURL(file);
      photoUrlsRef.current.add(url);
      next.push({
        id: uuid(),
        file,
        url,
      });
      remaining--;
    }
    if (next.length) setPhotos((prev) => [...prev, ...next]);
  }

  function removePhoto(photoId: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (target) {
        URL.revokeObjectURL(target.url);
        photoUrlsRef.current.delete(target.url);
      }
      return prev.filter((p) => p.id !== photoId);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim()) {
      toast.error('กรุณาระบุรายละเอียดอาการเสียหรือปัญหาที่พบ');
      return;
    }
    setBusy(true);
    try {
      const created = await save('maintenance_requests', {
        asset_id: asset.id,
        department_id: asset.department_id ?? null,
        category_id: categoryId || null,
        issue_type: issueType.trim() || null,
        description: description.trim(),
        priority,
        status: 'New',
      });

      let uploadedCount = 0;
      let failedCount = 0;
      if (photos.length > 0 && user?.id) {
        for (const item of photos) {
          const fileId = uuid();
          const safeName = item.file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'photo.jpg';
          const storagePath = `maintenance_requests/${created.id}/${fileId}/${safeName}`;
          let storedPath = storagePath;
          try {
            if (supabase) {
              const { error } = await supabase.storage
                .from('documents')
                .upload(storagePath, item.file);
              if (error) throw error;
            }
            if (isDemo) {
              storedPath = await putLocalBlob(fileId, item.file);
            }
            try {
              await save('attachments', {
                module: 'maintenance_requests',
                entity_id: created.id,
                name: item.file.name || safeName,
                path: storedPath,
                uploaded_by: user.id,
              });
              uploadedCount++;
            } catch (attErr) {
              if (supabase) await supabase.storage.from('documents').remove([storagePath]);
              if (isDemo) await deleteLocalBlob(storedPath);
              throw attErr;
            }
          } catch {
            failedCount++;
          }
        }
      }

      await invalidateModule(qc, 'maintenance_requests', created.id);
      setCreatedRequest({ row: created, uploadedCount, failedCount });
      if (failedCount > 0) {
        toast.warning(
          `ส่งใบแจ้งซ่อม ${String(created.code ?? '')} แล้ว (แนบรูปสำเร็จ ${uploadedCount}/${photos.length} รูป)`,
        );
      } else {
        toast.success(
          `ส่งใบแจ้งซ่อม ${String(created.code ?? '')} เรียบร้อยแล้ว${uploadedCount > 0 ? ` พร้อมรูปถ่าย ${uploadedCount} รูป` : ''}`,
        );
      }
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="แจ้งซ่อมด่วนพร้อมแนบรูปถ่าย" onClose={onClose} busy={busy}>
      {createdRequest ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div
            className="notice"
            style={{
              margin: 0,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
            }}
          >
            <CheckCircle2 size={20} style={{ color: 'var(--status-active)', flexShrink: 0 }} />
            <div>
              <strong>
                รับเรื่องแจ้งซ่อมเลขที่ {String(createdRequest.row.code ?? createdRequest.row.id)} แล้ว
              </strong>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                ทรัพย์สิน: {String(asset.code ?? '—')} · {String(asset.name ?? '—')}
                {createdRequest.uploadedCount > 0
                  ? ` · แนบรูปภาพสำเร็จ ${createdRequest.uploadedCount} รูป`
                  : ''}
              </p>
              {createdRequest.failedCount > 0 && (
                <p className="muted" style={{ margin: '4px 0 0', color: 'var(--status-danger)' }}>
                  มีรูปภาพอัปโหลดไม่สำเร็จ {createdRequest.failedCount} รูป
                  คุณสามารถเปิดใบแจ้งซ่อมเพื่อแนบเพิ่มภายหลังได้
                </p>
              )}
            </div>
          </div>
          <div className="form-actions">
            <button type="button" onClick={onClose}>
              ปิดหน้าต่าง
            </button>
            <Link
              className="button primary"
              to={'/maintenance/requests/' + createdRequest.row.id}
              onClick={onClose}
            >
              <Wrench size={15} />
              เปิดดูใบแจ้งซ่อม
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)}>
          <div
            className="notice"
            style={{ marginTop: 0, marginBottom: 14, display: 'grid', gap: 2 }}
          >
            <strong>
              {String(asset.code ?? '—')} · {String(asset.name ?? '—')}
            </strong>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {[
                asset.serial_number ? `S/N: ${String(asset.serial_number)}` : '',
                locationText || '',
              ]
                .filter(Boolean)
                .join(' · ') || 'รายการแจ้งซ่อมจะถูกผูกกับทรัพย์สินและแผนกนี้โดยอัตโนมัติ'}
            </span>
          </div>

          <div className="form-grid">
            <label className="full">
              <span>
                รายละเอียดปัญหา / อาการเสีย <span className="required">*</span>
              </span>
              <textarea
                required
                rows={4}
                disabled={busy}
                placeholder="อธิบายอาการเสีย เช่น เครื่องเปิดไม่ติด, ปริ้นเตอร์กระดาษติดบ่อย, หน้าจอขึ้นข้อความผิดพลาด…"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <label>
              <span>ความเร่งด่วน</span>
              <select
                disabled={busy}
                value={priority}
                onChange={(e) => setPriority(e.target.value as (typeof PRIORITIES)[number])}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(p)}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>หมวดหมู่งานซ่อม (ไม่บังคับ)</span>
              <select
                disabled={busy}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">— ไม่ระบุ —</option>
                {(categoriesQuery.data ?? []).map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {String(cat.name)}
                  </option>
                ))}
              </select>
            </label>

            <label className="full">
              <span>ประเภทอาการ (ไม่บังคับ)</span>
              <input
                disabled={busy}
                placeholder="เช่น ฮาร์ดแวร์, ซอฟต์แวร์, ระบบเครือข่าย, ระบบไฟฟ้า"
                value={issueType}
                onChange={(e) => setIssueType(e.target.value)}
              />
            </label>

            <div className="full">
              <span style={{ display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 6 }}>
                แนบรูปถ่ายหน้างาน (ไม่บังคับ · สูงสุด {MAX_PHOTOS} รูป, รูปละไม่เกิน 10 MB)
              </span>
              <div className="actions" style={{ flexWrap: 'wrap', gap: 8 }}>
                <label className="button" style={{ margin: 0 }}>
                  <Camera size={15} />
                  ถ่ายรูปด้วยกล้อง
                  <input
                    type="file"
                    className="sr-only"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    disabled={busy || photos.length >= MAX_PHOTOS}
                    onChange={(e) => {
                      addPhotos(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="button" style={{ margin: 0 }}>
                  <ImagePlus size={15} />
                  เลือกจากคลังรูปภาพ
                  <input
                    type="file"
                    className="sr-only"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={busy || photos.length >= MAX_PHOTOS}
                    onChange={(e) => {
                      addPhotos(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                {photos.length > 0 && (
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    เลือกไว้แล้ว {photos.length}/{MAX_PHOTOS} รูป
                  </span>
                )}
              </div>

              {photos.length > 0 && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))',
                    gap: 10,
                    marginTop: 10,
                  }}
                >
                  {photos.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        position: 'relative',
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        overflow: 'hidden',
                        aspectRatio: '1 / 1',
                        background: 'var(--bg-subtle, #f1f5f9)',
                      }}
                    >
                      <img
                        src={p.url}
                        alt={p.file.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      <button
                        type="button"
                        aria-label={'ลบรูป ' + p.file.name}
                        disabled={busy}
                        onClick={() => removePhoto(p.id)}
                        style={{
                          position: 'absolute',
                          top: 4,
                          right: 4,
                          padding: 4,
                          minHeight: 'auto',
                          borderRadius: 999,
                          background: 'rgba(15, 23, 42, 0.78)',
                          color: '#fff',
                          border: 'none',
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="form-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="primary" disabled={busy || !description.trim()}>
              <Wrench size={15} />
              {busy ? 'กำลังส่งแจ้งซ่อม…' : 'ส่งใบแจ้งซ่อม'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

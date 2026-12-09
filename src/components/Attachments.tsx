import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Upload, FileText, Trash2, ExternalLink, Image as ImageIcon } from 'lucide-react';
import { supabase, isDemo } from '../lib/supabase';
import { list, save, remove } from '../services/data';
import { deleteLocalBlob, getLocalBlob, putLocalBlob } from '../services/local-store';
import { friendlyError, can } from '../lib/permissions';
import { uuid } from '../lib/uuid';
import { useAuth } from '../app/auth';
import { ConfirmDialog, EmptyState, LoadingSkeleton } from './ui';
import { formatDate } from '../lib/locale';
import type { Row } from '../types/domain';

const allowedMimes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
]);

function isAllowedFile(file: File): boolean {
  if (file.type && allowedMimes.has(file.type)) return true;
  if (!file.type) return /\.(jpe?g|png|webp|pdf|txt)$/i.test(file.name);
  return false;
}

function isImageName(name: string) {
  return /\.(jpe?g|png|webp)$/i.test(name);
}

function AttachmentThumb({ file }: { file: Row }) {
  const [src, setSrc] = useState<string | null>(null);
  const isImg = isImageName(String(file.name ?? ''));

  useEffect(() => {
    if (!isImg) return;
    let active = true;
    let revoke: string | null = null;
    async function load() {
      try {
        if (isDemo) {
          const blob = await getLocalBlob(String(file.path));
          const url = URL.createObjectURL(blob);
          if (active) {
            revoke = url;
            setSrc(url);
          } else URL.revokeObjectURL(url);
        } else if (supabase) {
          const { data } = await supabase.storage
            .from('documents')
            .createSignedUrl(String(file.path), 300);
          if (active && data?.signedUrl) setSrc(data.signedUrl);
        }
      } catch {
        // Fallback to icon if thumbnail fails.
      }
    }
    void load();
    return () => {
      active = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [file.path, isImg]);

  if (src) return <img className="att-thumb" src={src} alt={String(file.name ?? '')} />;
  return (
    <span className="att-icon" aria-hidden="true">
      {isImg ? <ImageIcon size={20} /> : <FileText size={20} />}
    </span>
  );
}

export function Attachments({ module, entityId }: { module: string; entityId: string }) {
  const qc = useQueryClient();
  const { grants, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);

  const query = useQuery({
    queryKey: ['attachments', module, entityId],
    queryFn: () => list('attachments', { filters: { module, entity_id: entityId } }),
  });

  async function uploadMany(files: FileList | File[]) {
    const listFiles = Array.from(files);
    if (!listFiles.length) return;
    setBusy(true);
    let uploadedCount = 0;
    try {
      for (const file of listFiles) {
        if (file.size > 10 * 1024 * 1024) {
          toast.error(`${file.name}: ไฟล์มีขนาดได้สูงสุด 10 MB`);
          continue;
        }
        if (!isAllowedFile(file)) {
          toast.error(`${file.name}: รองรับเฉพาะไฟล์ JPG, PNG, WebP, PDF และ TXT`);
          continue;
        }
        const fileId = uuid();
        const storagePath =
          module +
          '/' +
          entityId +
          '/' +
          fileId +
          '/' +
          file.name.replace(/[^a-zA-Z0-9._-]/g, '_');

        if (supabase) {
          const { error } = await supabase.storage.from('documents').upload(storagePath, file);
          if (error) throw error;
        }
        const storedPath = isDemo ? await putLocalBlob(fileId, file) : storagePath;
        try {
          await save('attachments', {
            module,
            entity_id: entityId,
            name: file.name,
            path: storedPath,
            uploaded_by: user!.id,
          });
          uploadedCount++;
        } catch (e) {
          if (supabase) await supabase.storage.from('documents').remove([storagePath]);
          if (isDemo) await deleteLocalBlob(storedPath);
          throw e;
        }
      }
      if (uploadedCount > 0) {
        void qc.invalidateQueries({ queryKey: ['attachments'] });
        toast.success(uploadedCount > 1 ? `แนบไฟล์แล้ว ${uploadedCount} ไฟล์` : 'แนบไฟล์แล้ว');
      }
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel padded">
      <h3>ไฟล์และเอกสาร</h3>
      <p className="muted">ไฟล์แนบส่วนตัว · JPG, PNG, WebP, PDF, TXT · สูงสุด 10 MB ต่อไฟล์</p>
      {can(grants, module, 'update') && (
        <label
          className={'dropzone' + (dragging ? ' dragging' : '')}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy && e.dataTransfer.files.length) void uploadMany(e.dataTransfer.files);
          }}
        >
          <Upload size={20} />
          <span>{busy ? 'กำลังอัปโหลด…' : 'แนบไฟล์'}</span>
          <small className="muted">ลากไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์ (เลือกได้หลายไฟล์)</small>
          <input
            type="file"
            aria-label="แนบไฟล์"
            multiple
            className="sr-only"
            disabled={busy}
            accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
            onChange={(e) => {
              if (e.target.files?.length) void uploadMany(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      )}
      {query.isError && <p role="alert">โหลดไฟล์แนบไม่สำเร็จ</p>}
      {query.isLoading && <LoadingSkeleton />}
      {!query.isLoading && !query.isError && !query.data?.rows.length && (
        <EmptyState text="ยังไม่มีไฟล์แนบในรายการนี้" />
      )}
      <div className="attachment-list">
        {query.data?.rows.map((file) => {
          const canDelete =
            can(grants, module, 'delete') ||
            (can(grants, module, 'update') && (!file.uploaded_by || file.uploaded_by === user?.id));
          return (
            <div className="attachment-card" key={file.id}>
              <AttachmentThumb file={file} />
              <div className="attachment-meta">
                <button
                  type="button"
                  className="text-button attachment-name"
                  onClick={async () => {
                    const tab = window.open('', '_blank');
                    try {
                      if (isDemo) {
                        const url = URL.createObjectURL(await getLocalBlob(String(file.path)));
                        if (tab) tab.location.href = url;
                        else window.open(url, '_blank', 'noopener');
                        setTimeout(() => URL.revokeObjectURL(url), 60000);
                        return;
                      }
                      const { data, error } = await supabase!.storage
                        .from('documents')
                        .createSignedUrl(String(file.path), 60);
                      if (error) throw error;
                      if (tab) tab.location.href = data.signedUrl;
                      else window.open(data.signedUrl, '_blank', 'noopener');
                    } catch (e) {
                      tab?.close();
                      toast.error(friendlyError(e));
                    }
                  }}
                >
                  {file.name}
                  <ExternalLink size={13} />
                </button>
                <small className="muted">{formatDate(file.created_at, true)}</small>
              </div>
              {canDelete && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'ลบ ' + file.name}
                  onClick={() => setDeleting(file)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {deleting && (
        <ConfirmDialog
          title="ยืนยันการลบไฟล์แนบ?"
          message={'ลบ ' + deleting.name + ' ออกจากรายการนี้?'}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              if (supabase) {
                const { error } = await supabase.storage
                  .from('documents')
                  .remove([String(deleting.path)]);
                if (error) throw error;
              }
              await remove('attachments', deleting.id);
              if (isDemo) await deleteLocalBlob(String(deleting.path));
              setDeleting(null);
              void qc.invalidateQueries({ queryKey: ['attachments'] });
              toast.success('ลบไฟล์แนบแล้ว');
            } catch (e) {
              toast.error(friendlyError(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </section>
  );
}

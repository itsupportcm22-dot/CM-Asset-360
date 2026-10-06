import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { supabase, isDemo } from '../lib/supabase';
import { list, save, remove } from '../services/data';
import { friendlyError, can } from '../lib/permissions';
import { useAuth } from '../app/auth';
import { ConfirmDialog } from './ui';
import type { Row } from '../types/domain';
export function Attachments({ module, entityId }: { module: string; entityId: string }) {
  const qc = useQueryClient(),
    { grants, user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const query = useQuery({
    queryKey: ['attachments', module, entityId],
    queryFn: () => list('attachments', { filters: { module, entity_id: entityId } }),
  });
  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Maximum file size is 10 MB.');
      return;
    }
    if (
      !['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'].includes(
        file.type,
      )
    ) {
      toast.error('Use JPG, PNG, WebP, PDF, or text files.');
      return;
    }
    setBusy(true);
    const path =
      module +
      '/' +
      entityId +
      '/' +
      crypto.randomUUID() +
      '/' +
      file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    try {
      if (supabase) {
        const { error } = await supabase.storage.from('documents').upload(path, file);
        if (error) throw error;
      }
      try {
        await save('attachments', {
          module,
          entity_id: entityId,
          name: file.name,
          path: isDemo ? URL.createObjectURL(file) : path,
          uploaded_by: user!.id,
        });
      } catch (e) {
        if (supabase) await supabase.storage.from('documents').remove([path]);
        throw e;
      }
      void qc.invalidateQueries({ queryKey: ['attachments'] });
      toast.success('File attached' + (isDemo ? ' for this session' : ''));
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel padded">
      <h3>Files & documents</h3>
      <p className="muted">Private attachments · JPG, PNG, WebP, PDF, TXT · up to 10 MB</p>
      {can(grants, module, 'update') && (
        <label>
          Attach a file
          <input
            type="file"
            disabled={busy}
            accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0]);
              e.target.value = '';
            }}
          />
        </label>
      )}
      {query.isError && <p role="alert">Could not load attachments.</p>}
      {query.data?.rows.map((file) => (
        <div className="attachment" key={file.id}>
          <button
            onClick={async () => {
              try {
                if (isDemo) {
                  window.open(String(file.path), '_blank', 'noopener');
                  return;
                }
                const { data, error } = await supabase!.storage
                  .from('documents')
                  .createSignedUrl(String(file.path), 60);
                if (error) throw error;
                window.open(data.signedUrl, '_blank', 'noopener');
              } catch (e) {
                toast.error(friendlyError(e));
              }
            }}
          >
            {file.name}
          </button>
          {can(grants, module, 'delete') && (
            <button onClick={() => setDeleting(file)}>Remove</button>
          )}
        </div>
      ))}
      {deleting && (
        <ConfirmDialog
          title="Delete attachment?"
          message={'Remove ' + deleting.name + ' from this record?'}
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
              if (isDemo) URL.revokeObjectURL(String(deleting.path));
              setDeleting(null);
              void qc.invalidateQueries({ queryKey: ['attachments'] });
              toast.success('Attachment removed');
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

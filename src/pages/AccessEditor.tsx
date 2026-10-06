import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { list, save, remove } from '../services/data';
import { modules } from '../lib/modules';
import { actions, can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
import type { Row } from '../types/domain';
export default function AccessEditor({ module, record }: { module: string; record: Row }) {
  const { grants } = useAuth(),
    qc = useQueryClient();
  const table = module === 'roles' ? 'role_permissions' : 'user_roles';
  const fk = module === 'roles' ? 'role_id' : 'user_id';
  const query = useQuery({
    queryKey: ['access', table, record.id],
    queryFn: () => list(table, { filters: { [fk]: record.id }, size: 1000 }),
  });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => list('roles', { size: 100 }) });
  async function toggle(target: string, action?: string) {
    try {
      const existing = query.data?.rows.find((r) =>
        action ? r.module === target && r.action === action : r.role_id === target,
      );
      if (existing) await remove(table, existing.id);
      else
        await save(
          table,
          action
            ? { role_id: record.id, module: target, action }
            : { user_id: record.id, role_id: target },
        );
      void qc.invalidateQueries();
      toast.success('Access updated. Sign in again to refresh active permissions.');
    } catch (e) {
      toast.error(friendlyError(e));
    }
  }
  if (!can(grants, 'roles', 'manage')) return null;
  return (
    <section className="panel padded">
      <h2>{module === 'roles' ? 'Permission matrix' : 'Role memberships'}</h2>
      <p className="muted">
        Permissions are enforced by database policies. Grant only the access required.
      </p>
      {query.isError && <p role="alert">Unable to load access settings.</p>}
      {module === 'roles' ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Module</th>
                {actions.map((a) => (
                  <th key={a}>{a}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.key}>
                  <td>{m.title}</td>
                  {actions.map((a) => (
                    <td key={a}>
                      <input
                        type="checkbox"
                        aria-label={m.title + ' ' + a}
                        checked={
                          query.data?.rows.some((r) => r.module === m.key && r.action === a) ??
                          false
                        }
                        onChange={() => void toggle(m.key, a)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        roles.data?.rows.map((role) => (
          <label className="check-row" key={role.id}>
            <input
              type="checkbox"
              checked={query.data?.rows.some((r) => r.role_id === role.id) ?? false}
              onChange={() => void toggle(role.id)}
            />
            {role.name}
          </label>
        ))
      )}
    </section>
  );
}

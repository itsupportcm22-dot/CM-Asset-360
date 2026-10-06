import type { Action, Grant } from '../types/domain';
export const actions: Action[] = [
  'view',
  'create',
  'update',
  'delete',
  'approve',
  'export',
  'manage',
];
export const can = (grants: Grant[], module: string, action: Action) =>
  grants.some(
    (g) =>
      (g.module === module || g.module === '*') && (g.action === action || g.action === 'manage'),
  );
export function friendlyError(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
  if (code === '23505') return 'This code or relationship already exists.';
  if (code === '23503') return 'This record is used elsewhere, or a related record is missing.';
  if (code === '42501') return 'You do not have permission to perform this action.';
  if (code === '23514')
    return 'The values conflict with a validation rule. Check quantities, dates and relationships.';
  if (error instanceof Error && !code) return error.message;
  return 'The action could not be completed. Check your input and connection, then try again.';
}

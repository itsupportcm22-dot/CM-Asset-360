export type Value = string | number | boolean | null;
export type Row = {
  id: string;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  [key: string]: Value | undefined;
};
export type Field = {
  key: string;
  label: string;
  type?:
    'text' | 'textarea' | 'number' | 'date' | 'email' | 'select' | 'boolean' | 'datetime-local';
  required?: boolean;
  options?: string[];
  ref?: string;
  min?: number;
  readonly?: boolean;
  sql?: string;
};
export type Module = {
  key: string;
  title: string;
  singular: string;
  group: string;
  path: string;
  fields: Field[];
  columns: string[];
  search: string[];
  immutable?: boolean;
  noCreate?: boolean;
  noDelete?: boolean;
  prefix?: string;
};
export type Action = 'view' | 'create' | 'update' | 'delete' | 'approve' | 'export' | 'manage';
export type Grant = { module: string; action: Action };

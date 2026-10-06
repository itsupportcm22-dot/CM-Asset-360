import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { Field, Module, Row, Value } from '../types/domain';
import { list } from '../services/data';
import { schemaFor } from '../lib/validation';
import { Modal } from './ui';
import { useState } from 'react';
import { format } from 'date-fns';
export function ReferenceSelect({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: string;
  onChange: (v: string) => void;
}) {
  const [search, setSearch] = useState('');
  const { data, isError } = useQuery({
    queryKey: ['ref', field.ref, search],
    queryFn: () => list(field.ref!, { size: 100, search, sort: 'created_at' }),
  });
  return (
    <div className="reference">
      <input
        aria-label={'Search ' + field.label}
        placeholder="Search options…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <select
        required={field.required}
        aria-label={field.label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Select {field.label.toLowerCase()}</option>
        {value && !data?.rows.some((r) => r.id === value) && (
          <option value={value}>Current selection</option>
        )}
        {data?.rows.map((row) => (
          <option value={row.id} key={row.id}>
            {String(row.name ?? row.code ?? row.description ?? row.id)}
          </option>
        ))}
      </select>
      {isError && <small className="field-error">Unable to load options.</small>}
    </div>
  );
}
export function RecordForm({
  module,
  record,
  defaults,
  onSubmit,
  onClose,
  busy,
}: {
  module: Module;
  record?: Row;
  defaults?: Record<string, Value>;
  onSubmit: (data: Record<string, Value | undefined>) => Promise<void>;
  onClose: () => void;
  busy: boolean;
}) {
  const fields = module.fields.filter(
    (f) =>
      !f.readonly &&
      !(
        record &&
        module.key === 'assets' &&
        [
          'employee_id',
          'custodian_id',
          'location_id',
          'department_id',
          'site_id',
          'building_id',
        ].includes(f.key)
      ),
  );
  const defaultValues = Object.fromEntries(
    fields.map((f) => {
      const value =
        record?.[f.key] ??
        defaults?.[f.key] ??
        (f.type === 'boolean' ? true : f.required ? (f.options?.[0] ?? '') : '');
      return [
        f.key,
        f.type === 'datetime-local' && value
          ? format(new Date(String(value)), "yyyy-MM-dd'T'HH:mm")
          : value,
      ];
    }),
  );
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schemaFor({ ...module, fields })), defaultValues });
  return (
    <Modal title={(record ? 'Edit ' : 'New ') + module.singular} onClose={onClose}>
      <form
        onSubmit={handleSubmit((data) => {
          const values = { ...data } as Record<string, Value>;
          for (const field of fields) {
            if (field.type === 'datetime-local' && values[field.key])
              values[field.key] =
                record?.[field.key] && values[field.key] === defaultValues[field.key]
                  ? String(record[field.key])
                  : new Date(String(values[field.key])).toISOString();
          }
          return onSubmit(values);
        })}
      >
        <div className="form-grid">
          {fields.map((field) => (
            <label className={field.type === 'textarea' ? 'full' : ''} key={field.key}>
              {field.label}
              {field.required && <span className="required"> *</span>}
              {field.ref ? (
                <ReferenceSelect
                  field={field}
                  value={String(watch(field.key) ?? '')}
                  onChange={(v) => setValue(field.key, v, { shouldValidate: true })}
                />
              ) : field.type === 'textarea' ? (
                <textarea rows={3} {...register(field.key)} />
              ) : field.options ? (
                <select {...register(field.key)}>
                  {!field.required && <option value="">Not specified</option>}
                  {field.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.type === 'boolean' ? 'checkbox' : (field.type ?? 'text')}
                  step={field.type === 'number' ? 'any' : undefined}
                  {...register(field.key)}
                />
              )}{' '}
              {errors[field.key] && (
                <small className="field-error">{String(errors[field.key]?.message)}</small>
              )}
            </label>
          ))}
        </div>
        <div className="form-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save ' + module.singular.toLowerCase()}
          </button>
        </div>
      </form>
    </Modal>
  );
}

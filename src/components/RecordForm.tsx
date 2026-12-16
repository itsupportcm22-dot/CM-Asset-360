import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import { ChevronDown, Search, X } from 'lucide-react';
import type { Field, Module, Row, Value } from '../types/domain';
import { get, list } from '../services/data';
import { usePriorities } from '../services/settings';
import { schemaFor } from '../lib/validation';
import { ConfirmDialog, Modal } from './ui';
import { t } from '../lib/locale';
import { AssetSpecAutofill } from './AssetSpecAutofill';

const NAME_SORTED_REFS = new Set([
  'companies',
  'sites',
  'buildings',
  'locations',
  'departments',
  'asset_categories',
  'asset_subcategories',
  'brands',
  'asset_models',
  'manufacturers',
  'maintenance_categories',
  'units',
  'vendors',
  'roles',
  'employees',
  'software',
  'software_licenses',
]);

export function ReferenceSelect({
  field,
  value,
  onChange,
  filters,
  id,
  ariaInvalid,
  ariaDescribedBy,
  compact = false,
}: {
  field: Field;
  value: string;
  onChange: (v: string) => void;
  filters?: Record<string, string>;
  id?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  compact?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const activeFilters = useMemo(() => {
    if (!filters) return undefined;
    const cleaned = Object.fromEntries(Object.entries(filters).filter(([, v]) => Boolean(v)));
    return Object.keys(cleaned).length ? cleaned : undefined;
  }, [filters]);

  const sortByName = NAME_SORTED_REFS.has(field.ref ?? '');
  const { data, isError, isFetching } = useQuery({
    queryKey: ['ref', field.ref, debounced, activeFilters],
    queryFn: () =>
      list(field.ref!, {
        size: 100,
        search: debounced,
        filters: activeFilters,
        sort: sortByName ? 'name' : 'created_at',
        ascending: sortByName,
      }),
    staleTime: 120000,
  });

  const missingSelected = Boolean(value && data && !data.rows.some((r) => r.id === value));
  const selectedQuery = useQuery({
    queryKey: ['ref-selected', field.ref, value],
    queryFn: () => get(field.ref!, value),
    enabled: missingSelected,
    staleTime: 120000,
  });

  const labelFor = (row: Row) =>
    field.ref === 'roles'
      ? t(String(row.name))
      : row.code && row.name
        ? `${row.code} · ${row.name}`
        : String(row.name ?? row.code ?? row.description ?? row.id);

  const isTruncated = Boolean(data && data.count > data.rows.length);
  const showSearchBox = !compact && (search.length > 0 || (data?.count ?? 0) > 12);

  return (
    <div className="reference">
      {showSearchBox && (
        <div className="reference-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label={'ค้นหา' + field.label}
            placeholder="พิมพ์เพื่อกรองตัวเลือก…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="search-clear"
              aria-label="ล้างคำค้นตัวเลือก"
              onClick={() => setSearch('')}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
      <select
        id={id}
        required={field.required}
        aria-label={id ? undefined : field.label}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">เลือก {field.label}</option>
        {missingSelected && (
          <option value={value}>
            {selectedQuery.data ? labelFor(selectedQuery.data) : 'กำลังโหลดรายการที่เลือก…'}
          </option>
        )}
        {data?.rows.map((row) => (
          <option value={row.id} key={row.id}>
            {labelFor(row)}
          </option>
        ))}
      </select>
      {isFetching && showSearchBox && <small className="muted">กำลังค้นหา…</small>}
      {!isFetching && data && data.rows.length === 0 && (
        <small className="muted">ไม่พบตัวเลือกที่ตรงกัน</small>
      )}
      {!isFetching && isTruncated && data && (
        <small className="muted">
          แสดง {data.rows.length} จาก {data.count.toLocaleString('th-TH')} รายการ — พิมพ์ด้านบนเพื่อค้นหาเพิ่มเติม
        </small>
      )}
      {isError && (
        <small className="field-error" role="alert">
          โหลดตัวเลือกไม่สำเร็จ
        </small>
      )}
    </div>
  );
}

const assetLocationKeys = new Set([
  'company_id',
  'site_id',
  'building_id',
  'floor',
  'location_id',
  'department_id',
  'employee_id',
  'custodian_id',
]);
const assetPurchaseKeys = new Set([
  'purchase_date',
  'purchase_price',
  'po_number',
  'invoice_number',
  'vendor_id',
  'supplier',
  'acquisition_method',
  'warranty_start',
  'warranty_end',
  'warranty_provider',
  'warranty_notes',
]);
const assetItKeys = new Set([
  'it_type',
  'hostname',
  'ip_address',
  'mac_address',
  'operating_system',
  'os_version',
  'cpu',
  'ram',
  'storage',
  'gpu',
  'domain',
  'antivirus',
  'remote_support_id',
]);
const forbiddenDirectAssetStatuses = new Set(['assigned', 'loaned', 'retired', 'disposed']);

function safeDatetimeLocal(value: Value | undefined): string {
  if (!value) return '';
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? '' : format(d, "yyyy-MM-dd'T'HH:mm");
}

export function RecordForm({
  module,
  record,
  defaults,
  onSubmit,
  onClose,
  busy,
  children,
}: {
  module: Module;
  record?: Row;
  defaults?: Record<string, Value>;
  onSubmit: (data: Record<string, Value | undefined>) => Promise<void>;
  onClose: () => void;
  busy: boolean;
  children?: ReactNode;
}) {
  const fields = useMemo(
    () =>
      module.fields.filter(
        (f) =>
          !f.readonly &&
          !(
            module.key === 'asset_movements' &&
            ['from_location_id', 'from_employee_id'].includes(f.key)
          ),
      ),
    [module.fields, module.key],
  );

  const defaultValues = useMemo(
    () =>
      Object.fromEntries(
        fields.map((f) => {
          const value =
            record?.[f.key] ??
            defaults?.[f.key] ??
            (f.type === 'boolean' ? true : f.required ? (f.options?.[0] ?? '') : '');
          return [f.key, f.type === 'datetime-local' ? safeDatetimeLocal(value) : value];
        }),
      ),
    [fields, record, defaults],
  );

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(schemaFor({ ...module, fields })), defaultValues });

  const formUid = useId();
  const hasItData = Boolean(
    record?.it_type ||
      record?.hostname ||
      record?.ip_address ||
      record?.mac_address ||
      defaults?.it_type ||
      defaults?.hostname ||
      defaults?.ip_address ||
      defaults?.mac_address,
  );
  const [showItSpecs, setShowItSpecs] = useState(hasItData);
  const [confirmClose, setConfirmClose] = useState(false);

  // Auto-expand IT specs section if a validation error exists inside it so errors are never hidden.
  useEffect(() => {
    if (!showItSpecs && Object.keys(errors).some((k) => assetItKeys.has(k))) {
      setShowItSpecs(true);
    }
  }, [errors, showItSpecs]);

  function requestClose() {
    if (busy) return;
    if (isDirty) setConfirmClose(true);
    else onClose();
  }

  function handleFieldChange(fieldKey: string, nextValue: string) {
    setValue(fieldKey, nextValue, { shouldValidate: true, shouldDirty: true });
    // Clear dependent child dropdowns when a parent hierarchy field changes.
    if (fieldKey === 'company_id') {
      setValue('site_id', '', { shouldDirty: true });
      setValue('building_id', '', { shouldDirty: true });
      setValue('location_id', '', { shouldDirty: true });
    } else if (fieldKey === 'site_id') {
      setValue('building_id', '', { shouldDirty: true });
      setValue('location_id', '', { shouldDirty: true });
    } else if (fieldKey === 'building_id') {
      setValue('location_id', '', { shouldDirty: true });
    } else if (fieldKey === 'to_site_id') {
      setValue('to_building_id', '', { shouldDirty: true });
      setValue('to_location_id', '', { shouldDirty: true });
    } else if (fieldKey === 'to_building_id') {
      setValue('to_location_id', '', { shouldDirty: true });
    } else if (fieldKey === 'category_id') {
      setValue('subcategory_id', '', { shouldDirty: true });
    } else if (fieldKey === 'brand_id') {
      setValue('model_id', '', { shouldDirty: true });
    }
  }

  // Auto-populate SLA targets from the `priorities` master table when creating a Work Order.
  const prioritiesQuery = usePriorities(module.key === 'work_orders' && !record);
  const watchedPriority = String(watch('priority') ?? '');
  useEffect(() => {
    if (module.key !== 'work_orders' || record || !watchedPriority || !prioritiesQuery.data) return;
    const rule = prioritiesQuery.data[watchedPriority];
    if (!rule) return;
    setValue('response_hours', rule.response_hours);
    setValue('resolution_hours', rule.resolution_hours);
  }, [module.key, record, watchedPriority, prioritiesQuery.data, setValue]);

  // Watch parent hierarchy values for smart cascading dropdown filters.
  const watchedCompany = String(watch('company_id') ?? '');
  const watchedSite = String(watch('site_id') ?? '');
  const watchedBuilding = String(watch('building_id') ?? '');
  const watchedToSite = String(watch('to_site_id') ?? '');
  const watchedToBuilding = String(watch('to_building_id') ?? '');
  const watchedCategory = String(watch('category_id') ?? '');
  const watchedBrand = String(watch('brand_id') ?? '');

  function cascadeFiltersFor(field: Field): Record<string, string> | undefined {
    if (field.key === 'site_id' && watchedCompany) return { company_id: watchedCompany };
    if (field.key === 'building_id' && watchedSite) return { site_id: watchedSite };
    if (field.key === 'location_id' && watchedBuilding) return { building_id: watchedBuilding };
    if (field.key === 'to_building_id' && watchedToSite) return { site_id: watchedToSite };
    if (field.key === 'to_location_id' && watchedToBuilding) return { building_id: watchedToBuilding };
    if (field.key === 'subcategory_id' && watchedCategory) return { category_id: watchedCategory };
    if (field.key === 'model_id' && watchedBrand) return { brand_id: watchedBrand };
    return undefined;
  }

  function renderField(field: Field) {
    let selectOptions = field.options;
    if (field.key === 'status' && selectOptions) {
      if (module.key === 'assets') {
        const currentStatus = record ? String(record.status ?? '') : '';
        selectOptions = selectOptions.filter(
          (opt) => (record && opt === currentStatus) || !forbiddenDirectAssetStatuses.has(opt),
        );
      } else if (!record && module.key === 'maintenance_requests') {
        selectOptions = selectOptions.filter((opt) => opt === 'New');
      } else if (!record && module.key === 'work_orders') {
        selectOptions = selectOptions.filter((opt) => opt === 'Open' || opt === 'Assigned');
      }
    }

    const hasError = Boolean(errors[field.key]);
    const fieldId = `${formUid}-${field.key}`;
    const errorId = hasError ? `${fieldId}-err` : undefined;

    if (field.ref) {
      return (
        <div className="field-group" key={field.key}>
          <label htmlFor={fieldId}>
            {field.label}
            {field.required && <span className="required"> *</span>}
          </label>
          <ReferenceSelect
            id={fieldId}
            field={field}
            value={String(watch(field.key) ?? '')}
            filters={cascadeFiltersFor(field)}
            ariaInvalid={hasError}
            ariaDescribedBy={errorId}
            onChange={(v) => handleFieldChange(field.key, v)}
          />
          {hasError && (
            <small id={errorId} className="field-error" role="alert">
              {String(errors[field.key]?.message)}
            </small>
          )}
        </div>
      );
    }

    return (
      <label className={field.type === 'textarea' ? 'full' : ''} key={field.key}>
        {field.label}
        {field.required && <span className="required"> *</span>}
        {field.type === 'textarea' ? (
          <textarea
            rows={3}
            aria-invalid={hasError || undefined}
            aria-describedby={errorId}
            {...register(field.key)}
          />
        ) : selectOptions ? (
          <select
            aria-invalid={hasError || undefined}
            aria-describedby={errorId}
            {...register(field.key)}
          >
            {!field.required && <option value="">ไม่ระบุ</option>}
            {selectOptions.map((o) => (
              <option key={o} value={o}>
                {t(o)}
              </option>
            ))}
          </select>
        ) : (
          <input
            type={field.type === 'boolean' ? 'checkbox' : (field.type ?? 'text')}
            step={field.type === 'number' ? 'any' : undefined}
            aria-invalid={hasError || undefined}
            aria-describedby={errorId}
            {...register(field.key)}
          />
        )}
        {hasError && (
          <small id={errorId} className="field-error" role="alert">
            {String(errors[field.key]?.message)}
          </small>
        )}
      </label>
    );
  }

  const isAssetForm = module.key === 'assets';
  const basicAssetFields = isAssetForm
    ? fields.filter(
        (f) => !assetLocationKeys.has(f.key) && !assetPurchaseKeys.has(f.key) && !assetItKeys.has(f.key),
      )
    : fields;
  const locationAssetFields = isAssetForm ? fields.filter((f) => assetLocationKeys.has(f.key)) : [];
  const purchaseAssetFields = isAssetForm ? fields.filter((f) => assetPurchaseKeys.has(f.key)) : [];
  const itAssetFields = isAssetForm ? fields.filter((f) => assetItKeys.has(f.key)) : [];

  return (
    <>
      <Modal
        title={(record ? 'แก้ไข' : 'เพิ่ม') + module.singular}
        onClose={requestClose}
        busy={busy}
        size={isAssetForm ? 'lg' : 'md'}
      >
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
        {isAssetForm ? (
          <div className="form-sections">
            <AssetSpecAutofill
              currentName={String(watch('name') ?? '')}
              currentDescription={String(watch('description') ?? '')}
              onApply={(autofillValues) => {
                const editableKeys = new Set(fields.map((f) => f.key));
                for (const [key, val] of Object.entries(autofillValues)) {
                  if (editableKeys.has(key)) {
                    setValue(key, val, { shouldValidate: true, shouldDirty: true });
                  }
                }
                setShowItSpecs(true);
              }}
            />
            <section className="form-section">
              <h3 className="form-section-title">1. ข้อมูลหลักของทรัพย์สิน</h3>
              <div className="form-grid">{basicAssetFields.map(renderField)}</div>
            </section>
            {locationAssetFields.length > 0 && (
              <section className="form-section">
                <h3 className="form-section-title">2. ที่ตั้งและผู้รับผิดชอบ</h3>
                <div className="form-grid">{locationAssetFields.map(renderField)}</div>
              </section>
            )}
            {purchaseAssetFields.length > 0 && (
              <section className="form-section">
                <h3 className="form-section-title">
                  {locationAssetFields.length > 0 ? '3.' : '2.'} การจัดซื้อและการรับประกัน
                </h3>
                <div className="form-grid">{purchaseAssetFields.map(renderField)}</div>
              </section>
            )}
            {itAssetFields.length > 0 && (
              <section className="form-section">
                <button
                  type="button"
                  className="section-toggle"
                  aria-expanded={showItSpecs}
                  onClick={() => setShowItSpecs((v) => !v)}
                >
                  <span>
                    {locationAssetFields.length > 0 ? '4.' : '3.'} ข้อมูลเฉพาะอุปกรณ์ไอที (IP / MAC /
                    สเปกเครื่อง)
                  </span>
                  <ChevronDown
                    size={16}
                    style={{
                      transform: showItSpecs ? 'rotate(180deg)' : 'none',
                      transition: 'transform 0.15s',
                    }}
                  />
                </button>
                {showItSpecs && <div className="form-grid">{itAssetFields.map(renderField)}</div>}
              </section>
            )}
          </div>
        ) : (
          <div className="form-grid">{fields.map(renderField)}</div>
        )}
        {children}
        <div className="form-actions">
          <button type="button" onClick={requestClose} disabled={busy}>
            ยกเลิก
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'กำลังบันทึก…' : 'บันทึก' + module.singular.toLowerCase()}
          </button>
        </div>
      </form>
    </Modal>
    {confirmClose && (
      <ConfirmDialog
        title="ยกเลิกการแก้ไขที่ยังไม่บันทึก?"
        message="คุณมีการแก้ไขข้อมูลในฟอร์มนี้ หากปิดหน้าต่าง ข้อมูลที่กรอกไว้จะไม่ถูกบันทึก"
        onClose={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          onClose();
        }}
      />
    )}
    </>
  );
}

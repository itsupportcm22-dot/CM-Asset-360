import { createDemo } from './demo';
import type { Row } from '../types/domain';

export type LocalSnapshot = {
  format: 'cm-asset-360-local';
  version: 1;
  revision: number;
  updatedAt: string;
  tables: Record<string, Row[]>;
};

const databaseName = 'cm-asset-360-local';
const databaseVersion = 2;
export const BLOB_PREFIX = 'idb-blob://';
const LAST_BACKUP_KEY = 'cm-asset-360-last-backup';

export function getLastBackupAt(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_BACKUP_KEY) : null;
  } catch {
    return null;
  }
}

export function isBackupOverdue(snapshot: LocalSnapshot | undefined, maxDays = 7): boolean {
  if (!snapshot || snapshot.revision < 3) return false;
  const last = getLastBackupAt();
  if (!last) return true;
  const ms = Date.parse(last);
  if (Number.isNaN(ms)) return true;
  return Date.now() - ms > maxDays * 86400000;
}

let connection: Promise<IDBDatabase> | undefined;
const channel =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(databaseName)
    : null;

function database(): Promise<IDBDatabase> {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('workspace')) db.createObjectStore('workspace');
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          connection = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        connection = undefined;
        reject(
          new Error('เปิดพื้นที่เก็บข้อมูลบนเครื่องไม่สำเร็จ กรุณาตรวจสอบการตั้งค่าเบราว์เซอร์'),
        );
      };
      request.onblocked = () => reject(new Error('กรุณาปิดแท็บอื่นของแอปแล้วลองอีกครั้ง'));
    });
  return connection;
}

export async function putLocalBlob(key: string, blob: Blob): Promise<string> {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('blobs', 'readwrite', { durability: 'strict' });
    tx.objectStore('blobs').put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(
        new Error(
          'บันทึกไฟล์แนบไม่สำเร็จ พื้นที่เก็บข้อมูลอาจเต็ม กรุณาสำรองข้อมูลแล้วตรวจสอบพื้นที่ว่าง',
        ),
      );
    tx.onerror = () => {};
  });
  return BLOB_PREFIX + key;
}

export async function getLocalBlob(path: string): Promise<Blob> {
  if (path.startsWith(BLOB_PREFIX)) {
    const key = path.slice(BLOB_PREFIX.length);
    const db = await database();
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const req = db.transaction('blobs').objectStore('blobs').get(key);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(new Error('อ่านไฟล์แนบไม่สำเร็จ'));
    });
    if (!blob) throw new Error('ไม่พบข้อมูลไฟล์แนบในพื้นที่จัดเก็บ');
    return blob;
  }
  return (await fetch(path)).blob();
}

export async function deleteLocalBlob(path: string): Promise<void> {
  if (!path.startsWith(BLOB_PREFIX)) return;
  const key = path.slice(BLOB_PREFIX.length);
  const db = await database();
  await new Promise<void>((resolve) => {
    const tx = db.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').delete(key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => resolve();
  });
}

async function clearLocalBlobs(): Promise<void> {
  const db = await database();
  await new Promise<void>((resolve) => {
    const tx = db.transaction('blobs', 'readwrite');
    tx.objectStore('blobs').clear();
    tx.oncomplete = () => resolve();
    tx.onabort = () => resolve();
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('แปลงไฟล์แนบเพื่อสำรองข้อมูลไม่สำเร็จ'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/^data:([^;]+);base64$/)?.[1] ?? 'application/octet-stream';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function readSnapshot(): Promise<LocalSnapshot | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get('snapshot');
    request.onsuccess = () => resolve(request.result as LocalSnapshot | undefined);
    request.onerror = () => reject(new Error('อ่านข้อมูลบนเครื่องไม่สำเร็จ'));
  });
}

// Compare and write in one IndexedDB transaction so HTTP LAN origins also
// retain concurrent tab changes without depending on the secure-context Locks API.
async function writeSnapshot(
  snapshot: LocalSnapshot,
  expectedRevision: number | undefined,
): Promise<boolean> {
  const db = await database();
  const committed = await new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction('workspace', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('workspace');
    let matched = false;
    const request = store.get('snapshot');
    request.onsuccess = () => {
      if ((request.result as LocalSnapshot | undefined)?.revision !== expectedRevision) return;
      try {
        store.put(snapshot, 'snapshot');
        matched = true;
      } catch {
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(matched);
    tx.onabort = () =>
      reject(
        new Error(
          'บันทึกข้อมูลไม่สำเร็จ พื้นที่เก็บข้อมูลอาจเต็ม ข้อมูลเดิมยังคงอยู่ กรุณาสำรองข้อมูลแล้วตรวจสอบพื้นที่ว่าง',
        ),
      );
    tx.onerror = () => {
      /* onabort reports the failed transaction. */
    };
  });
  if (committed) channel?.postMessage({ revision: snapshot.revision });
  return committed;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const JSONB_COLUMNS = new Set(['checklist_results', 'installed_software']);

function ensureTables(tables: Record<string, Row[]>): Record<string, Row[]> {
  for (const key of Object.keys(createDemo())) {
    if (!Array.isArray(tables[key])) tables[key] = [];
  }
  return tables;
}

function isSafeJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.every((item) => isSafeJsonValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k) || !isSafeJsonValue(v, depth + 1)) return false;
    }
    return true;
  }
  return false;
}

function emptySnapshot(): LocalSnapshot {
  return {
    format: 'cm-asset-360-local',
    version: 1,
    revision: 0,
    updatedAt: new Date().toISOString(),
    tables: createDemo(),
  };
}

let mutationQueue: Promise<unknown> = Promise.resolve();

export function localTransaction<T>(
  change: (tables: Record<string, Row[]>) => Promise<T>,
): Promise<T> {
  const operation = mutationQueue.then(async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const saved = await readSnapshot();
      const snapshot = saved ?? emptySnapshot();
      const tables = ensureTables(structuredClone(snapshot.tables));
      const result = await change(tables);
      const committed = await writeSnapshot(
        {
          ...snapshot,
          tables,
          revision: snapshot.revision + 1,
          updatedAt: new Date().toISOString(),
        },
        saved?.revision,
      );
      if (committed) return result;
    }
    throw new Error('มีการแก้ไขข้อมูลพร้อมกันหลายแท็บ กรุณาลองบันทึกอีกครั้ง');
  });
  mutationQueue = operation.catch(() => {});
  return operation;
}

export async function loadLocal(): Promise<LocalSnapshot> {
  const saved = await readSnapshot();
  if (saved) {
    ensureTables(saved.tables);
    return saved;
  }
  const initial = emptySnapshot();
  if (await writeSnapshot(initial, undefined)) return initial;
  return (await readSnapshot())!;
}

export function subscribeLocal(onChange: () => void): () => void {
  if (!channel) return () => {};
  const listener = () => onChange();
  channel.addEventListener('message', listener);
  return () => channel.removeEventListener('message', listener);
}

export function validateBackup(value: unknown): LocalSnapshot {
  const fail = () => {
    throw new Error('ไฟล์สำรองไม่ถูกต้องหรือเป็นเวอร์ชันที่ไม่รองรับ');
  };
  if (!value || typeof value !== 'object') return fail();
  const snapshot = value as LocalSnapshot;
  if (
    snapshot.format !== 'cm-asset-360-local' ||
    snapshot.version !== 1 ||
    !snapshot.tables ||
    typeof snapshot.tables !== 'object' ||
    Array.isArray(snapshot.tables)
  )
    return fail();
  const allowed = Object.keys(createDemo());
  if (Object.keys(snapshot.tables).some((key) => !allowed.includes(key))) return fail();
  const optionalNewTables = new Set(['stocktake_sessions', 'stocktake_items', 'discovered_devices']);
  for (const key of allowed) {
    const rows = snapshot.tables[key] ?? (optionalNewTables.has(key) ? [] : undefined);
    if (!Array.isArray(rows)) return fail();
    snapshot.tables[key] = rows;
    const ids = new Set<string>();
    for (const row of rows) {
      if (
        !row ||
        typeof row !== 'object' ||
        typeof row.id !== 'string' ||
        !row.id ||
        ids.has(row.id)
      )
        return fail();
      ids.add(row.id);
      if (
        Object.entries(row).some(([k, v]) => {
          if (FORBIDDEN_KEYS.has(k)) return true;
          if (v === null) return false;
          if (['string', 'boolean'].includes(typeof v)) return false;
          if (typeof v === 'number') return !Number.isFinite(v);
          if (JSONB_COLUMNS.has(k)) return !isSafeJsonValue(v, 0);
          return true;
        })
      )
        return fail();
      if (
        key === 'attachments' &&
        (typeof row.path !== 'string' ||
          !/^data:(image\/(jpeg|png|webp)|application\/pdf|text\/plain);base64,/.test(row.path))
      )
        return fail();
    }
  }
  return snapshot;
}

export async function restoreLocal(snapshot: LocalSnapshot): Promise<void> {
  const validated = validateBackup(snapshot);
  // Extract attachment data URLs into the dedicated IndexedDB blobs store for fast runtime operations.
  const clonedAttachments: Row[] = [];
  for (const att of validated.tables.attachments ?? []) {
    const rawPath = String(att.path ?? '');
    if (rawPath.startsWith('data:')) {
      const blobPath = await putLocalBlob(att.id, dataUrlToBlob(rawPath));
      clonedAttachments.push({ ...att, path: blobPath });
    } else {
      clonedAttachments.push(structuredClone(att));
    }
  }
  await localTransaction(async (tables) => {
    for (const key of Object.keys(tables)) {
      tables[key] =
        key === 'attachments' ? clonedAttachments : structuredClone(validated.tables[key]);
    }
  });
}

export async function resetLocal(): Promise<void> {
  await clearLocalBlobs();
  await localTransaction(async (tables) => {
    const fresh = createDemo();
    for (const key of Object.keys(tables)) tables[key] = fresh[key];
  });
}

export async function downloadBackup(): Promise<void> {
  const snapshot = structuredClone(await loadLocal());
  // Hydrate idb-blob:// references back to data URLs so backup JSON stays self-contained & v1 compatible.
  for (const att of snapshot.tables.attachments ?? []) {
    const p = String(att.path ?? '');
    if (p.startsWith(BLOB_PREFIX)) {
      const blob = await getLocalBlob(p);
      att.path = await blobToDataUrl(blob);
    }
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(snapshot)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `CM-Asset-360-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  link.click();
  try {
    localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
  } catch {
    // Ignore storage quota issues.
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

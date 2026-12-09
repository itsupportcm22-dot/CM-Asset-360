export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-HTTPS LAN origins (http://192.168.x.x).
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export async function parseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackError = 'ไม่สามารถอ่านข้อมูลจากเซิร์ฟเวอร์ได้',
): Promise<T> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  const text = await res.text();
  if (!text.trim()) {
    if (!res.ok) throw new Error(fallbackError);
    return {} as T;
  }
  if (ct.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(fallbackError);
    }
  }
  throw new Error(fallbackError);
}

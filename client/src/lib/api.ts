const TOKEN_KEY = 'cashbook_auth_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function uploadReceipt(file: File): Promise<{ url: string; name: string; size: number }> {
  const form = new FormData();
  form.append('file', file);
  return apiFetch('/api/uploads', { method: 'POST', body: form });
}

async function triggerAuthenticatedDownload(url: string, fallbackName: string) {
  const token = getStoredToken();
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    let msg = 'Download failed';
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {}
    throw new Error(msg);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || fallbackName;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function downloadExportFile(
  businessId: string,
  params: Record<string, string | undefined>,
  format: 'pdf' | 'xlsx' | 'csv'
) {
  const search = new URLSearchParams({ format });
  for (const [k, v] of Object.entries(params)) {
    if (v) search.set(k, v);
  }
  await triggerAuthenticatedDownload(
    `/api/businesses/${businessId}/reports/export?${search.toString()}`,
    `cashbook-report.${format}`
  );
}

export async function downloadImportTemplate(businessId: string, bookId: string) {
  await triggerAuthenticatedDownload(
    `/api/businesses/${businessId}/books/${bookId}/import/template`,
    'cashbook-import-template.csv'
  );
}

export async function downloadBusinessBackup(businessId: string) {
  await triggerAuthenticatedDownload(
    `/api/businesses/${businessId}/backup`,
    'cashbook-backup.json'
  );
}

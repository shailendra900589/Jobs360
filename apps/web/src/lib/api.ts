export const PUBLIC_API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
export const SERVER_API_URL = process.env.INTERNAL_API_URL || PUBLIC_API_URL;

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly data: any;

  constructor(status: number, code: string, message: string, data?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit & { token?: string | null; server?: boolean } = {},
): Promise<T> {
  const base = options.server ? SERVER_API_URL : PUBLIC_API_URL;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as Record<string, string> | undefined),
  };

  let token = options.token;
  if (token === undefined && typeof window !== 'undefined') {
    token = localStorage.getItem('kaamsetu_token');
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${base}${path.startsWith('/') ? path : '/' + path}`, {
    ...options,
    headers,
    credentials: 'include',
    cache: options.cache ?? 'no-store',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.code || 'API_ERROR', data.message || 'Request failed', data);
  }
  return data as T;
}

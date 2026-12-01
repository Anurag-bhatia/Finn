/** Talks to the journal server running on the Mac (server/index.mjs). */
export class ApiError extends Error {
  constructor(
    public status: number, // 0 = could not reach the server
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the journal server on your Mac. Check the Mac is on and on the same Wi-Fi.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  me: () => call<{ phone: string }>('GET', '/api/me'),
  check: (phone: string) => call<{ phone: string; registered: boolean }>('POST', '/api/auth/check', { phone }),
  register: (phone: string, pin: string) => call<{ phone: string }>('POST', '/api/auth/register', { phone, pin }),
  login: (phone: string, pin: string) => call<{ phone: string }>('POST', '/api/auth/login', { phone, pin }),
  logout: () => call<object>('POST', '/api/auth/logout'),
  market: <T>(q: { symbol?: string; expiry?: string; date?: string }) =>
    call<T>('GET', `/api/market?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`),
  pull: <T>(since: number) => call<T>('GET', `/api/sync?since=${since}`),
  push: (body: unknown) => call<{ saved: number }>('POST', '/api/sync', body),
};

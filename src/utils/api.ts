let authToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorizedCallback = handler;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(input, {
    ...init,
    headers,
  });

  const urlStr = typeof input === 'string' ? input : input.toString();
  const isAuthAttempt =
    urlStr.includes('/api/auth/login') ||
    urlStr.includes('/api/auth/bootstrap') ||
    urlStr.includes('/api/auth/demo-login');

  if (res.status === 401 && !isAuthAttempt && authToken) {
    authToken = null;
    onUnauthorizedCallback?.();
  }

  return res;
}

export async function parseJsonResponse<T>(res: Response): Promise<T> {
  const raw = await res.text();
  const contentType = res.headers.get('content-type') || '';

  if (!raw.trim()) {
    throw new Error(`Server returned an empty response (HTTP ${res.status}).`);
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    if (
      contentType.includes('text/html') ||
      raw.trimStart().toLowerCase().startsWith('<!doctype') ||
      raw.trimStart().toLowerCase().startsWith('<html')
    ) {
      throw new Error(
        `API returned an HTML page instead of JSON (HTTP ${res.status}). Refresh the page to reconnect to the backend server.`,
      );
    }
    throw new Error(`Invalid JSON response from server (HTTP ${res.status}).`);
  }
}

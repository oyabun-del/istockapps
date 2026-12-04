import type { ApiResponse } from '@istock/shared';

export class AdminApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T>(path: string, payload?: unknown): Promise<T> {
  const response = await fetch('/api/admin' + path, payload === undefined ? { credentials: 'same-origin' } : {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => null) as ApiResponse<T> | null;
  if (!response.ok || !result?.success) {
    throw new AdminApiError(response.status, result?.error?.message ?? 'Не удалось получить данные. Попробуйте ещё раз.');
  }
  return result.data;
}

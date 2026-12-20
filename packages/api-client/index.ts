import type { ApiEnvelope } from '../contracts';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function createApi(baseUrl: string, transport: typeof fetch = fetch) {
  return async function request<T>(
    path: string,
    options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await transport(baseUrl + path, {
        method: options.method || 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach PROJEXA. Check your connection and try again.');
    }

    const result = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
    if (result && !result.success) {
      throw new ApiError(response.status, result.error.code, result.error.message, result.error.details);
    }
    if (!response.ok || !result?.success) {
      throw new ApiError(response.status, 'API_ERROR', 'The service returned an unexpected response.');
    }
    return result.data;
  };
}

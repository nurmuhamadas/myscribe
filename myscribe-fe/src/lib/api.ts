const DEFAULT_API_URL = "http://localhost:8000";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || DEFAULT_API_URL
).replace(/\/+$/, "");

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function isNotFoundError(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 404 || error.status === 422)
  );
}

export async function parseErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const body = (await response.json()) as {
      detail?: string | Array<{ msg?: string }>;
    };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail;
    }
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const firstMessage = body.detail[0]?.msg;
      if (firstMessage) {
        return firstMessage;
      }
    }
  } catch {
    // Ignore JSON parse errors and fall back to default message.
  }
  return fallback;
}

export interface ApiRequestOptions extends RequestInit {
  fallbackError?: string;
}

async function fetchApi(
  path: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const { fallbackError = "Request failed.", ...init } = options;
  const response = await fetch(apiUrl(path), init);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      await parseErrorMessage(response, fallbackError),
    );
  }
  return response;
}

export async function requestJson<T>(
  path: string,
  options?: ApiRequestOptions,
): Promise<T> {
  const response = await fetchApi(path, options);
  return (await response.json()) as T;
}

export async function requestVoid(
  path: string,
  options?: ApiRequestOptions,
): Promise<void> {
  await fetchApi(path, options);
}

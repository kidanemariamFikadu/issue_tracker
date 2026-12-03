/**
 * The single place that talks to the API. Every request carries the session
 * cookie, and a 401 means the session is gone, so callers never have to think
 * about auth headers.
 */

const BASE = import.meta.env.VITE_API_URL ?? '/api';

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Validation problems, keyed by field, for inline form messages. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    const out: Record<string, string> = {};
    for (const item of this.details as FieldError[]) {
      if (item?.field && item.message && !out[item.field]) out[item.field] = item.message;
    }
    return out;
  }
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  /** Set for multipart uploads; the body is passed through untouched. */
  formData?: FormData;
  signal?: AbortSignal;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, formData, signal } = options;

  const response = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    signal,
    ...(formData
      ? { body: formData }
      : body !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const error = (payload as ApiErrorBody | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'error',
      error?.message ?? response.statusText,
      error?.details,
    );
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  delete: <T>(path: string, body?: unknown) => request<T>(path, { method: 'DELETE', body }),
  upload: <T>(path: string, formData: FormData, method: 'POST' | 'PATCH' = 'POST') =>
    request<T>(path, { method, formData }),
};

/** Builds a query string, leaving out empty values so URLs stay readable (FR-4.4). */
export function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

/** NFR-3 - attachments are fetched through the authenticated route. */
export const attachmentUrl = (id: string) => `${BASE}/attachments/${id}`;
export const commentAttachmentUrl = (id: string) => `${BASE}/attachments/comments/${id}`;

/** FR-13.2 / NFR-10 - incident files, behind the incident visibility rule. */
export const incidentAttachmentUrl = (id: string) => `${BASE}/attachments/incidents/${id}`;

export type AttachmentScope = 'issue' | 'comment' | 'incident';
const SCOPE_URL: Record<AttachmentScope, (id: string) => string> = {
  issue: attachmentUrl,
  comment: commentAttachmentUrl,
  incident: incidentAttachmentUrl,
};
/** Download = the plain URL (PDF and text then force a download). */
export const downloadUrl = (id: string, scope: AttachmentScope = 'issue') => SCOPE_URL[scope](id);
/** View = inline; PDF and text need ?view=1, images and video ignore it. */
export const viewUrl = (id: string, scope: AttachmentScope = 'issue') =>
  `${downloadUrl(id, scope)}?view=1`;

/** A link the browser follows itself, such as a CSV export. */
export const apiHref = (path: string) => `${BASE}${path}`;

/** FR-10.1 - a user's profile photo, served from the private disk (NFR-3). */
export const photoUrl = (userId: string) => `${BASE}/auth/users/${userId}/photo`;

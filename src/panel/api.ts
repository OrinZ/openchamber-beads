import { HostRequestError, type HostClient } from '@openchamber/sdk';
import type {
  BeadDetail,
  BeadSummary,
  CreateIssueRequest,
  IssueResponse,
  ListIssuesQuery,
  ListIssuesResponse,
  ServiceErrorCode,
  ServiceErrorResponse,
  UpdateIssueRequest,
  WorkspaceStatusResponse,
} from '../shared/types.ts';

export type PanelApiErrorCode =
  | ServiceErrorCode
  | 'NO_SERVICE'
  | 'DISABLED'
  | 'SERVICE_FAILED'
  | 'HOST_TIMEOUT'
  | 'REQUEST_FAILED';

export class PanelApiError extends Error {
  readonly code: PanelApiErrorCode;
  readonly status?: number;
  readonly current?: BeadDetail;

  constructor(
    code: PanelApiErrorCode,
    message: string,
    status?: number,
    current?: BeadDetail,
  ) {
    super(message);
    this.name = 'PanelApiError';
    this.code = code;
    this.status = status;
    this.current = current;
  }
}

function mapHostError(error: HostRequestError): PanelApiError {
  switch (error.code) {
    case 'NO_SERVICE':
      return new PanelApiError(
        'NO_SERVICE',
        'Beads needs permission to run the local bd service. Approve it in Settings → Extensions.',
      );
    case 'DISABLED':
      return new PanelApiError(
        'DISABLED',
        'The Beads extension is currently paused in Settings → Extensions.',
      );
    case 'SERVICE_FAILED':
      return new PanelApiError(
        'SERVICE_FAILED',
        'The local Beads service failed to start. Check that OpenChamber can run Node and retry.',
      );
    case 'HOST_TIMEOUT':
      return new PanelApiError(
        'HOST_TIMEOUT',
        'Timed out waiting for the local bd service.',
      );
    default:
      return new PanelApiError(
        'REQUEST_FAILED',
        error.message || 'Failed to reach the local Beads service.',
      );
  }
}

function parseBody<T>(raw: string): T | null {
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export class BeadsPanelApi {
  readonly #host: HostClient;

  constructor(host: HostClient) {
    this.#host = host;
  }

  async #request<T>(options: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    query?: Record<string, string>;
    body?: unknown;
  }): Promise<T> {
    let response;
    try {
      response = await this.#host.serviceRequest({
        method: options.method,
        path: options.path,
        query: options.query,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      if (error instanceof HostRequestError) {
        throw mapHostError(error);
      }
      throw new PanelApiError(
        'REQUEST_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }

    if (response.status >= 200 && response.status < 300) {
      const parsed = parseBody<T>(response.body);
      if (parsed === null) {
        throw new PanelApiError(
          'BD_ERROR',
          'The local Beads service returned an invalid JSON response.',
          response.status,
        );
      }
      return parsed;
    }

    const err = parseBody<ServiceErrorResponse>(response.body);
    throw new PanelApiError(
      err?.code ?? 'BD_ERROR',
      err?.message || `Beads service returned HTTP ${response.status}.`,
      response.status,
      err?.current,
    );
  }

  async getWorkspaceStatus(directory: string, refresh = false): Promise<WorkspaceStatusResponse> {
    const query: Record<string, string> = { directory };
    if (refresh) query.refresh = '1';
    return this.#request<WorkspaceStatusResponse>({
      method: 'GET',
      path: '/api/workspace',
      query,
    });
  }

  async listIssues(query: ListIssuesQuery): Promise<BeadSummary[]> {
    const params: Record<string, string> = { directory: query.directory };
    if (query.view) params.view = query.view;
    if (query.type) params.type = query.type;
    if (query.priority !== undefined) params.priority = String(query.priority);

    const data = await this.#request<ListIssuesResponse>({
      method: 'GET',
      path: '/api/issues',
      query: params,
    });
    return data.issues;
  }

  async showIssue(directory: string, id: string): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'GET',
      path: `/api/issues/${encodeURIComponent(id)}`,
      query: { directory },
    });
    return data.issue;
  }

  async createIssue(input: CreateIssueRequest): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'POST',
      path: '/api/issues',
      body: input,
    });
    return data.issue;
  }

  async updateIssue(id: string, patch: UpdateIssueRequest): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'PATCH',
      path: `/api/issues/${encodeURIComponent(id)}`,
      body: patch,
    });
    return data.issue;
  }

  async closeIssue(directory: string, id: string, reason?: string): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'POST',
      path: `/api/issues/${encodeURIComponent(id)}/close`,
      body: { directory, reason },
    });
    return data.issue;
  }

  async reopenIssue(directory: string, id: string, reason?: string): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'POST',
      path: `/api/issues/${encodeURIComponent(id)}/reopen`,
      body: { directory, reason },
    });
    return data.issue;
  }

  async claimIssue(directory: string, id: string): Promise<BeadDetail> {
    const data = await this.#request<IssueResponse>({
      method: 'POST',
      path: `/api/issues/${encodeURIComponent(id)}/claim`,
      body: { directory },
    });
    return data.issue;
  }
}

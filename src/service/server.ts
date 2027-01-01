import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type {
  BeadViewFilter,
  CreateIssueRequest,
  ServiceErrorResponse,
  TransitionIssueRequest,
  UpdateIssueRequest,
} from '../shared/types.ts';
import { BEAD_VIEWS } from '../shared/types.ts';
import type { BdClient } from './bd-client.ts';
import { BdServiceError } from './bd-runner.ts';

const MAX_BODY_BYTES = 64 * 1024;

export type ServiceServerOptions = {
  client: BdClient;
  token: string;
};

function verifyBearerToken(header: string | undefined, expectedToken: string): boolean {
  if (!header || !expectedToken) return false;
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  const supplied = header.slice(prefix.length);
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (suppliedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(suppliedBuf, expectedBuf);
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload, 'utf8'),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let bytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.length;
    if (bytes > MAX_BODY_BYTES) {
      throw new BdServiceError(
        'VALIDATION_ERROR',
        `Request body exceeds ${MAX_BODY_BYTES} bytes.`,
        413,
      );
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new BdServiceError('VALIDATION_ERROR', 'Invalid JSON request body.', 400);
  }
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new BdServiceError('VALIDATION_ERROR', 'Malformed URL path segment.', 400);
  }
}

function parseViewFilter(value: string | null): BeadViewFilter | undefined {
  if (!value) return undefined;
  return (BEAD_VIEWS as readonly string[]).includes(value)
    ? (value as BeadViewFilter)
    : undefined;
}

export function createServiceServer(options: ServiceServerOptions): Server {
  const { client, token } = options;

  return createServer(async (req, res) => {
    try {
      if (!verifyBearerToken(req.headers.authorization, token)) {
        const errorBody: ServiceErrorResponse = {
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid authorization token.',
        };
        sendJson(res, 401, errorBody);
        return;
      }

      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/workspace') {
        const directory = url.searchParams.get('directory') ?? '';
        const forceRefresh = url.searchParams.get('refresh') === '1';
        const status = await client.getWorkspaceStatus(directory, forceRefresh);
        sendJson(res, 200, status);
        return;
      }

      if (method === 'GET' && pathname === '/api/issues') {
        const directory = url.searchParams.get('directory') ?? '';
        const view = parseViewFilter(url.searchParams.get('view'));
        const type = url.searchParams.get('type') ?? undefined;
        const priorityParam = url.searchParams.get('priority');
        const priority =
          priorityParam !== null && priorityParam !== ''
            ? Number(priorityParam)
            : undefined;
        if (
          priority !== undefined &&
          (!Number.isInteger(priority) || priority < 0 || priority > 4)
        ) {
          throw new BdServiceError(
            'VALIDATION_ERROR',
            'Priority must be an integer between 0 and 4.',
            400,
          );
        }
        const issues = await client.listIssues({ directory, view, type, priority });
        sendJson(res, 200, { issues });
        return;
      }

      if (method === 'POST' && pathname === '/api/issues') {
        const body = await readJsonBody<CreateIssueRequest>(req);
        const issue = await client.createIssue(body);
        sendJson(res, 201, { issue });
        return;
      }

      const issueMatch = pathname.match(/^\/api\/issues\/([^/]+)$/);
      if (issueMatch) {
        const id = decodePathSegment(issueMatch[1]);
        if (method === 'GET') {
          const directory = url.searchParams.get('directory') ?? '';
          const issue = await client.showIssue(directory, id);
          sendJson(res, 200, { issue });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody<UpdateIssueRequest>(req);
          const issue = await client.updateIssue(id, body);
          sendJson(res, 200, { issue });
          return;
        }
      }

      const actionMatch = pathname.match(/^\/api\/issues\/([^/]+)\/(close|reopen|claim)$/);
      if (actionMatch && method === 'POST') {
        const id = decodePathSegment(actionMatch[1]);
        const action = actionMatch[2];
        const body = await readJsonBody<TransitionIssueRequest>(req);
        const issue =
          action === 'close'
            ? await client.closeIssue(body.directory ?? '', id, body.reason)
            : action === 'reopen'
              ? await client.reopenIssue(body.directory ?? '', id, body.reason)
              : await client.claimIssue(body.directory ?? '', id);
        sendJson(res, 200, { issue });
        return;
      }

      sendJson(res, 404, {
        code: 'NOT_FOUND',
        message: `Unknown route: ${method} ${pathname}`,
      } satisfies ServiceErrorResponse);
    } catch (error) {
      if (error instanceof BdServiceError) {
        const body: ServiceErrorResponse = {
          code: error.code,
          message: error.message,
          ...(error.current ? { current: error.current } : {}),
        };
        sendJson(res, error.statusCode, body);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, 500, {
        code: 'BD_ERROR',
        message,
      } satisfies ServiceErrorResponse);
    }
  });
}

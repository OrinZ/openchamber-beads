import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type {
  BeadComment,
  BeadDependency,
  BeadDetail,
  BeadPriority,
  BeadSummary,
  BeadsWorkspaceInfo,
  CreateIssueRequest,
  ListIssuesQuery,
  UpdateIssueRequest,
  WorkspaceStatusResponse,
} from '../shared/types.ts';
import {
  BdServiceError,
  DEFAULT_READ_TIMEOUT_MS,
  DEFAULT_WRITE_TIMEOUT_MS,
  extractBdErrorMessage,
  parseBdJson,
  type BdCommandResult,
  type BdRunner,
} from './bd-runner.ts';
import { KeyedQueue } from './queue.ts';

const WORKSPACE_CACHE_TTL_MS = 5_000;
const INLINE_TEXT_THRESHOLD = 4_000;
const MAX_INLINE_FIELD_BYTES = 24_000;
const DEFAULT_LIST_LIMIT = 200;

type WorkspaceCacheEntry = {
  expiresAt: number;
  status: WorkspaceStatusResponse;
};

type RawBeadRecord = Record<string, unknown>;

export type BdClientOptions = {
  runner: BdRunner;
  queue?: KeyedQueue;
  now?: () => number;
};

function isUnknownCommandError(text: string): boolean {
  return /unknown command/i.test(text);
}

function isUnknownFlagError(text: string): boolean {
  return /unknown flag|unknown shorthand flag/i.test(text);
}

function isNotInitializedError(text: string): boolean {
  return /no_beads_directory|no active beads workspace|no beads database|not initialized|no \.beads|cannot find \.beads|bd init/i.test(
    text,
  );
}

function isNotFoundError(text: string): boolean {
  return /not found|no issue found|does not exist|no such issue/i.test(text);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asPriority(value: unknown): BeadPriority {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const n = Math.max(0, Math.min(4, Math.trunc(value)));
    return n as BeadPriority;
  }
  if (typeof value === 'string') {
    const match = value.trim().match(/^p?([0-4])$/i);
    if (match) return Number(match[1]) as BeadPriority;
  }
  return 2;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) {
      result.push(item.trim());
    }
  }
  return result;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeDependency(raw: unknown): BeadDependency | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as RawBeadRecord;
  const id = asOptionalString(record.id) ?? asOptionalString(record.issue_id) ?? asOptionalString(record.depends_on_id);
  if (!id) return null;
  const dependencyType =
    asOptionalString(record.dependency_type) ??
    asOptionalString(record.type) ??
    'related';
  return {
    id,
    title: asOptionalString(record.title),
    status: asOptionalString(record.status),
    issueType: asOptionalString(record.issue_type) ?? asOptionalString(record.issueType),
    priority: record.priority !== undefined ? asPriority(record.priority) : undefined,
    dependencyType,
  };
}

function normalizeComment(raw: unknown, index: number): BeadComment | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as RawBeadRecord;
  const text =
    asOptionalString(record.text) ??
    asOptionalString(record.body) ??
    asOptionalString(record.content) ??
    '';
  const id =
    asOptionalString(record.id) ??
    (typeof record.id === 'number' ? String(record.id) : undefined) ??
    `comment-${index}`;
  return {
    id,
    author: asOptionalString(record.author) ?? asOptionalString(record.created_by),
    text,
    createdAt: asOptionalString(record.created_at) ?? asOptionalString(record.createdAt),
  };
}

export function normalizeBeadSummary(raw: RawBeadRecord): BeadSummary {
  const dependencies = Array.isArray(raw.dependencies) ? raw.dependencies : undefined;
  const dependents = Array.isArray(raw.dependents) ? raw.dependents : undefined;

  return {
    id: asString(raw.id),
    title: asString(raw.title),
    status: asString(raw.status, 'open'),
    issueType: asString(raw.issue_type ?? raw.issueType ?? raw.type, 'task'),
    priority: asPriority(raw.priority),
    assignee: asOptionalString(raw.assignee),
    owner: asOptionalString(raw.owner),
    labels: asStringArray(raw.labels),
    createdAt: asString(raw.created_at ?? raw.createdAt),
    updatedAt: asString(raw.updated_at ?? raw.updatedAt),
    closedAt: asOptionalString(raw.closed_at ?? raw.closedAt),
    parentId: asOptionalString(raw.parent ?? raw.parent_id ?? raw.parentId),
    dependencyCount: asOptionalNumber(raw.dependency_count) ?? dependencies?.length,
    dependentCount: asOptionalNumber(raw.dependent_count) ?? dependents?.length,
  };
}

export function normalizeBeadDetail(
  raw: RawBeadRecord,
  fallbackComments?: BeadComment[],
): BeadDetail {
  const summary = normalizeBeadSummary(raw);
  const rawDeps = Array.isArray(raw.dependencies) ? raw.dependencies : [];
  const rawDependents = Array.isArray(raw.dependents) ? raw.dependents : [];
  const rawComments = Array.isArray(raw.comments) ? raw.comments : [];

  const dependencies = rawDeps
    .map(normalizeDependency)
    .filter((entry): entry is BeadDependency => entry !== null);
  const dependents = rawDependents
    .map(normalizeDependency)
    .filter((entry): entry is BeadDependency => entry !== null);
  const comments =
    rawComments.length > 0
      ? rawComments
          .map((item, idx) => normalizeComment(item, idx))
          .filter((entry): entry is BeadComment => entry !== null)
      : (fallbackComments ?? []);

  return {
    ...summary,
    description: asString(raw.description),
    design: asString(raw.design),
    acceptanceCriteria: asString(raw.acceptance_criteria ?? raw.acceptanceCriteria ?? raw.acceptance),
    notes: asString(raw.notes),
    closeReason: asOptionalString(raw.close_reason ?? raw.closeReason),
    externalRef: asOptionalString(raw.external_ref ?? raw.externalRef),
    dependencies,
    dependents,
    comments,
  };
}

export function validateDirectory(directory: string): string {
  const trimmed = directory.trim();
  if (!trimmed) {
    throw new BdServiceError('VALIDATION_ERROR', 'Missing project directory.', 400);
  }
  return resolve(trimmed);
}

export function validateIssueId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) {
    throw new BdServiceError('VALIDATION_ERROR', 'Missing bead ID.', 400);
  }
  if (trimmed.length > 128) {
    throw new BdServiceError('VALIDATION_ERROR', 'Bead ID is too long.', 400);
  }
  if (trimmed.startsWith('-')) {
    throw new BdServiceError('VALIDATION_ERROR', 'Invalid bead ID.', 400);
  }
  if (/[\s\0-\x1f\x7f]/.test(trimmed)) {
    throw new BdServiceError('VALIDATION_ERROR', 'Bead ID contains invalid characters.', 400);
  }
  return trimmed;
}

function validateInlineFieldLength(name: string, value: string): void {
  if (Buffer.byteLength(value, 'utf8') > MAX_INLINE_FIELD_BYTES) {
    throw new BdServiceError(
      'VALIDATION_ERROR',
      `${name} exceeds the maximum supported length of ${MAX_INLINE_FIELD_BYTES} bytes.`,
      400,
    );
  }
}

async function existsDir(dirPath: string): Promise<boolean> {
  try {
    const info = await stat(dirPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function existsFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

async function findBeadsDirFallback(startDir: string): Promise<BeadsWorkspaceInfo | null> {
  let current = resolve(startDir);
  while (true) {
    const beadsPath = join(current, '.beads');
    if (await existsDir(beadsPath)) {
      return {
        path: beadsPath,
        databasePath: beadsPath,
      };
    }

    // Handle linked git worktrees where `.git` is a file pointing at the common git dir.
    const gitEntry = join(current, '.git');
    if (await existsFile(gitEntry)) {
      try {
        const content = await readFile(gitEntry, 'utf8');
        const match = content.match(/^gitdir:\s*(.+)$/im);
        if (match) {
          const gitDir = resolve(current, match[1].trim());
          const commonDirFile = join(gitDir, 'commondir');
          if (await existsFile(commonDirFile)) {
            const commonRel = (await readFile(commonDirFile, 'utf8')).trim();
            const commonGitDir = resolve(gitDir, commonRel);
            const mainRoot = dirname(commonGitDir);
            const mainBeads = join(mainRoot, '.beads');
            if (await existsDir(mainBeads)) {
              return {
                path: mainBeads,
                databasePath: mainBeads,
              };
            }
          }
        }
      } catch {
        // Ignore git pointer parsing failures
      }
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

async function withTempTextFile<T>(
  prefix: string,
  content: string,
  fn: (filePath: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), `ocbd-${prefix}-`));
  const filePath = join(dir, 'content.md');
  try {
    await writeFile(filePath, content, 'utf8');
    return await fn(filePath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export class BdClient {
  readonly #runner: BdRunner;
  readonly #queue: KeyedQueue;
  readonly #now: () => number;
  readonly #workspaceCache = new Map<string, WorkspaceCacheEntry>();
  #cachedVersion: string | undefined;
  #supportsWhere = true;
  #supportsShowIncludeFlags = true;
  #supportsCommentsCmd = true;

  constructor(options: BdClientOptions) {
    this.#runner = options.runner;
    this.#queue = options.queue ?? new KeyedQueue();
    this.#now = options.now ?? (() => Date.now());
  }

  async #getVersion(): Promise<{ available: boolean; version?: string; errorMessage?: string }> {
    if (this.#cachedVersion) {
      return { available: true, version: this.#cachedVersion };
    }
    const result = await this.#runner.run(['--version'], {
      timeoutMs: DEFAULT_READ_TIMEOUT_MS,
    });
    if (result.enoent) {
      return {
        available: false,
        errorMessage: 'The bd CLI was not found on PATH.',
      };
    }
    if (result.exitCode === 0) {
      const firstLine = result.stdout.trim().split(/\r?\n/)[0]?.trim();
      this.#cachedVersion = firstLine || 'unknown';
      return { available: true, version: this.#cachedVersion };
    }
    // Older bd builds might not support --version cleanly, still treat binary as present if not ENOENT.
    return { available: true };
  }

  async getWorkspaceStatus(directory: string, forceRefresh = false): Promise<WorkspaceStatusResponse> {
    const dir = validateDirectory(directory);
    const cacheKey = process.platform === 'win32' ? dir.toLowerCase() : dir;
    const cached = this.#workspaceCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > this.#now()) {
      return cached.status;
    }

    if (!(await existsDir(dir))) {
      const status: WorkspaceStatusResponse = {
        bdAvailable: true,
        bdVersion: this.#cachedVersion,
        initialized: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Project directory does not exist: ${dir}`,
      };
      return status;
    }

    const versionInfo = await this.#getVersion();
    if (!versionInfo.available) {
      return {
        bdAvailable: false,
        initialized: false,
        errorCode: 'BD_NOT_FOUND',
        errorMessage: versionInfo.errorMessage,
      };
    }

    let workspace: BeadsWorkspaceInfo | null = null;
    let errorMessage: string | undefined;

    if (this.#supportsWhere) {
      const result = await this.#runner.run(['where', '--json'], {
        cwd: dir,
        timeoutMs: DEFAULT_READ_TIMEOUT_MS,
      });

      if (result.enoent) {
        return {
          bdAvailable: false,
          initialized: false,
          errorCode: 'BD_NOT_FOUND',
          errorMessage: 'The bd CLI was not found on PATH.',
        };
      }

      const combined = `${result.stderr}\n${result.stdout}`;
      if (result.exitCode === 0) {
        try {
          const raw = parseBdJson<RawBeadRecord>(result.stdout);
          const beadsPath = asOptionalString(raw.path);
          const databasePath = asOptionalString(raw.database_path) ?? beadsPath;
          if (beadsPath && databasePath) {
            workspace = {
              path: beadsPath,
              databasePath,
              prefix: asOptionalString(raw.prefix),
            };
          }
        } catch {
          workspace = await findBeadsDirFallback(dir);
        }
      } else if (isUnknownCommandError(combined)) {
        this.#supportsWhere = false;
        workspace = await findBeadsDirFallback(dir);
      } else if (isNotInitializedError(combined)) {
        workspace = null;
      } else {
        errorMessage = extractBdErrorMessage(result, 'Failed to inspect Beads workspace.');
      }
    } else {
      workspace = await findBeadsDirFallback(dir);
    }

    const status: WorkspaceStatusResponse = workspace
      ? {
          bdAvailable: true,
          bdVersion: versionInfo.version,
          initialized: true,
          workspace,
        }
      : {
          bdAvailable: true,
          bdVersion: versionInfo.version,
          initialized: false,
          errorCode: errorMessage ? 'BD_ERROR' : 'NOT_INITIALIZED',
          errorMessage:
            errorMessage ?? 'No Beads (.beads/) workspace was found for this project.',
        };

    if (!errorMessage) {
      this.#workspaceCache.set(cacheKey, {
        expiresAt: this.#now() + WORKSPACE_CACHE_TTL_MS,
        status,
      });
    } else {
      this.#workspaceCache.delete(cacheKey);
    }

    return status;
  }

  async #requireWorkspace(directory: string): Promise<{ dir: string; queueKey: string }> {
    const dir = validateDirectory(directory);
    const status = await this.getWorkspaceStatus(dir);
    if (!status.bdAvailable) {
      throw new BdServiceError(
        'BD_NOT_FOUND',
        status.errorMessage ?? 'The bd CLI was not found on PATH.',
        503,
      );
    }
    if (!status.initialized || !status.workspace) {
      throw new BdServiceError(
        status.errorCode ?? 'NOT_INITIALIZED',
        status.errorMessage ?? 'No Beads (.beads/) workspace was found for this project.',
        status.errorCode === 'VALIDATION_ERROR' ? 400 : 404,
      );
    }
    const rawKey = resolve(status.workspace.databasePath);
    const queueKey = process.platform === 'win32' ? rawKey.toLowerCase() : rawKey;
    return { dir, queueKey };
  }

  async #runChecked(
    dir: string,
    args: string[],
    timeoutMs = DEFAULT_READ_TIMEOUT_MS,
  ): Promise<BdCommandResult> {
    const result = await this.#runner.run(args, { cwd: dir, timeoutMs });
    if (result.enoent) {
      throw new BdServiceError('BD_NOT_FOUND', 'The bd CLI was not found on PATH.', 503);
    }
    if (result.timedOut) {
      throw new BdServiceError('BD_ERROR', 'The bd command timed out.', 504 as number);
    }
    if (result.exitCode !== 0) {
      const message = extractBdErrorMessage(result, `bd exited with code ${result.exitCode ?? 'unknown'}.`);
      const cacheKey = process.platform === 'win32' ? dir.toLowerCase() : dir;
      this.#workspaceCache.delete(cacheKey);
      if (isNotInitializedError(message)) {
        throw new BdServiceError('NOT_INITIALIZED', message, 404);
      }
      if (isNotFoundError(message)) {
        throw new BdServiceError('NOT_FOUND', message, 404);
      }
      throw new BdServiceError('BD_ERROR', message, 500);
    }
    return result;
  }

  async listIssues(query: ListIssuesQuery): Promise<BeadSummary[]> {
    const { dir, queueKey } = await this.#requireWorkspace(query.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const view = query.view ?? 'open';
      const args: string[] =
        view === 'ready'
          ? ['ready', '--json', '--limit', String(DEFAULT_LIST_LIMIT)]
          : view === 'all'
            ? ['list', '--all', '--json', '--limit', String(DEFAULT_LIST_LIMIT)]
            : ['list', '--status', view, '--json', '--limit', String(DEFAULT_LIST_LIMIT)];

      if (query.type && query.type.trim()) {
        args.push('--type', query.type.trim());
      }
      if (query.priority !== undefined && Number.isInteger(query.priority) && query.priority >= 0 && query.priority <= 4) {
        args.push('--priority', String(query.priority));
      }

      const result = await this.#runChecked(dir, args, DEFAULT_READ_TIMEOUT_MS);
      const parsed = parseBdJson<unknown>(result.stdout);
      const rows = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as RawBeadRecord).issues)
          ? ((parsed as RawBeadRecord).issues as unknown[])
          : [];

      return rows
        .filter((item): item is RawBeadRecord => Boolean(item && typeof item === 'object'))
        .map(normalizeBeadSummary);
    });
  }

  async #showIssueUnlocked(dir: string, id: string): Promise<BeadDetail> {
    let result: BdCommandResult | null = null;
    if (this.#supportsShowIncludeFlags) {
      const attempt = await this.#runner.run(
        ['show', id, '--include-comments', '--include-dependents', '--json'],
        { cwd: dir, timeoutMs: DEFAULT_READ_TIMEOUT_MS },
      );
      if (attempt.enoent) {
        throw new BdServiceError('BD_NOT_FOUND', 'The bd CLI was not found on PATH.', 503);
      }
      const combined = `${attempt.stderr}\n${attempt.stdout}`;
      if (attempt.exitCode !== 0 && isUnknownFlagError(combined)) {
        this.#supportsShowIncludeFlags = false;
      } else if (attempt.exitCode !== 0) {
        const message = extractBdErrorMessage(attempt, `Failed to load bead ${id}.`);
        if (isNotFoundError(message)) {
          throw new BdServiceError('NOT_FOUND', message, 404);
        }
        throw new BdServiceError('BD_ERROR', message, 500);
      } else {
        result = attempt;
      }
    }

    if (!result) {
      result = await this.#runChecked(dir, ['show', id, '--json'], DEFAULT_READ_TIMEOUT_MS);
    }

    const parsed = parseBdJson<unknown>(result.stdout);
    const raw = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!raw || typeof raw !== 'object') {
      throw new BdServiceError('NOT_FOUND', `Bead ${id} was not found.`, 404);
    }
    const record = raw as RawBeadRecord;

    let fallbackComments: BeadComment[] | undefined;
    if (!Array.isArray(record.comments) && this.#supportsCommentsCmd) {
      const commentsResult = await this.#runner.run(['comments', id, '--json'], {
        cwd: dir,
        timeoutMs: DEFAULT_READ_TIMEOUT_MS,
      });
      if (commentsResult.exitCode === 0) {
        try {
          const parsedComments = parseBdJson<unknown>(commentsResult.stdout);
          if (Array.isArray(parsedComments)) {
            fallbackComments = parsedComments
              .map((entry, idx) => normalizeComment(entry, idx))
              .filter((entry): entry is BeadComment => entry !== null);
          }
        } catch {
          // Ignore optional comment parsing errors
        }
      } else if (isUnknownCommandError(`${commentsResult.stderr}\n${commentsResult.stdout}`)) {
        this.#supportsCommentsCmd = false;
      }
    }

    return normalizeBeadDetail(record, fallbackComments);
  }

  async showIssue(directory: string, rawId: string): Promise<BeadDetail> {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, () => this.#showIssueUnlocked(dir, id));
  }

  async createIssue(input: CreateIssueRequest): Promise<BeadDetail> {
    const title = input.title?.trim() ?? '';
    if (!title) {
      throw new BdServiceError('VALIDATION_ERROR', 'Title is required.', 400);
    }
    if (input.acceptanceCriteria !== undefined) {
      validateInlineFieldLength('Acceptance criteria', input.acceptanceCriteria);
    }
    if (input.notes !== undefined) {
      validateInlineFieldLength('Notes', input.notes);
    }

    const { dir, queueKey } = await this.#requireWorkspace(input.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const description = input.description ?? '';
      const design = input.design ?? '';
      const useBodyFile = description.length > INLINE_TEXT_THRESHOLD;
      const useDesignFile = design.length > INLINE_TEXT_THRESHOLD;

      const execute = async (bodyFile?: string, designFile?: string): Promise<BeadDetail> => {
        const args = ['create', title, '--json'];
        if (input.issueType?.trim()) {
          args.push('--type', input.issueType.trim());
        }
        if (input.priority !== undefined) {
          args.push('--priority', String(asPriority(input.priority)));
        }
        if (input.assignee?.trim()) {
          args.push('--assignee', input.assignee.trim());
        }
        if (input.labels && input.labels.length > 0) {
          const cleanLabels = input.labels.map((label) => label.trim()).filter(Boolean);
          if (cleanLabels.length > 0) {
            args.push('--labels', cleanLabels.join(','));
          }
        }
        if (bodyFile) {
          args.push('--body-file', bodyFile);
        } else if (description) {
          args.push('--description', description);
        }
        if (designFile) {
          args.push('--design-file', designFile);
        } else if (design) {
          args.push('--design', design);
        }
        if (input.acceptanceCriteria) {
          args.push('--acceptance', input.acceptanceCriteria);
        }
        if (input.notes) {
          args.push('--notes', input.notes);
        }

        const result = await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
        const parsed = parseBdJson<unknown>(result.stdout);
        const raw = Array.isArray(parsed) ? parsed[0] : parsed;
        if (!raw || typeof raw !== 'object') {
          throw new BdServiceError('BD_ERROR', 'bd create did not return the created issue.', 500);
        }
        const createdId = asOptionalString((raw as RawBeadRecord).id);
        if (createdId) {
          try {
            return await this.#showIssueUnlocked(dir, createdId);
          } catch {
            return normalizeBeadDetail(raw as RawBeadRecord);
          }
        }
        return normalizeBeadDetail(raw as RawBeadRecord);
      };

      if (useBodyFile && useDesignFile) {
        return withTempTextFile('body', description, (bodyFile) =>
          withTempTextFile('design', design, (designFile) => execute(bodyFile, designFile)),
        );
      }
      if (useBodyFile) {
        return withTempTextFile('body', description, (bodyFile) => execute(bodyFile));
      }
      if (useDesignFile) {
        return withTempTextFile('design', design, (designFile) => execute(undefined, designFile));
      }
      return execute();
    });
  }

  async updateIssue(rawId: string, patch: UpdateIssueRequest): Promise<BeadDetail> {
    const id = validateIssueId(rawId);
    if (patch.title !== undefined && !patch.title.trim()) {
      throw new BdServiceError('VALIDATION_ERROR', 'Title cannot be empty.', 400);
    }
    if (patch.acceptanceCriteria !== undefined) {
      validateInlineFieldLength('Acceptance criteria', patch.acceptanceCriteria);
    }
    if (patch.notes !== undefined) {
      validateInlineFieldLength('Notes', patch.notes);
    }

    const { dir, queueKey } = await this.#requireWorkspace(patch.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const needCurrent =
        (Boolean(patch.expectedUpdatedAt) && !patch.force) ||
        patch.labels !== undefined;

      let current: BeadDetail | undefined;
      if (needCurrent) {
        current = await this.#showIssueUnlocked(dir, id);
        if (
          patch.expectedUpdatedAt &&
          !patch.force &&
          current.updatedAt &&
          current.updatedAt !== patch.expectedUpdatedAt
        ) {
          throw new BdServiceError(
            'CONFLICT',
            'This bead was modified externally since you opened it.',
            409,
            current,
          );
        }
      }

      const description = patch.description;
      const design = patch.design;
      const useBodyFile =
        description !== undefined &&
        (description.length > INLINE_TEXT_THRESHOLD || description === '');
      const useDesignFile =
        design !== undefined && design.length > INLINE_TEXT_THRESHOLD;

      const execute = async (bodyFile?: string, designFile?: string): Promise<BeadDetail> => {
        const args = ['update', id, '--json'];
        let hasMutation = false;

        if (patch.title !== undefined) {
          args.push('--title', patch.title.trim());
          hasMutation = true;
        }
        if (patch.status !== undefined && patch.status.trim()) {
          args.push('--status', patch.status.trim());
          hasMutation = true;
        }
        if (patch.issueType !== undefined && patch.issueType.trim()) {
          args.push('--type', patch.issueType.trim());
          hasMutation = true;
        }
        if (patch.priority !== undefined) {
          args.push('--priority', String(asPriority(patch.priority)));
          hasMutation = true;
        }
        if (patch.assignee !== undefined) {
          args.push('--assignee', patch.assignee.trim());
          hasMutation = true;
        }
        if (description !== undefined) {
          if (bodyFile) {
            args.push('--body-file', bodyFile);
            if (description === '') {
              args.push('--allow-empty-description');
            }
          } else {
            args.push('--description', description);
          }
          hasMutation = true;
        }
        if (design !== undefined) {
          if (designFile) {
            args.push('--design-file', designFile);
          } else {
            args.push('--design', design);
          }
          hasMutation = true;
        }
        if (patch.acceptanceCriteria !== undefined) {
          args.push('--acceptance', patch.acceptanceCriteria);
          hasMutation = true;
        }
        if (patch.notes !== undefined) {
          args.push('--notes', patch.notes);
          hasMutation = true;
        }
        if (patch.labels !== undefined) {
          const desired = new Set(patch.labels.map((label) => label.trim()).filter(Boolean));
          const existing = new Set(current?.labels ?? []);
          for (const label of desired) {
            if (!existing.has(label)) {
              args.push('--add-label', label);
              hasMutation = true;
            }
          }
          for (const label of existing) {
            if (!desired.has(label)) {
              args.push('--remove-label', label);
              hasMutation = true;
            }
          }
        }

        if (!hasMutation) {
          return current ?? (await this.#showIssueUnlocked(dir, id));
        }

        await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
        return this.#showIssueUnlocked(dir, id);
      };

      if (useBodyFile && useDesignFile) {
        return withTempTextFile('body', description!, (bodyFile) =>
          withTempTextFile('design', design!, (designFile) => execute(bodyFile, designFile)),
        );
      }
      if (useBodyFile) {
        return withTempTextFile('body', description!, (bodyFile) => execute(bodyFile));
      }
      if (useDesignFile) {
        return withTempTextFile('design', design!, (designFile) => execute(undefined, designFile));
      }
      return execute();
    });
  }

  async closeIssue(directory: string, rawId: string, reason?: string): Promise<BeadDetail> {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      const args = ['close', id, '--json'];
      if (reason && reason.trim()) {
        args.push('--reason', reason.trim());
      }
      await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }

  async reopenIssue(directory: string, rawId: string, reason?: string): Promise<BeadDetail> {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      const args = ['reopen', id, '--json'];
      if (reason && reason.trim()) {
        args.push('--reason', reason.trim());
      }
      await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }

  async claimIssue(directory: string, rawId: string): Promise<BeadDetail> {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      await this.#runChecked(dir, ['update', id, '--claim', '--json'], DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }
}

// src/service/bd-client.ts
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// src/service/bd-runner.ts
import { spawn } from "node:child_process";
var DEFAULT_READ_TIMEOUT_MS = 15e3;
var DEFAULT_WRITE_TIMEOUT_MS = 3e4;
var DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
var BdServiceError = class extends Error {
  code;
  statusCode;
  current;
  constructor(code, message, statusCode, current) {
    super(message);
    this.name = "BdServiceError";
    this.code = code;
    this.statusCode = statusCode;
    this.current = current;
  }
};
function createSpawnBdRunner(binary = "bd") {
  return {
    run(args, options = {}) {
      const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
      const maxBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
      return new Promise((resolve2) => {
        let settled = false;
        let timedOut = false;
        let stdoutBytes = 0;
        let stderrBytes = 0;
        const stdoutChunks = [];
        const stderrChunks = [];
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve2(result);
        };
        let child;
        try {
          child = spawn(binary, args, {
            cwd: options.cwd,
            shell: false,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"]
          });
        } catch (error) {
          const err = error;
          finish({
            exitCode: null,
            stdout: "",
            stderr: "",
            timedOut: false,
            enoent: err.code === "ENOENT",
            errorMessage: err.message
          });
          return;
        }
        const timer = setTimeout(() => {
          timedOut = true;
          try {
            child.kill("SIGTERM");
          } catch {
          }
          setTimeout(() => {
            if (!settled) {
              try {
                child.kill("SIGKILL");
              } catch {
              }
            }
          }, 1e3).unref();
        }, timeoutMs);
        child.stdout.on("data", (chunk) => {
          if (stdoutBytes >= maxBytes) return;
          const remaining = maxBytes - stdoutBytes;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stdoutChunks.push(slice);
          stdoutBytes += slice.length;
        });
        child.stderr.on("data", (chunk) => {
          if (stderrBytes >= maxBytes) return;
          const remaining = maxBytes - stderrBytes;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stderrChunks.push(slice);
          stderrBytes += slice.length;
        });
        child.on("error", (error) => {
          finish({
            exitCode: null,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
            timedOut,
            enoent: error.code === "ENOENT",
            errorMessage: error.message
          });
        });
        child.on("close", (code) => {
          finish({
            exitCode: code,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
            timedOut,
            enoent: false
          });
        });
      });
    }
  };
}
function parseBdJson(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new BdServiceError("BD_ERROR", "bd returned empty JSON output.", 500);
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const objStart = trimmed.indexOf("{");
    const arrStart = trimmed.indexOf("[");
    let start = -1;
    if (objStart >= 0 && arrStart >= 0) {
      start = Math.min(objStart, arrStart);
    } else {
      start = Math.max(objStart, arrStart);
    }
    if (start > 0) {
      const candidate = trimmed.slice(start);
      try {
        return JSON.parse(candidate);
      } catch {
      }
    }
    throw new BdServiceError(
      "BD_ERROR",
      `Failed to parse JSON output from bd: ${trimmed.slice(0, 200)}`,
      500
    );
  }
}
function extractBdErrorMessage(result, fallback) {
  const stderr = result.stderr.trim();
  if (stderr) {
    const parsed = tryExtractJsonError(stderr);
    return parsed ?? stderr.slice(0, 500);
  }
  const stdout = result.stdout.trim();
  if (stdout) {
    const parsed = tryExtractJsonError(stdout);
    return parsed ?? stdout.slice(0, 500);
  }
  if (result.errorMessage) return result.errorMessage;
  if (result.timedOut) return "bd command timed out.";
  return fallback;
}
function tryExtractJsonError(text) {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
  }
  return null;
}

// src/service/queue.ts
var KeyedQueue = class {
  #tails = /* @__PURE__ */ new Map();
  enqueue(key, task) {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    let tail;
    const run = previous.then(task, task);
    const cleanup = () => {
      if (this.#tails.get(key) === tail) {
        this.#tails.delete(key);
      }
    };
    tail = run.then(cleanup, cleanup);
    this.#tails.set(key, tail);
    return run;
  }
  get activeCount() {
    return this.#tails.size;
  }
};

// src/service/bd-client.ts
var WORKSPACE_CACHE_TTL_MS = 5e3;
var INLINE_TEXT_THRESHOLD = 4e3;
var MAX_INLINE_FIELD_BYTES = 24e3;
var DEFAULT_LIST_LIMIT = 200;
function isUnknownCommandError(text) {
  return /unknown command/i.test(text);
}
function isUnknownFlagError(text) {
  return /unknown flag|unknown shorthand flag/i.test(text);
}
function isNotInitializedError(text) {
  return /no_beads_directory|no active beads workspace|no beads database|not initialized|no \.beads|cannot find \.beads|bd init/i.test(
    text
  );
}
function isNotFoundError(text) {
  return /not found|no issue found|does not exist|no such issue/i.test(text);
}
function asString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}
function asOptionalString(value) {
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function asPriority(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const n = Math.max(0, Math.min(4, Math.trunc(value)));
    return n;
  }
  if (typeof value === "string") {
    const match = value.trim().match(/^p?([0-4])$/i);
    if (match) return Number(match[1]);
  }
  return 2;
}
function asStringArray(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim()) {
      result.push(item.trim());
    }
  }
  return result;
}
function asOptionalNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function normalizeDependency(raw) {
  if (!raw || typeof raw !== "object") return null;
  const record = raw;
  const id = asOptionalString(record.id) ?? asOptionalString(record.issue_id) ?? asOptionalString(record.depends_on_id);
  if (!id) return null;
  const dependencyType = asOptionalString(record.dependency_type) ?? asOptionalString(record.type) ?? "related";
  return {
    id,
    title: asOptionalString(record.title),
    status: asOptionalString(record.status),
    issueType: asOptionalString(record.issue_type) ?? asOptionalString(record.issueType),
    priority: record.priority !== void 0 ? asPriority(record.priority) : void 0,
    dependencyType
  };
}
function normalizeComment(raw, index) {
  if (!raw || typeof raw !== "object") return null;
  const record = raw;
  const text = asOptionalString(record.text) ?? asOptionalString(record.body) ?? asOptionalString(record.content) ?? "";
  const id = asOptionalString(record.id) ?? (typeof record.id === "number" ? String(record.id) : void 0) ?? `comment-${index}`;
  return {
    id,
    author: asOptionalString(record.author) ?? asOptionalString(record.created_by),
    text,
    createdAt: asOptionalString(record.created_at) ?? asOptionalString(record.createdAt)
  };
}
function normalizeBeadSummary(raw) {
  const dependencies = Array.isArray(raw.dependencies) ? raw.dependencies : void 0;
  const dependents = Array.isArray(raw.dependents) ? raw.dependents : void 0;
  return {
    id: asString(raw.id),
    title: asString(raw.title),
    status: asString(raw.status, "open"),
    issueType: asString(raw.issue_type ?? raw.issueType ?? raw.type, "task"),
    priority: asPriority(raw.priority),
    assignee: asOptionalString(raw.assignee),
    owner: asOptionalString(raw.owner),
    labels: asStringArray(raw.labels),
    createdAt: asString(raw.created_at ?? raw.createdAt),
    updatedAt: asString(raw.updated_at ?? raw.updatedAt),
    closedAt: asOptionalString(raw.closed_at ?? raw.closedAt),
    parentId: asOptionalString(raw.parent ?? raw.parent_id ?? raw.parentId),
    dependencyCount: asOptionalNumber(raw.dependency_count) ?? dependencies?.length,
    dependentCount: asOptionalNumber(raw.dependent_count) ?? dependents?.length
  };
}
function normalizeBeadDetail(raw, fallbackComments) {
  const summary = normalizeBeadSummary(raw);
  const rawDeps = Array.isArray(raw.dependencies) ? raw.dependencies : [];
  const rawDependents = Array.isArray(raw.dependents) ? raw.dependents : [];
  const rawComments = Array.isArray(raw.comments) ? raw.comments : [];
  const dependencies = rawDeps.map(normalizeDependency).filter((entry) => entry !== null);
  const dependents = rawDependents.map(normalizeDependency).filter((entry) => entry !== null);
  const comments = rawComments.length > 0 ? rawComments.map((item, idx) => normalizeComment(item, idx)).filter((entry) => entry !== null) : fallbackComments ?? [];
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
    comments
  };
}
function validateDirectory(directory) {
  const trimmed = directory.trim();
  if (!trimmed) {
    throw new BdServiceError("VALIDATION_ERROR", "Missing project directory.", 400);
  }
  return resolve(trimmed);
}
function validateIssueId(id) {
  const trimmed = id.trim();
  if (!trimmed) {
    throw new BdServiceError("VALIDATION_ERROR", "Missing bead ID.", 400);
  }
  if (trimmed.length > 128) {
    throw new BdServiceError("VALIDATION_ERROR", "Bead ID is too long.", 400);
  }
  if (trimmed.startsWith("-")) {
    throw new BdServiceError("VALIDATION_ERROR", "Invalid bead ID.", 400);
  }
  if (/[\s\0-\x1f\x7f]/.test(trimmed)) {
    throw new BdServiceError("VALIDATION_ERROR", "Bead ID contains invalid characters.", 400);
  }
  return trimmed;
}
function validateInlineFieldLength(name, value) {
  if (Buffer.byteLength(value, "utf8") > MAX_INLINE_FIELD_BYTES) {
    throw new BdServiceError(
      "VALIDATION_ERROR",
      `${name} exceeds the maximum supported length of ${MAX_INLINE_FIELD_BYTES} bytes.`,
      400
    );
  }
}
async function existsDir(dirPath) {
  try {
    const info = await stat(dirPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}
async function existsFile(filePath) {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}
async function findBeadsDirFallback(startDir) {
  let current = resolve(startDir);
  while (true) {
    const beadsPath = join(current, ".beads");
    if (await existsDir(beadsPath)) {
      return {
        path: beadsPath,
        databasePath: beadsPath
      };
    }
    const gitEntry = join(current, ".git");
    if (await existsFile(gitEntry)) {
      try {
        const content = await readFile(gitEntry, "utf8");
        const match = content.match(/^gitdir:\s*(.+)$/im);
        if (match) {
          const gitDir = resolve(current, match[1].trim());
          const commonDirFile = join(gitDir, "commondir");
          if (await existsFile(commonDirFile)) {
            const commonRel = (await readFile(commonDirFile, "utf8")).trim();
            const commonGitDir = resolve(gitDir, commonRel);
            const mainRoot = dirname(commonGitDir);
            const mainBeads = join(mainRoot, ".beads");
            if (await existsDir(mainBeads)) {
              return {
                path: mainBeads,
                databasePath: mainBeads
              };
            }
          }
        }
      } catch {
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}
async function withTempTextFile(prefix, content, fn) {
  const dir = await mkdtemp(join(tmpdir(), `ocbd-${prefix}-`));
  const filePath = join(dir, "content.md");
  try {
    await writeFile(filePath, content, "utf8");
    return await fn(filePath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
var BdClient = class {
  #runner;
  #queue;
  #now;
  #workspaceCache = /* @__PURE__ */ new Map();
  #cachedVersion;
  #supportsWhere = true;
  #supportsShowIncludeFlags = true;
  #supportsCommentsCmd = true;
  constructor(options) {
    this.#runner = options.runner;
    this.#queue = options.queue ?? new KeyedQueue();
    this.#now = options.now ?? (() => Date.now());
  }
  async #getVersion() {
    if (this.#cachedVersion) {
      return { available: true, version: this.#cachedVersion };
    }
    const result = await this.#runner.run(["--version"], {
      timeoutMs: DEFAULT_READ_TIMEOUT_MS
    });
    if (result.enoent) {
      return {
        available: false,
        errorMessage: "The bd CLI was not found on PATH."
      };
    }
    if (result.exitCode === 0) {
      const firstLine = result.stdout.trim().split(/\r?\n/)[0]?.trim();
      this.#cachedVersion = firstLine || "unknown";
      return { available: true, version: this.#cachedVersion };
    }
    return { available: true };
  }
  async getWorkspaceStatus(directory, forceRefresh = false) {
    const dir = validateDirectory(directory);
    const cacheKey = process.platform === "win32" ? dir.toLowerCase() : dir;
    const cached = this.#workspaceCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > this.#now()) {
      return cached.status;
    }
    if (!await existsDir(dir)) {
      const status2 = {
        bdAvailable: true,
        bdVersion: this.#cachedVersion,
        initialized: false,
        errorCode: "VALIDATION_ERROR",
        errorMessage: `Project directory does not exist: ${dir}`
      };
      return status2;
    }
    const versionInfo = await this.#getVersion();
    if (!versionInfo.available) {
      return {
        bdAvailable: false,
        initialized: false,
        errorCode: "BD_NOT_FOUND",
        errorMessage: versionInfo.errorMessage
      };
    }
    let workspace = null;
    let errorMessage;
    if (this.#supportsWhere) {
      const result = await this.#runner.run(["where", "--json"], {
        cwd: dir,
        timeoutMs: DEFAULT_READ_TIMEOUT_MS
      });
      if (result.enoent) {
        return {
          bdAvailable: false,
          initialized: false,
          errorCode: "BD_NOT_FOUND",
          errorMessage: "The bd CLI was not found on PATH."
        };
      }
      const combined = `${result.stderr}
${result.stdout}`;
      if (result.exitCode === 0) {
        try {
          const raw = parseBdJson(result.stdout);
          const beadsPath = asOptionalString(raw.path);
          const databasePath = asOptionalString(raw.database_path) ?? beadsPath;
          if (beadsPath && databasePath) {
            workspace = {
              path: beadsPath,
              databasePath,
              prefix: asOptionalString(raw.prefix)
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
        errorMessage = extractBdErrorMessage(result, "Failed to inspect Beads workspace.");
      }
    } else {
      workspace = await findBeadsDirFallback(dir);
    }
    const status = workspace ? {
      bdAvailable: true,
      bdVersion: versionInfo.version,
      initialized: true,
      workspace
    } : {
      bdAvailable: true,
      bdVersion: versionInfo.version,
      initialized: false,
      errorCode: errorMessage ? "BD_ERROR" : "NOT_INITIALIZED",
      errorMessage: errorMessage ?? "No Beads (.beads/) workspace was found for this project."
    };
    if (!errorMessage) {
      this.#workspaceCache.set(cacheKey, {
        expiresAt: this.#now() + WORKSPACE_CACHE_TTL_MS,
        status
      });
    } else {
      this.#workspaceCache.delete(cacheKey);
    }
    return status;
  }
  async #requireWorkspace(directory) {
    const dir = validateDirectory(directory);
    const status = await this.getWorkspaceStatus(dir);
    if (!status.bdAvailable) {
      throw new BdServiceError(
        "BD_NOT_FOUND",
        status.errorMessage ?? "The bd CLI was not found on PATH.",
        503
      );
    }
    if (!status.initialized || !status.workspace) {
      throw new BdServiceError(
        status.errorCode ?? "NOT_INITIALIZED",
        status.errorMessage ?? "No Beads (.beads/) workspace was found for this project.",
        status.errorCode === "VALIDATION_ERROR" ? 400 : 404
      );
    }
    const rawKey = resolve(status.workspace.databasePath);
    const queueKey = process.platform === "win32" ? rawKey.toLowerCase() : rawKey;
    return { dir, queueKey };
  }
  async #runChecked(dir, args, timeoutMs = DEFAULT_READ_TIMEOUT_MS) {
    const result = await this.#runner.run(args, { cwd: dir, timeoutMs });
    if (result.enoent) {
      throw new BdServiceError("BD_NOT_FOUND", "The bd CLI was not found on PATH.", 503);
    }
    if (result.timedOut) {
      throw new BdServiceError("BD_ERROR", "The bd command timed out.", 504);
    }
    if (result.exitCode !== 0) {
      const message = extractBdErrorMessage(result, `bd exited with code ${result.exitCode ?? "unknown"}.`);
      const cacheKey = process.platform === "win32" ? dir.toLowerCase() : dir;
      this.#workspaceCache.delete(cacheKey);
      if (isNotInitializedError(message)) {
        throw new BdServiceError("NOT_INITIALIZED", message, 404);
      }
      if (isNotFoundError(message)) {
        throw new BdServiceError("NOT_FOUND", message, 404);
      }
      throw new BdServiceError("BD_ERROR", message, 500);
    }
    return result;
  }
  async listIssues(query) {
    const { dir, queueKey } = await this.#requireWorkspace(query.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const view = query.view ?? "open";
      const args = view === "ready" ? ["ready", "--json", "--limit", String(DEFAULT_LIST_LIMIT)] : view === "all" ? ["list", "--all", "--json", "--limit", String(DEFAULT_LIST_LIMIT)] : ["list", "--status", view, "--json", "--limit", String(DEFAULT_LIST_LIMIT)];
      if (query.type && query.type.trim()) {
        args.push("--type", query.type.trim());
      }
      if (query.priority !== void 0 && Number.isInteger(query.priority) && query.priority >= 0 && query.priority <= 4) {
        args.push("--priority", String(query.priority));
      }
      const result = await this.#runChecked(dir, args, DEFAULT_READ_TIMEOUT_MS);
      const parsed = parseBdJson(result.stdout);
      const rows = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.issues) ? parsed.issues : [];
      return rows.filter((item) => Boolean(item && typeof item === "object")).map(normalizeBeadSummary);
    });
  }
  async #showIssueUnlocked(dir, id) {
    let result = null;
    if (this.#supportsShowIncludeFlags) {
      const attempt = await this.#runner.run(
        ["show", id, "--include-comments", "--include-dependents", "--json"],
        { cwd: dir, timeoutMs: DEFAULT_READ_TIMEOUT_MS }
      );
      if (attempt.enoent) {
        throw new BdServiceError("BD_NOT_FOUND", "The bd CLI was not found on PATH.", 503);
      }
      const combined = `${attempt.stderr}
${attempt.stdout}`;
      if (attempt.exitCode !== 0 && isUnknownFlagError(combined)) {
        this.#supportsShowIncludeFlags = false;
      } else if (attempt.exitCode !== 0) {
        const message = extractBdErrorMessage(attempt, `Failed to load bead ${id}.`);
        if (isNotFoundError(message)) {
          throw new BdServiceError("NOT_FOUND", message, 404);
        }
        throw new BdServiceError("BD_ERROR", message, 500);
      } else {
        result = attempt;
      }
    }
    if (!result) {
      result = await this.#runChecked(dir, ["show", id, "--json"], DEFAULT_READ_TIMEOUT_MS);
    }
    const parsed = parseBdJson(result.stdout);
    const raw = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!raw || typeof raw !== "object") {
      throw new BdServiceError("NOT_FOUND", `Bead ${id} was not found.`, 404);
    }
    const record = raw;
    let fallbackComments;
    if (!Array.isArray(record.comments) && this.#supportsCommentsCmd) {
      const commentsResult = await this.#runner.run(["comments", id, "--json"], {
        cwd: dir,
        timeoutMs: DEFAULT_READ_TIMEOUT_MS
      });
      if (commentsResult.exitCode === 0) {
        try {
          const parsedComments = parseBdJson(commentsResult.stdout);
          if (Array.isArray(parsedComments)) {
            fallbackComments = parsedComments.map((entry, idx) => normalizeComment(entry, idx)).filter((entry) => entry !== null);
          }
        } catch {
        }
      } else if (isUnknownCommandError(`${commentsResult.stderr}
${commentsResult.stdout}`)) {
        this.#supportsCommentsCmd = false;
      }
    }
    return normalizeBeadDetail(record, fallbackComments);
  }
  async showIssue(directory, rawId) {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, () => this.#showIssueUnlocked(dir, id));
  }
  async createIssue(input) {
    const title = input.title?.trim() ?? "";
    if (!title) {
      throw new BdServiceError("VALIDATION_ERROR", "Title is required.", 400);
    }
    if (input.acceptanceCriteria !== void 0) {
      validateInlineFieldLength("Acceptance criteria", input.acceptanceCriteria);
    }
    if (input.notes !== void 0) {
      validateInlineFieldLength("Notes", input.notes);
    }
    const { dir, queueKey } = await this.#requireWorkspace(input.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const description = input.description ?? "";
      const design = input.design ?? "";
      const useBodyFile = description.length > INLINE_TEXT_THRESHOLD;
      const useDesignFile = design.length > INLINE_TEXT_THRESHOLD;
      const execute = async (bodyFile, designFile) => {
        const args = ["create", title, "--json"];
        if (input.issueType?.trim()) {
          args.push("--type", input.issueType.trim());
        }
        if (input.priority !== void 0) {
          args.push("--priority", String(asPriority(input.priority)));
        }
        if (input.assignee?.trim()) {
          args.push("--assignee", input.assignee.trim());
        }
        if (input.labels && input.labels.length > 0) {
          const cleanLabels = input.labels.map((label) => label.trim()).filter(Boolean);
          if (cleanLabels.length > 0) {
            args.push("--labels", cleanLabels.join(","));
          }
        }
        if (bodyFile) {
          args.push("--body-file", bodyFile);
        } else if (description) {
          args.push("--description", description);
        }
        if (designFile) {
          args.push("--design-file", designFile);
        } else if (design) {
          args.push("--design", design);
        }
        if (input.acceptanceCriteria) {
          args.push("--acceptance", input.acceptanceCriteria);
        }
        if (input.notes) {
          args.push("--notes", input.notes);
        }
        const result = await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
        const parsed = parseBdJson(result.stdout);
        const raw = Array.isArray(parsed) ? parsed[0] : parsed;
        if (!raw || typeof raw !== "object") {
          throw new BdServiceError("BD_ERROR", "bd create did not return the created issue.", 500);
        }
        const createdId = asOptionalString(raw.id);
        if (createdId) {
          try {
            return await this.#showIssueUnlocked(dir, createdId);
          } catch {
            return normalizeBeadDetail(raw);
          }
        }
        return normalizeBeadDetail(raw);
      };
      if (useBodyFile && useDesignFile) {
        return withTempTextFile(
          "body",
          description,
          (bodyFile) => withTempTextFile("design", design, (designFile) => execute(bodyFile, designFile))
        );
      }
      if (useBodyFile) {
        return withTempTextFile("body", description, (bodyFile) => execute(bodyFile));
      }
      if (useDesignFile) {
        return withTempTextFile("design", design, (designFile) => execute(void 0, designFile));
      }
      return execute();
    });
  }
  async updateIssue(rawId, patch) {
    const id = validateIssueId(rawId);
    if (patch.title !== void 0 && !patch.title.trim()) {
      throw new BdServiceError("VALIDATION_ERROR", "Title cannot be empty.", 400);
    }
    if (patch.acceptanceCriteria !== void 0) {
      validateInlineFieldLength("Acceptance criteria", patch.acceptanceCriteria);
    }
    if (patch.notes !== void 0) {
      validateInlineFieldLength("Notes", patch.notes);
    }
    const { dir, queueKey } = await this.#requireWorkspace(patch.directory);
    return this.#queue.enqueue(queueKey, async () => {
      const needCurrent = Boolean(patch.expectedUpdatedAt) && !patch.force || patch.labels !== void 0;
      let current;
      if (needCurrent) {
        current = await this.#showIssueUnlocked(dir, id);
        if (patch.expectedUpdatedAt && !patch.force && current.updatedAt && current.updatedAt !== patch.expectedUpdatedAt) {
          throw new BdServiceError(
            "CONFLICT",
            "This bead was modified externally since you opened it.",
            409,
            current
          );
        }
      }
      const description = patch.description;
      const design = patch.design;
      const useBodyFile = description !== void 0 && (description.length > INLINE_TEXT_THRESHOLD || description === "");
      const useDesignFile = design !== void 0 && design.length > INLINE_TEXT_THRESHOLD;
      const execute = async (bodyFile, designFile) => {
        const args = ["update", id, "--json"];
        let hasMutation = false;
        if (patch.title !== void 0) {
          args.push("--title", patch.title.trim());
          hasMutation = true;
        }
        if (patch.status !== void 0 && patch.status.trim()) {
          args.push("--status", patch.status.trim());
          hasMutation = true;
        }
        if (patch.issueType !== void 0 && patch.issueType.trim()) {
          args.push("--type", patch.issueType.trim());
          hasMutation = true;
        }
        if (patch.priority !== void 0) {
          args.push("--priority", String(asPriority(patch.priority)));
          hasMutation = true;
        }
        if (patch.assignee !== void 0) {
          args.push("--assignee", patch.assignee.trim());
          hasMutation = true;
        }
        if (description !== void 0) {
          if (bodyFile) {
            args.push("--body-file", bodyFile);
            if (description === "") {
              args.push("--allow-empty-description");
            }
          } else {
            args.push("--description", description);
          }
          hasMutation = true;
        }
        if (design !== void 0) {
          if (designFile) {
            args.push("--design-file", designFile);
          } else {
            args.push("--design", design);
          }
          hasMutation = true;
        }
        if (patch.acceptanceCriteria !== void 0) {
          args.push("--acceptance", patch.acceptanceCriteria);
          hasMutation = true;
        }
        if (patch.notes !== void 0) {
          args.push("--notes", patch.notes);
          hasMutation = true;
        }
        if (patch.labels !== void 0) {
          const desired = new Set(patch.labels.map((label) => label.trim()).filter(Boolean));
          const existing = new Set(current?.labels ?? []);
          for (const label of desired) {
            if (!existing.has(label)) {
              args.push("--add-label", label);
              hasMutation = true;
            }
          }
          for (const label of existing) {
            if (!desired.has(label)) {
              args.push("--remove-label", label);
              hasMutation = true;
            }
          }
        }
        if (!hasMutation) {
          return current ?? await this.#showIssueUnlocked(dir, id);
        }
        await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
        return this.#showIssueUnlocked(dir, id);
      };
      if (useBodyFile && useDesignFile) {
        return withTempTextFile(
          "body",
          description,
          (bodyFile) => withTempTextFile("design", design, (designFile) => execute(bodyFile, designFile))
        );
      }
      if (useBodyFile) {
        return withTempTextFile("body", description, (bodyFile) => execute(bodyFile));
      }
      if (useDesignFile) {
        return withTempTextFile("design", design, (designFile) => execute(void 0, designFile));
      }
      return execute();
    });
  }
  async closeIssue(directory, rawId, reason) {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      const args = ["close", id, "--json"];
      if (reason && reason.trim()) {
        args.push("--reason", reason.trim());
      }
      await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }
  async reopenIssue(directory, rawId, reason) {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      const args = ["reopen", id, "--json"];
      if (reason && reason.trim()) {
        args.push("--reason", reason.trim());
      }
      await this.#runChecked(dir, args, DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }
  async claimIssue(directory, rawId) {
    const id = validateIssueId(rawId);
    const { dir, queueKey } = await this.#requireWorkspace(directory);
    return this.#queue.enqueue(queueKey, async () => {
      await this.#runChecked(dir, ["update", id, "--claim", "--json"], DEFAULT_WRITE_TIMEOUT_MS);
      return this.#showIssueUnlocked(dir, id);
    });
  }
};

// src/service/server.ts
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

// src/shared/types.ts
var BEAD_VIEWS = [
  "ready",
  "open",
  "in_progress",
  "closed",
  "all"
];

// src/service/server.ts
var MAX_BODY_BYTES = 64 * 1024;
function verifyBearerToken(header, expectedToken) {
  if (!header || !expectedToken) return false;
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const supplied = header.slice(prefix.length);
  const suppliedBuf = Buffer.from(supplied, "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  if (suppliedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(suppliedBuf, expectedBuf);
}
function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload, "utf8"),
    "cache-control": "no-store"
  });
  res.end(payload);
}
async function readJsonBody(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.length;
    if (bytes > MAX_BODY_BYTES) {
      throw new BdServiceError(
        "VALIDATION_ERROR",
        `Request body exceeds ${MAX_BODY_BYTES} bytes.`,
        413
      );
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new BdServiceError("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }
}
function decodePathSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new BdServiceError("VALIDATION_ERROR", "Malformed URL path segment.", 400);
  }
}
function parseViewFilter(value) {
  if (!value) return void 0;
  return BEAD_VIEWS.includes(value) ? value : void 0;
}
function createServiceServer(options) {
  const { client: client2, token: token2 } = options;
  return createServer(async (req, res) => {
    try {
      if (!verifyBearerToken(req.headers.authorization, token2)) {
        const errorBody = {
          code: "UNAUTHORIZED",
          message: "Missing or invalid authorization token."
        };
        sendJson(res, 401, errorBody);
        return;
      }
      const method = req.method ?? "GET";
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;
      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, { ok: true });
        return;
      }
      if (method === "GET" && pathname === "/api/workspace") {
        const directory = url.searchParams.get("directory") ?? "";
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const status = await client2.getWorkspaceStatus(directory, forceRefresh);
        sendJson(res, 200, status);
        return;
      }
      if (method === "GET" && pathname === "/api/issues") {
        const directory = url.searchParams.get("directory") ?? "";
        const view = parseViewFilter(url.searchParams.get("view"));
        const type = url.searchParams.get("type") ?? void 0;
        const priorityParam = url.searchParams.get("priority");
        const priority = priorityParam !== null && priorityParam !== "" ? Number(priorityParam) : void 0;
        if (priority !== void 0 && (!Number.isInteger(priority) || priority < 0 || priority > 4)) {
          throw new BdServiceError(
            "VALIDATION_ERROR",
            "Priority must be an integer between 0 and 4.",
            400
          );
        }
        const issues = await client2.listIssues({ directory, view, type, priority });
        sendJson(res, 200, { issues });
        return;
      }
      if (method === "POST" && pathname === "/api/issues") {
        const body = await readJsonBody(req);
        const issue = await client2.createIssue(body);
        sendJson(res, 201, { issue });
        return;
      }
      const issueMatch = pathname.match(/^\/api\/issues\/([^/]+)$/);
      if (issueMatch) {
        const id = decodePathSegment(issueMatch[1]);
        if (method === "GET") {
          const directory = url.searchParams.get("directory") ?? "";
          const issue = await client2.showIssue(directory, id);
          sendJson(res, 200, { issue });
          return;
        }
        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const issue = await client2.updateIssue(id, body);
          sendJson(res, 200, { issue });
          return;
        }
      }
      const actionMatch = pathname.match(/^\/api\/issues\/([^/]+)\/(close|reopen|claim)$/);
      if (actionMatch && method === "POST") {
        const id = decodePathSegment(actionMatch[1]);
        const action = actionMatch[2];
        const body = await readJsonBody(req);
        const issue = action === "close" ? await client2.closeIssue(body.directory ?? "", id, body.reason) : action === "reopen" ? await client2.reopenIssue(body.directory ?? "", id, body.reason) : await client2.claimIssue(body.directory ?? "", id);
        sendJson(res, 200, { issue });
        return;
      }
      sendJson(res, 404, {
        code: "NOT_FOUND",
        message: `Unknown route: ${method} ${pathname}`
      });
    } catch (error) {
      if (error instanceof BdServiceError) {
        const body = {
          code: error.code,
          message: error.message,
          ...error.current ? { current: error.current } : {}
        };
        sendJson(res, error.statusCode, body);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, 500, {
        code: "BD_ERROR",
        message
      });
    }
  });
}

// src/service/main.ts
var portRaw = process.env.OPENCHAMBER_SERVICE_PORT;
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
var port = portRaw ? Number(portRaw) : NaN;
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error("OPENCHAMBER_SERVICE_PORT must be a valid TCP port number.");
  process.exit(1);
}
if (!token) {
  console.error("OPENCHAMBER_SERVICE_TOKEN is required.");
  process.exit(1);
}
var client = new BdClient({ runner: createSpawnBdRunner() });
var server = createServiceServer({ client, token });
var shutdown = () => {
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3e3).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
server.listen(port, "127.0.0.1", () => {
});

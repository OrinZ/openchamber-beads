export const BEAD_STATUSES = [
  'open',
  'in_progress',
  'blocked',
  'deferred',
  'closed',
] as const;

export type KnownBeadStatus = (typeof BEAD_STATUSES)[number];
export type BeadStatus = KnownBeadStatus | (string & {});

export const BEAD_TYPES = [
  'task',
  'feature',
  'bug',
  'epic',
  'chore',
  'decision',
] as const;

export type KnownBeadType = (typeof BEAD_TYPES)[number];
export type BeadType = KnownBeadType | (string & {});

export const BEAD_PRIORITIES = [0, 1, 2, 3, 4] as const;
export type BeadPriority = (typeof BEAD_PRIORITIES)[number];

export const BEAD_VIEWS = [
  'ready',
  'open',
  'in_progress',
  'closed',
  'all',
] as const;
export type BeadViewFilter = (typeof BEAD_VIEWS)[number];

export const PRIORITY_LABELS: Record<BeadPriority, string> = {
  0: 'P0 · Critical',
  1: 'P1 · High',
  2: 'P2 · Medium',
  3: 'P3 · Low',
  4: 'P4 · Backlog',
};

export type BeadSummary = {
  id: string;
  title: string;
  status: BeadStatus;
  issueType: BeadType;
  priority: BeadPriority;
  assignee?: string;
  owner?: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  parentId?: string;
  dependencyCount?: number;
  dependentCount?: number;
};

export type BeadDependency = {
  id: string;
  title?: string;
  status?: BeadStatus;
  issueType?: BeadType;
  priority?: BeadPriority;
  dependencyType: string;
};

export type BeadComment = {
  id: string;
  author?: string;
  text: string;
  createdAt?: string;
};

export type BeadDetail = BeadSummary & {
  description: string;
  design: string;
  acceptanceCriteria: string;
  notes: string;
  closeReason?: string;
  externalRef?: string;
  dependencies: BeadDependency[];
  dependents: BeadDependency[];
  comments: BeadComment[];
};

export type BeadsWorkspaceInfo = {
  path: string;
  databasePath: string;
  prefix?: string;
};

export type WorkspaceStatusResponse = {
  bdAvailable: boolean;
  bdVersion?: string;
  initialized: boolean;
  workspace?: BeadsWorkspaceInfo;
  errorCode?: ServiceErrorCode;
  errorMessage?: string;
};

export type ListIssuesQuery = {
  directory: string;
  view?: BeadViewFilter;
  type?: string;
  priority?: number;
};

export type ListIssuesResponse = {
  issues: BeadSummary[];
};

export type IssueResponse = {
  issue: BeadDetail;
};

export type CreateIssueRequest = {
  directory: string;
  title: string;
  issueType?: string;
  priority?: BeadPriority;
  assignee?: string;
  labels?: string[];
  description?: string;
  design?: string;
  acceptanceCriteria?: string;
  notes?: string;
};

export type UpdateIssueRequest = {
  directory: string;
  expectedUpdatedAt?: string;
  force?: boolean;
  title?: string;
  status?: string;
  issueType?: string;
  priority?: BeadPriority;
  assignee?: string;
  labels?: string[];
  description?: string;
  design?: string;
  acceptanceCriteria?: string;
  notes?: string;
};

export type TransitionIssueRequest = {
  directory: string;
  reason?: string;
};

export type ServiceErrorCode =
  | 'UNAUTHORIZED'
  | 'BD_NOT_FOUND'
  | 'NOT_INITIALIZED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'BD_ERROR';

export type ServiceErrorResponse = {
  code: ServiceErrorCode;
  message: string;
  current?: BeadDetail;
};

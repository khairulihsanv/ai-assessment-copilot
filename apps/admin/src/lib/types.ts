export interface HealthProbeResponse {
  checkedAt: string;
  backend: {
    url: string;
    ok: boolean;
    httpStatus: number | null;
    latencyMs: number;
    database: string;
    migrations: string;
    ai: Record<string, unknown> | string | null;
    error?: string;
  };
  frontend: {
    url: string;
    ok: boolean;
    httpStatus: number | null;
    latencyMs: number;
    error?: string;
  };
}

export interface ErrorEventItem {
  id: string;
  fingerprint: string;
  source: string;
  severity: string;
  status: string;
  requestId: string | null;
  method: string | null;
  route: string | null;
  httpStatus: number | null;
  errorType: string | null;
  message: string | null;
  userId: string | null;
  userRole: string | null;
  meta: Record<string, unknown> | null;
  occurrences: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  resolvedById: string | null;
  resolvedAt: string | null;
  stackTrace?: string | null;
}

export interface ActivityLogItem {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  status: string;
  requestId: string | null;
  ipAddress: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string | null;
}

export interface ErrorDetailResponse extends ErrorEventItem {
  correlatedActivities: ActivityLogItem[];
  correlatedErrors: ErrorEventItem[];
}

export interface OverviewResponse {
  system: {
    database: string;
    migrations: string;
    ai: Record<string, unknown> | string;
  };
  kpis: {
    totalUsers: number;
    activeUsersCount: number;
    inactiveUsersCount: number;
    usersByRole: { DOSEN: number; MAHASISWA: number; ADMIN: number };
    activeUsers24h: number;
    activeUsers7d: number;
    totalClasses: number;
    totalAssignments: number;
    totalSubmissions: number;
    releasedGrades: number;
    openErrors: number;
    errorsLast24h: number;
    frontendErrors24h: number;
    backendErrors24h: number;
    runningJobs: number;
    failedJobs24h: number;
    aiCalls24h: number;
    aiTokens24h: number;
    aiFailed24h: number;
    requestsLast24h: number;
    avgLatencyMs24h: number;
  };
  recentErrors: ErrorEventItem[];
  recentActivities: ActivityLogItem[];
}

export interface ErrorsListResponse {
  items: ErrorEventItem[];
  total: number;
  limit: number;
  offset: number;
  days: number;
  summary: {
    byStatus: Record<string, number>;
    bySource: Record<string, number>;
  };
}

export interface ActivityListResponse {
  items: ActivityLogItem[];
  total: number;
  limit: number;
  offset: number;
  days: number;
  availableActions: string[];
}

export interface TrafficResponse {
  days: number;
  dailyActivity: {
    date: string;
    activeDosen: number;
    activeMahasiswa: number;
    activeAdmin: number;
    newUsers: number;
    submissionsCount: number;
  }[];
  funnel: {
    registeredUsers: number;
    enrolledStudents: number;
    activeClasses: number;
    publishedAssignments: number;
    totalSubmissions: number;
    scannedSubmissions: number;
    aiDraftedSubmissions: number;
    releasedGrades: number;
  };
  hourlyTraffic: {
    bucketStart: string;
    totalCount: number;
    error4xxCount: number;
    error5xxCount: number;
    avgDurationMs: number;
    maxDurationMs: number;
  }[];
  topRoutes: {
    method: string;
    route: string;
    totalCount: number;
    error4xxCount: number;
    error5xxCount: number;
    errorRate: number;
    avgDurationMs: number;
    maxDurationMs: number;
  }[];
  ocrStats: {
    engine: string;
    status: string;
    count: number;
    avgConfidence: number | null;
  }[];
  aiStats: AiUsageRow[];
}

export interface AdminUserItem {
  id: string;
  name: string;
  email: string;
  role: "DOSEN" | "MAHASISWA" | "ADMIN";
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string | null;
  ownedClassesCount: number;
  enrollmentsCount: number;
  submissionsCount: number;
  gradedCount: number;
}

export interface UsersListResponse {
  items: AdminUserItem[];
  total: number;
  limit: number;
  offset: number;
  summary: {
    total: number;
    active: number;
    inactive: number;
    dosen: number;
    mahasiswa: number;
    admin: number;
  };
}

export interface UserDependencies {
  ownedClasses: number;
  submissions: number;
  gradedRevisions: number;
  enrollments: number;
}

export interface AiEffectiveConfig {
  provider: string;
  model: string;
  timeoutSeconds: number;
  maxPromptTokens: number | null;
  maxRetries: number;
  reasoningEffort: string;
  enabled: boolean;
  fallbackEnabled: boolean;
  fallbackModel: string;
  inputCostPerMtok: number | null;
  outputCostPerMtok: number | null;
  external: boolean;
}

export interface AiOverrides {
  provider: string | null;
  model: string | null;
  timeout_seconds: number | null;
  max_prompt_tokens: number | null;
  max_retries: number | null;
  reasoning_effort: string | null;
  enabled: boolean | null;
  fallback_enabled: boolean | null;
  fallback_model: string | null;
  input_cost_per_mtok: number | null;
  output_cost_per_mtok: number | null;
}

export interface AiUseCaseSettings {
  useCase: string;
  label: string;
  providers: { id: string; external: boolean; keyInstalled: boolean }[];
  externalWarning: string;
  effective: AiEffectiveConfig;
  environment: AiEffectiveConfig;
  overrides: AiOverrides;
  supportsReasoningEffort: boolean;
  supportsFallback: boolean;
  anonymizesStudentData: boolean;
}

export interface AiUsageRow {
  useCase: string;
  provider: string;
  model: string;
  calls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCost: number | null;
}

export interface AiAuditEntry {
  id: string;
  useCase: string;
  changedBy: string;
  changedAt: string;
  changes: Record<string, { old: unknown; new: unknown }>;
}

export interface JobsResponse {
  jobs: {
    id: string;
    type: string;
    status: string;
    userId: string;
    classId: string | null;
    attempts: number;
    maxAttempts: number;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: string | null;
    startedAt: string | null;
    finishedAt: string | null;
  }[];
  evaluationRuns: {
    id: string;
    submissionId: string;
    versionId: string;
    status: string;
    provider: string | null;
    model: string | null;
    createdAt: string | null;
  }[];
}

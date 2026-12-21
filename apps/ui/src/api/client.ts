import type {
  ComparisonEntry,
  ComparisonResult,
  DiagnosticReport,
  DiagnosticSnapshot,
  EnvironmentInfo,
  GamingProfile,
  GamingSessionHealth,
  OptimizationAction,
  OptimizationBackup,
  OptimizationExecutionResult,
  PingSample,
} from '@netoptimizer/core';

export interface AppStateResponse {
  history: DiagnosticSnapshot[];
  backups: OptimizationBackup[];
  comparisons: ComparisonEntry[];
  gamingProfiles: GamingProfile[];
  latestOptimizations: OptimizationAction[];
  comparisonResult: ComparisonResult;
}

declare global {
  interface Window {
    netoptimizerDesktop?: {
      isElectron: boolean;
      platform: string;
      getEnvironment: () => Promise<EnvironmentInfo>;
      getState: () => Promise<AppStateResponse>;
      runDiagnostic: (options?: Record<string, unknown>) => Promise<{
        snapshot: DiagnosticSnapshot;
        optimizations: OptimizationAction[];
        report: DiagnosticReport;
      }>;
      applyOptimization: (actionId: string, confirmed: boolean) => Promise<OptimizationExecutionResult>;
      revertOptimization: (backupId: string) => Promise<OptimizationExecutionResult>;
      pingOnce: (host: string, port: number) => Promise<PingSample | null>;
    };
  }
}

const isElectron = () => Boolean(window.netoptimizerDesktop?.isElectron);

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const apiClient = {
  getState: async (): Promise<AppStateResponse> => {
    if (isElectron()) return window.netoptimizerDesktop!.getState();
    return apiJson<AppStateResponse>('/api/state');
  },

  runDiagnostic: async (options?: {
    label?: string;
    targetHost?: string;
    pingCount?: number;
    includeSpeed?: boolean;
    includeBufferbloat?: boolean;
    includeMtu?: boolean;
  }) => {
    if (isElectron()) return window.netoptimizerDesktop!.runDiagnostic(options);
    return apiJson<{ snapshot: DiagnosticSnapshot; optimizations: OptimizationAction[]; report: DiagnosticReport }>(
      '/api/diagnose',
      { method: 'POST', body: JSON.stringify(options ?? {}) }
    );
  },

  applyOptimization: async (actionId: string, confirmed: boolean): Promise<OptimizationExecutionResult> => {
    if (isElectron()) return window.netoptimizerDesktop!.applyOptimization(actionId, confirmed);
    return apiJson<OptimizationExecutionResult>('/api/optimizations/apply', {
      method: 'POST',
      body: JSON.stringify({ actionId, confirmed }),
    });
  },

  revertOptimization: async (backupId: string): Promise<OptimizationExecutionResult> => {
    if (isElectron()) return window.netoptimizerDesktop!.revertOptimization(backupId);
    return apiJson<OptimizationExecutionResult>('/api/optimizations/revert', {
      method: 'POST',
      body: JSON.stringify({ backupId }),
    });
  },

  addComparison: async (snapshotId: string, label: string, category: ComparisonEntry['category']) => {
    return apiJson<ComparisonResult>('/api/comparisons', {
      method: 'POST',
      body: JSON.stringify({ snapshotId, label, category }),
    });
  },

  removeComparison: async (id: string) => {
    return apiJson<ComparisonResult>(`/api/comparisons/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  getReport: async (snapshotId?: string, baselineId?: string) => {
    const qs = new URLSearchParams();
    if (snapshotId) qs.set('snapshotId', snapshotId);
    if (baselineId) qs.set('baselineId', baselineId);
    return apiJson<DiagnosticReport>(`/api/report?${qs.toString()}`);
  },

  streamGamingPing: (
    profile: GamingProfile,
    onData: (payload: { sample: PingSample; health: GamingSessionHealth }) => void,
    onError?: (err: string) => void
  ): (() => void) => {
    const qs = new URLSearchParams({
      profileId: profile.id,
      host: profile.targetHost,
      port: String(profile.targetPort),
    });
    const es = new EventSource(`/api/ping-stream?${qs.toString()}`);
    es.onmessage = (ev) => {
      try {
        onData(JSON.parse(ev.data));
      } catch {
        // ignore malformed chunk
      }
    };
    es.onerror = () => {
      onError?.('Conexión de telemetría interrumpida.');
      es.close();
    };
    return () => es.close();
  },
};

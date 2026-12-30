import type {
  CreateRoomRequest,
  DevSpaceActionRequest,
  DevSpaceLaunchWorkspaceRequest,
  DevSpaceStatus,
  DevSpaceWorkspace,
  EcosystemEngine,
  EcosystemKnowledgeEntry,
  EcosystemOverview,
  EcosystemSkill,
  EcosystemWorkflow,
  MissionState,
  MissionTaskSummary,
  RoomState,
  UpdateRoomRequest,
} from '@spatial-agentspace/protocol';

export interface ApiErrorResult {
  ok: false;
  code: string;
  message: string;
}

export interface RoomMutationResponse {
  ok: boolean;
  code: string;
  message: string;
  room: RoomState | null;
}

export interface RoomDeleteResponse {
  ok: boolean;
  code: string;
  message: string;
  roomId: string;
}

export interface EcosystemDocResponse {
  ok: true;
  path: string;
  sizeBytes: number;
  content: string;
}

export interface DevSpaceActionResponse {
  ok: boolean;
  code: string;
  action: string;
  message: string;
  detail?: Record<string, unknown>;
}

export interface EngineHealthResponse {
  ok: true;
  engineInstanceId: string;
  protocolVersion: string;
  uptimeMs: number;
  roomsCount: number;
  activeSessions: number;
}

export interface ResourceTelemetrySnapshot {
  sampledAt: string;
  ramAvailableBytes: number;
  diskFreeBytes: number;
  cpuCount: number;
  loadAvg1m: number;
  loadPerCpu: number;
  cpuTempC: number | null;
  thermalSensor: string | null;
  acOnline: boolean | null;
  sensorUnavailable: boolean;
}

export interface ResourcePolicy {
  maxWorkers: number;
  minMemoryGiB: number;
  minDiskGiB: number;
  maxLoadPerCpu: number;
  thermalPauseC: number;
  thermalResumeC: number;
  thermalReduceC: number;
  requireAc: boolean;
  failClosedOnUnavailableTemp: boolean;
}

export interface ResourceDecision {
  allowedWorkers: number;
  blocked: boolean;
  throttled: boolean;
  cooling: boolean;
  reason: string | null;
  telemetry: ResourceTelemetrySnapshot;
}

export interface ResourcesResponse {
  ok: true;
  policy: ResourcePolicy;
  decision: ResourceDecision;
}

export interface MissionProfileSummary {
  missionProfile: string;
  name: string;
  taskCount: number;
  maxConcurrency?: number;
}

export interface MissionTaskDetail extends MissionTaskSummary {
  profileId: string;
  canonicalWorkspace: string;
  priority: number;
  maxRetries: number;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
}

export interface MissionSnapshot {
  missionId: string;
  profile: string;
  name: string;
  version: number;
  state: MissionState;
  createdAt: string;
  updatedAt: string;
  tasks: MissionTaskSummary[];
  taskDetails?: MissionTaskDetail[];
  executionOrder?: string[];
  lastResourceDecision?: ResourceDecision | null;
}

export interface MissionsResponse {
  ok: true;
  profiles: MissionProfileSummary[];
  missions: MissionSnapshot[];
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data.message === 'string'
        ? data.message
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export function createRoom(body: CreateRoomRequest): Promise<RoomMutationResponse> {
  return requestJson<RoomMutationResponse>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateRoom(
  roomId: string,
  body: UpdateRoomRequest,
): Promise<RoomMutationResponse> {
  return requestJson<RoomMutationResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );
}

export function deleteRoom(roomId: string): Promise<RoomDeleteResponse> {
  return requestJson<RoomDeleteResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function stopRoomHttp(
  roomId: string,
  runId: string,
  expectedVersion?: number,
): Promise<RoomMutationResponse> {
  return requestJson<RoomMutationResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/stop`,
    {
      method: 'POST',
      body: JSON.stringify({
        runId,
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      }),
    },
  );
}

export interface PersistedFloorSpec {
  floorKey: string;
  cwd: string;
  label: string;
  updatedAt: string;
}

export interface EngineSettingsResponse {
  ok: true;
  autoResumeOnBoot: boolean;
  lastRunningRoomIds: string[];
}

export async function fetchPersistedFloors(): Promise<PersistedFloorSpec[]> {
  const res = await requestJson<{ ok: true; floors: PersistedFloorSpec[] }>(
    '/api/floors',
  );
  return res.floors;
}

export async function upsertPersistedFloor(
  cwd: string,
  label: string,
  floorKey?: string,
): Promise<{ floorKey: string; floors: PersistedFloorSpec[] }> {
  const res = await requestJson<{
    ok: true;
    floorKey: string;
    floors: PersistedFloorSpec[];
  }>('/api/floors', {
    method: 'PUT',
    body: JSON.stringify({
      cwd,
      label,
      ...(floorKey ? { floorKey } : {}),
    }),
  });
  return { floorKey: res.floorKey, floors: res.floors };
}

export async function deletePersistedFloor(
  floorKey: string,
): Promise<PersistedFloorSpec[]> {
  const res = await requestJson<{ ok: true; floors: PersistedFloorSpec[] }>(
    `/api/floors?key=${encodeURIComponent(floorKey)}`,
    { method: 'DELETE' },
  );
  return res.floors;
}

export function fetchEngineSettings(): Promise<EngineSettingsResponse> {
  return requestJson<EngineSettingsResponse>('/api/settings');
}

export function updateEngineSettings(patch: {
  autoResumeOnBoot?: boolean;
}): Promise<EngineSettingsResponse> {
  return requestJson<EngineSettingsResponse>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function resumePreviousSessionHttp(): Promise<{
  ok: true;
  resumed: string[];
  failed: Array<{ roomId: string; message: string }>;
}> {
  return requestJson('/api/session/resume', { method: 'POST' });
}

export async function fetchEcosystemOverview(): Promise<EcosystemOverview> {
  const res = await requestJson<{ ok: true; overview: EcosystemOverview }>(
    '/api/ecosystem/overview',
  );
  return res.overview;
}

export async function fetchEcosystemEngines(): Promise<{
  agentspaceRoot: string;
  engines: EcosystemEngine[];
}> {
  return requestJson('/api/ecosystem/engines');
}

export async function fetchEcosystemSkills(): Promise<{
  agentspaceRoot: string;
  skills: EcosystemSkill[];
}> {
  return requestJson('/api/ecosystem/skills');
}

export async function fetchEcosystemWorkflows(): Promise<{
  agentspaceRoot: string;
  workflows: EcosystemWorkflow[];
}> {
  return requestJson('/api/ecosystem/workflows');
}

export async function fetchEcosystemKnowledge(): Promise<{
  agentspaceRoot: string;
  knowledge: EcosystemKnowledgeEntry[];
}> {
  return requestJson('/api/ecosystem/knowledge');
}

export function fetchEcosystemDoc(relPath: string): Promise<EcosystemDocResponse> {
  return requestJson<EcosystemDocResponse>(
    `/api/ecosystem/doc?path=${encodeURIComponent(relPath)}`,
  );
}

export async function fetchDevSpaceStatus(): Promise<DevSpaceStatus> {
  const res = await requestJson<{ ok: true; status: DevSpaceStatus }>(
    '/api/ecosystem/devspace/status',
  );
  return res.status;
}

export async function fetchDevSpaceWorkspaces(): Promise<DevSpaceWorkspace[]> {
  const res = await requestJson<{ ok: true; workspaces: DevSpaceWorkspace[] }>(
    '/api/ecosystem/devspace/workspaces',
  );
  return res.workspaces;
}

export function runDevSpaceAction(
  body: DevSpaceActionRequest,
): Promise<DevSpaceActionResponse> {
  return requestJson<DevSpaceActionResponse>('/api/ecosystem/devspace/actions', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function launchDevSpaceWorkspace(
  body: DevSpaceLaunchWorkspaceRequest,
): Promise<RoomMutationResponse> {
  return requestJson<RoomMutationResponse>('/api/ecosystem/devspace/launch', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchHealth(): Promise<EngineHealthResponse> {
  return requestJson<EngineHealthResponse>('/api/health');
}

export function fetchResources(): Promise<ResourcesResponse> {
  return requestJson<ResourcesResponse>('/api/resources');
}

export function fetchMissions(): Promise<MissionsResponse> {
  return requestJson<MissionsResponse>('/api/missions');
}

export function startMissionProfile(
  missionProfile: string,
): Promise<{ ok: boolean; message: string; mission: MissionSnapshot | null }> {
  return requestJson('/api/missions/start', {
    method: 'POST',
    body: JSON.stringify({ missionProfile }),
  });
}

export function cancelMission(
  missionId: string,
): Promise<{ ok: boolean; message: string; mission: MissionSnapshot | null }> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

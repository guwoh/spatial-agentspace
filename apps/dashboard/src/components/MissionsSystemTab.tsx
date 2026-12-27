import { useEffect, useState } from 'react';
import type { DevSpaceStatus, EcosystemOverview } from '@spatial-agentspace/protocol';
import {
  cancelMission,
  fetchDevSpaceStatus,
  fetchEcosystemOverview,
  fetchHealth,
  fetchMissions,
  fetchResources,
  startMissionProfile,
  type EngineHealthResponse,
  type MissionProfileSummary,
  type MissionSnapshot,
  type ResourcesResponse,
} from '../api/hubApi';

const GIB = 1024 ** 3;

function formatGiB(bytes: number): string {
  return `${(bytes / GIB).toFixed(2)} GiB`;
}

function formatUptime(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function MissionsSystemTab() {
  const [health, setHealth] = useState<EngineHealthResponse | null>(null);
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [profiles, setProfiles] = useState<MissionProfileSummary[]>([]);
  const [missions, setMissions] = useState<MissionSnapshot[]>([]);
  const [overview, setOverview] = useState<EcosystemOverview | null>(null);
  const [devspace, setDevspace] = useState<DevSpaceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyProfile, setBusyProfile] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, r, m, ov, ds] = await Promise.all([
        fetchHealth(),
        fetchResources(),
        fetchMissions(),
        fetchEcosystemOverview().catch(() => null),
        fetchDevSpaceStatus().catch(() => null),
      ]);
      setHealth(h);
      setResources(r);
      setProfiles(m.profiles);
      setMissions(m.missions);
      setOverview(ov);
      setDevspace(ds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load system telemetry');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void loadAll();
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const handleStartProfile = async (profileId: string) => {
    setBusyProfile(profileId);
    setError(null);
    try {
      await startMissionProfile(profileId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start mission');
    } finally {
      setBusyProfile(null);
    }
  };

  const handleCancelMission = async (missionId: string) => {
    setError(null);
    try {
      await cancelMission(missionId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel mission');
    }
  };

  const dec = resources?.decision;
  const pol = resources?.policy;
  const tel = dec?.telemetry;

  const guardStatus = !dec
    ? 'UNKNOWN'
    : dec.blocked
      ? 'BLOCKED'
      : dec.cooling
        ? 'COOLING'
        : dec.throttled
          ? 'THROTTLED'
          : 'HEALTHY';

  return (
    <div className="hub-panel" data-testid="missions-panel">
      <div className="panel-header">
        <div>
          <h1>Missions &amp; System</h1>
          <p className="panel-subtitle">
            Zero-token DAG scheduler, Linux ResourceGuard host telemetry, and closed-ecosystem health.
          </p>
        </div>
        <div className="panel-header-actions">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            data-testid="btn-missions-refresh"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      <div className="panel-scroll">
        <div className="status-grid">
          <section className="hub-card" data-testid="system-card-health">
            <div className="card-title-row">
              <strong>Engine Health</strong>
              <span className={`pill-badge ${health?.ok ? 'pill-ok' : 'pill-warn'}`}>
                {health?.ok ? 'HEALTHY' : 'OFFLINE'}
              </span>
            </div>
            <dl className="kv-list">
              <div>
                <dt>Instance ID</dt>
                <dd>
                  <code>{health?.engineInstanceId ?? 'n/a'}</code>
                </dd>
              </div>
              <div>
                <dt>Protocol</dt>
                <dd>{health?.protocolVersion ?? 'n/a'}</dd>
              </div>
              <div>
                <dt>Uptime</dt>
                <dd>{health ? formatUptime(health.uptimeMs) : 'n/a'}</dd>
              </div>
              <div>
                <dt>Rooms / Active PTYs</dt>
                <dd>
                  {health ? `${health.roomsCount} rooms · ${health.activeSessions} active` : 'n/a'}
                </dd>
              </div>
            </dl>
          </section>

          <section className="hub-card" data-testid="system-card-resources">
            <div className="card-title-row">
              <strong>ResourceGuard Host Telemetry</strong>
              <span
                className={`pill-badge ${
                  guardStatus === 'HEALTHY'
                    ? 'pill-ok'
                    : guardStatus === 'BLOCKED'
                      ? 'pill-err'
                      : 'pill-warn'
                }`}
              >
                {guardStatus}
              </span>
            </div>
            <dl className="kv-list">
              <div>
                <dt>RAM Available</dt>
                <dd>
                  {tel ? formatGiB(tel.ramAvailableBytes) : 'n/a'}
                  {pol ? ` (min ${pol.minMemoryGiB} GiB)` : ''}
                </dd>
              </div>
              <div>
                <dt>Disk Free</dt>
                <dd>
                  {tel ? formatGiB(tel.diskFreeBytes) : 'n/a'}
                  {pol ? ` (min ${pol.minDiskGiB} GiB)` : ''}
                </dd>
              </div>
              <div>
                <dt>CPU Load (1m)</dt>
                <dd>
                  {tel
                    ? `${tel.loadAvg1m.toFixed(2)} (${tel.loadPerCpu.toFixed(2)}/core · ${tel.cpuCount} CPUs)`
                    : 'n/a'}
                </dd>
              </div>
              <div>
                <dt>Thermal / Workers</dt>
                <dd>
                  {tel
                    ? tel.cpuTempC !== null
                      ? `${tel.cpuTempC.toFixed(1)}°C (${tel.thermalSensor})`
                      : 'Sensor unavailable'
                    : 'n/a'}{' '}
                  · {dec ? `${dec.allowedWorkers}/${pol?.maxWorkers ?? 3} workers` : ''}
                </dd>
              </div>
            </dl>
          </section>

          <section className="hub-card" data-testid="system-card-storage">
            <div className="card-title-row">
              <strong>Closed-Ecosystem Paths</strong>
              <span className="pill-badge pill-neutral">LOOPBACK ONLY</span>
            </div>
            <dl className="kv-list">
              <div>
                <dt>Hub Origin</dt>
                <dd>
                  <code>{window.location.origin}</code>
                </dd>
              </div>
              <div>
                <dt>AgentSpace Root</dt>
                <dd>
                  <code>{overview?.agentspaceRoot ?? '~/Documents/agentspace'}</code>
                </dd>
              </div>
              <div>
                <dt>DevSpace Config</dt>
                <dd>
                  <code>{devspace?.configPath ?? '~/.config/devspace/config.json'}</code>
                </dd>
              </div>
              <div>
                <dt>Control Plane</dt>
                <dd>Zero-token deterministic SQLite WAL + node-pty</dd>
              </div>
            </dl>
          </section>
        </div>

        <section className="section-block" data-testid="missions-profiles-section">
          <div className="section-header">
            <h2>Declarative Mission Profiles ({profiles.length})</h2>
          </div>
          <div className="card-grid">
            {profiles.map((prof) => (
              <article key={prof.missionProfile} className="hub-card">
                <div className="card-title-row">
                  <strong>{prof.name}</strong>
                  <span className="tag">{prof.missionProfile}</span>
                </div>
                <div className="card-meta">
                  <span>Tasks: {prof.taskCount}</span>
                  <span>Max Concurrency: {prof.maxConcurrency ?? 3}</span>
                </div>
                <div className="card-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busyProfile !== null}
                    onClick={() => void handleStartProfile(prof.missionProfile)}
                    data-testid={`btn-start-mission-${prof.missionProfile}`}
                  >
                    {busyProfile === prof.missionProfile ? 'Starting...' : 'Run Mission'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="section-block" data-testid="missions-history-section">
          <div className="section-header">
            <h2>Active &amp; Past DAG Missions ({missions.length})</h2>
          </div>
          {missions.length === 0 ? (
            <div className="empty-state">
              No missions have been executed in this session yet. Click &ldquo;Run Mission&rdquo; above to dispatch a declarative DAG.
            </div>
          ) : (
            <div className="card-grid">
              {missions.map((m) => (
                <article key={m.missionId} className="hub-card">
                  <div className="card-title-row">
                    <strong>{m.name}</strong>
                    <span
                      className={`pill-badge ${
                        m.state === 'COMPLETED'
                          ? 'pill-ok'
                          : m.state === 'FAILED' || m.state === 'CANCELLED'
                            ? 'pill-err'
                            : 'pill-warn'
                      }`}
                    >
                      {m.state}
                    </span>
                  </div>
                  <div className="card-meta">
                    <code>{m.missionId}</code>
                    <span>Profile: {m.profile}</span>
                    <span>v{m.version}</span>
                  </div>
                  <ul className="mission-task-list">
                    {m.tasks.map((t) => (
                      <li key={t.id}>
                        <span>{t.name}</span>
                        <span className="tag">{t.status}</span>
                      </li>
                    ))}
                  </ul>
                  {m.state === 'RUNNING' && (
                    <div className="card-actions">
                      <button
                        type="button"
                        className="btn-reject"
                        onClick={() => void handleCancelMission(m.missionId)}
                      >
                        Cancel Mission
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

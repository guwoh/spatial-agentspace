import { useEffect, useState } from 'react';
import {
  DYNAMIC_ADAPTER_IDS,
  type DevSpaceStatus,
  type DevSpaceWorkspace,
  type DynamicAdapterId,
  type RoomState,
} from '@spatial-agentspace/protocol';
import {
  fetchDevSpaceStatus,
  fetchDevSpaceWorkspaces,
  launchDevSpaceWorkspace,
  runDevSpaceAction,
} from '../api/hubApi';

interface DevSpaceMcpTabProps {
  onLaunchedRoom: (room: RoomState) => void;
}

export function DevSpaceMcpTab({ onLaunchedRoom }: DevSpaceMcpTabProps) {
  const [status, setStatus] = useState<DevSpaceStatus | null>(null);
  const [workspaces, setWorkspaces] = useState<DevSpaceWorkspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [launchAdapter, setLaunchAdapter] = useState<DynamicAdapterId>('shell');
  const [launchingPath, setLaunchingPath] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [st, ws] = await Promise.all([
        fetchDevSpaceStatus(),
        fetchDevSpaceWorkspaces(),
      ]);
      setStatus(st);
      setWorkspaces(ws);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load DevSpace status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAction = async (
    action: 'check-status' | 'probe-local' | 'register-gemini-mcp',
  ) => {
    setActionBusy(action);
    setActionMessage(null);
    setError(null);
    try {
      const res = await runDevSpaceAction({ action });
      setActionMessage(`${res.action}: ${res.message}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Action ${action} failed`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleLaunchWorkspace = async (ws: DevSpaceWorkspace) => {
    setLaunchingPath(ws.path);
    setError(null);
    try {
      const res = await launchDevSpaceWorkspace({
        workspacePath: ws.path,
        name: `${ws.name} (${launchAdapter})`,
        adapter: launchAdapter,
        autoStart: true,
      });
      if (!res.ok || !res.room) {
        setError(res.message || 'Failed to launch workspace');
        return;
      }
      onLaunchedRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch workspace');
    } finally {
      setLaunchingPath(null);
    }
  };

  const mcpBadgeClass =
    status?.geminiCli.mcpState === 'registered'
      ? 'pill-ok'
      : status?.geminiCli.mcpState === 'missing'
        ? 'pill-warn'
        : 'pill-neutral';

  return (
    <div className="hub-panel" data-testid="devspace-panel">
      <div className="panel-header">
        <div>
          <h1>DevSpace &amp; MCP Bridge</h1>
          <p className="panel-subtitle">
            Unified local MCP status, Gemini CLI registration, OAuth drop-in health, and one-click workspace launch.
          </p>
        </div>
        <div className="panel-header-actions">
          <button
            type="button"
            disabled={actionBusy !== null}
            onClick={() => void handleAction('probe-local')}
            data-testid="btn-devspace-probe"
          >
            {actionBusy === 'probe-local' ? 'Probing...' : 'Probe Local MCP'}
          </button>
          <button
            type="button"
            disabled={loading || actionBusy !== null}
            onClick={() => void loadAll()}
            data-testid="btn-devspace-refresh"
          >
            Refresh
          </button>
        </div>
      </div>

      {actionMessage && (
        <div className="inline-notice" role="status" data-testid="devspace-action-notice">
          {actionMessage}
        </div>
      )}

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      {loading && !status ? (
        <div className="empty-state">Checking DevSpace &amp; MCP status...</div>
      ) : (
        <div className="panel-scroll">
          <div className="status-grid" data-testid="devspace-status-cards">
            <section className="hub-card" data-testid="devspace-card-service">
              <div className="card-title-row">
                <strong>DevSpace Service &amp; Loopback MCP</strong>
                <span
                  className={`pill-badge ${
                    status?.serviceState === 'active' ? 'pill-ok' : 'pill-neutral'
                  }`}
                >
                  {status?.serviceState ?? 'unknown'}
                </span>
              </div>
              <dl className="kv-list">
                <div>
                  <dt>Config</dt>
                  <dd>
                    <code>{status?.configPath}</code>{' '}
                    ({status?.configPresent ? 'present' : 'not found'})
                  </dd>
                </div>
                <div>
                  <dt>Bind</dt>
                  <dd>
                    <code>
                      {status?.host && status?.port
                        ? `${status.host}:${status.port}`
                        : 'not configured'}
                    </code>
                  </dd>
                </div>
                <div>
                  <dt>MCP Endpoint</dt>
                  <dd>
                    <code>{status?.mcpEndpoint ?? 'none'}</code>
                  </dd>
                </div>
                <div>
                  <dt>Local Probe</dt>
                  <dd>{status?.localProbe ?? 'n/a'}</dd>
                </div>
              </dl>
            </section>

            <section className="hub-card" data-testid="devspace-card-gemini-cli">
              <div className="card-title-row">
                <strong>Gemini CLI MCP</strong>
                <span className={`pill-badge ${mcpBadgeClass}`}>
                  {status?.geminiCli.mcpState ?? 'unavailable'}
                </span>
              </div>
              <p className="card-desc">{status?.geminiCli.summary}</p>
              <dl className="kv-list">
                <div>
                  <dt>Installed</dt>
                  <dd>{status?.geminiCli.installed ? 'Yes' : 'No'}</dd>
                </div>
                <div>
                  <dt>Executable</dt>
                  <dd>
                    <code>{status?.geminiCli.executable ?? 'not found'}</code>
                  </dd>
                </div>
              </dl>
              <div className="card-actions">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={
                    !status?.geminiCli.installed ||
                    !status?.mcpEndpoint ||
                    actionBusy !== null
                  }
                  onClick={() => void handleAction('register-gemini-mcp')}
                  data-testid="btn-register-gemini-mcp"
                >
                  {actionBusy === 'register-gemini-mcp'
                    ? 'Registering...'
                    : 'Register Gemini MCP'}
                </button>
              </div>
            </section>

            <section className="hub-card" data-testid="devspace-card-gemini-web">
              <div className="card-title-row">
                <strong>Gemini Web OAuth Drop-in</strong>
                <span
                  className={`pill-badge ${
                    status?.geminiWeb.oauthAllowed ? 'pill-ok' : 'pill-neutral'
                  }`}
                >
                  {status?.geminiWeb.oauthAllowed ? 'ENABLED' : 'STANDARD'}
                </span>
              </div>
              <p className="card-desc">{status?.geminiWeb.summary}</p>
              <dl className="kv-list">
                <div>
                  <dt>Drop-in Present</dt>
                  <dd>{status?.geminiWeb.dropInPresent ? 'Yes' : 'No'}</dd>
                </div>
                <div>
                  <dt>Settings URL</dt>
                  <dd>
                    <code>{status?.geminiWeb.settingsUrl}</code>
                  </dd>
                </div>
              </dl>
            </section>

            <section className="hub-card" data-testid="devspace-card-clients">
              <div className="card-title-row">
                <strong>AI Client Setup Metadata</strong>
                <span className="pill-badge pill-neutral">
                  {status?.clients.length ?? 0} clients
                </span>
              </div>
              <ul className="client-list">
                {(status?.clients ?? []).map((client) => (
                  <li key={client.name}>
                    <strong>{client.name}</strong>
                    <span className="client-hint">{client.hint}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="section-block" data-testid="devspace-workspaces-section">
            <div className="section-header">
              <div>
                <h2>Allowed Workspaces ({workspaces.length})</h2>
                <p className="panel-subtitle">
                  One-click launch opens a real local PTY room inside Spatial Office.
                </p>
              </div>
              <select
                aria-label="Adapter for workspace launch"
                value={launchAdapter}
                onChange={(e) => setLaunchAdapter(e.target.value as DynamicAdapterId)}
                data-testid="devspace-launch-adapter"
              >
                {DYNAMIC_ADAPTER_IDS.map((id) => (
                  <option key={id} value={id}>
                    Launch Adapter: {id}
                  </option>
                ))}
              </select>
            </div>

            <div className="workspace-table-wrap">
              <table className="hub-table" data-testid="devspace-workspaces-table">
                <thead>
                  <tr>
                    <th>Workspace</th>
                    <th>Path</th>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {workspaces.map((ws) => (
                    <tr key={ws.path}>
                      <td>
                        <strong>{ws.name}</strong>
                      </td>
                      <td>
                        <code>{ws.path}</code>
                      </td>
                      <td>
                        <span className="tag">{ws.source}</span>
                      </td>
                      <td>
                        <span
                          className={`pill-badge ${
                            ws.exists ? 'pill-ok' : 'pill-warn'
                          }`}
                        >
                          {ws.exists ? 'READY' : 'MISSING'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={!ws.exists || launchingPath !== null}
                          onClick={() => void handleLaunchWorkspace(ws)}
                          data-testid={`btn-launch-ws-${ws.name}`}
                        >
                          {launchingPath === ws.path
                            ? 'Launching...'
                            : 'Launch into Room'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {workspaces.length === 0 && (
                    <tr>
                      <td colSpan={5} className="empty-state">
                        No allowed workspaces discovered.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

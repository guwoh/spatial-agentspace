import { useEffect, useMemo, useState } from 'react';
import {
  DYNAMIC_ADAPTER_IDS,
  type DynamicAdapterId,
  type EcosystemEngine,
  type EcosystemKnowledgeEntry,
  type EcosystemOverview,
  type EcosystemSkill,
  type EcosystemWorkflow,
  type RoomState,
} from '@spatial-agentspace/protocol';
import {
  createRoom,
  fetchEcosystemDoc,
  fetchEcosystemEngines,
  fetchEcosystemKnowledge,
  fetchEcosystemOverview,
  fetchEcosystemSkills,
  fetchEcosystemWorkflows,
} from '../api/hubApi';

type RegistrySection = 'engines' | 'skills' | 'workflows' | 'knowledge';

interface AgentSpaceRegistryTabProps {
  onLaunchedRoom: (room: RoomState) => void;
}

export function AgentSpaceRegistryTab({
  onLaunchedRoom,
}: AgentSpaceRegistryTabProps) {
  const [section, setSection] = useState<RegistrySection>('engines');
  const [search, setSearch] = useState('');
  const [overview, setOverview] = useState<EcosystemOverview | null>(null);
  const [engines, setEngines] = useState<EcosystemEngine[]>([]);
  const [skills, setSkills] = useState<EcosystemSkill[]>([]);
  const [workflows, setWorkflows] = useState<EcosystemWorkflow[]>([]);
  const [knowledge, setKnowledge] = useState<EcosystemKnowledgeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedDocPath, setSelectedDocPath] = useState<string | null>(null);
  const [docContent, setDocContent] = useState<string | null>(null);
  const [docSizeBytes, setDocSizeBytes] = useState<number>(0);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const [launchAdapter, setLaunchAdapter] = useState<DynamicAdapterId>('shell');
  const [launching, setLaunching] = useState(false);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, eng, skl, wfl, knw] = await Promise.all([
        fetchEcosystemOverview(),
        fetchEcosystemEngines(),
        fetchEcosystemSkills(),
        fetchEcosystemWorkflows(),
        fetchEcosystemKnowledge(),
      ]);
      setOverview(ov);
      setEngines(eng.engines);
      setSkills(skl.skills);
      setWorkflows(wfl.workflows);
      setKnowledge(knw.knowledge);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AgentSpace registry');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const openDoc = async (relPath: string) => {
    setSelectedDocPath(relPath);
    setDocLoading(true);
    setDocError(null);
    setDocContent(null);
    try {
      const doc = await fetchEcosystemDoc(relPath);
      setDocContent(doc.content);
      setDocSizeBytes(doc.sizeBytes);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Unable to read document');
    } finally {
      setDocLoading(false);
    }
  };

  const handleLaunchInRoom = async (label?: string) => {
    if (!overview?.agentspaceRoot || !overview.available) return;
    setLaunching(true);
    setLaunchFeedback(null);
    try {
      const roomName = label
        ? `${label} (${launchAdapter})`
        : `AgentSpace (${launchAdapter})`;
      const res = await createRoom({
        name: roomName.slice(0, 128),
        adapter: launchAdapter,
        cwd: overview.agentspaceRoot,
        autoStart: true,
      });
      if (!res.ok || !res.room) {
        setLaunchFeedback(res.message || 'Failed to launch room');
        return;
      }
      onLaunchedRoom(res.room);
    } catch (err) {
      setLaunchFeedback(err instanceof Error ? err.message : 'Failed to launch room');
    } finally {
      setLaunching(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredEngines = useMemo(
    () =>
      engines.filter(
        (e) =>
          !q ||
          e.id.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.layer.toLowerCase().includes(q) ||
          e.classification.toLowerCase().includes(q),
      ),
    [engines, q],
  );

  const filteredSkills = useMemo(
    () =>
      skills.filter(
        (s) =>
          !q ||
          s.id.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q),
      ),
    [skills, q],
  );

  const filteredWorkflows = useMemo(
    () =>
      workflows.filter(
        (w) =>
          !q ||
          w.id.toLowerCase().includes(q) ||
          w.title.toLowerCase().includes(q) ||
          (w.intent?.toLowerCase().includes(q) ?? false),
      ),
    [workflows, q],
  );

  const filteredKnowledge = useMemo(
    () =>
      knowledge.filter(
        (k) =>
          !q ||
          k.name.toLowerCase().includes(q) ||
          k.docPath.toLowerCase().includes(q) ||
          k.kind.toLowerCase().includes(q),
      ),
    [knowledge, q],
  );

  return (
    <div className="hub-panel" data-testid="registry-panel">
      <div className="panel-header">
        <div>
          <h1>AgentSpace Registry</h1>
          <p className="panel-subtitle">
            Read-only catalog from{' '}
            <code>{overview?.agentspaceRoot ?? '~/Documents/agentspace'}</code>
            {overview && (
              <span
                className={`pill-badge ${overview.available ? 'pill-ok' : 'pill-warn'}`}
              >
                {overview.available ? 'AVAILABLE' : 'UNAVAILABLE'}
              </span>
            )}
          </p>
        </div>

        <div className="panel-header-actions">
          <select
            aria-label="Adapter for launching AgentSpace room"
            value={launchAdapter}
            onChange={(e) => setLaunchAdapter(e.target.value as DynamicAdapterId)}
            data-testid="registry-launch-adapter"
          >
            {DYNAMIC_ADAPTER_IDS.map((id) => (
              <option key={id} value={id}>
                Adapter: {id}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-primary"
            disabled={!overview?.available || launching}
            onClick={() => void handleLaunchInRoom()}
            data-testid="btn-registry-launch-room"
          >
            {launching ? 'Launching...' : 'Launch in Room'}
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
      </div>

      {launchFeedback && (
        <div className="inline-error" role="alert">
          {launchFeedback}
        </div>
      )}

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      <div className="registry-toolbar">
        <div className="subtabs" role="tablist" aria-label="Registry categories">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'engines'}
            className={section === 'engines' ? 'active' : ''}
            onClick={() => setSection('engines')}
            data-testid="registry-subtab-engines"
          >
            Engines ({overview?.counts.engines ?? engines.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'skills'}
            className={section === 'skills' ? 'active' : ''}
            onClick={() => setSection('skills')}
            data-testid="registry-subtab-skills"
          >
            Skills ({overview?.counts.skills ?? skills.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'workflows'}
            className={section === 'workflows' ? 'active' : ''}
            onClick={() => setSection('workflows')}
            data-testid="registry-subtab-workflows"
          >
            Workflows ({overview?.counts.workflows ?? workflows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'knowledge'}
            className={section === 'knowledge' ? 'active' : ''}
            onClick={() => setSection('knowledge')}
            data-testid="registry-subtab-knowledge"
          >
            Knowledge ({overview?.counts.knowledge ?? knowledge.length})
          </button>
        </div>

        <input
          type="search"
          className="search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search engines, skills, workflows, docs..."
          aria-label="Search AgentSpace Registry"
          data-testid="registry-search"
        />
      </div>

      <div className={`registry-body ${selectedDocPath ? 'has-preview' : ''}`}>
        <div className="registry-list-pane">
          {loading ? (
            <div className="empty-state">Loading AgentSpace catalog...</div>
          ) : section === 'engines' ? (
            <div className="card-grid" data-testid="registry-engines-list">
              {filteredEngines.map((eng) => (
                <article
                  key={eng.id}
                  className="hub-card"
                  data-testid={`engine-card-${eng.id}`}
                >
                  <div className="card-title-row">
                    <strong>{eng.id}</strong>
                    <span className="pill-badge pill-neutral">v{eng.version}</span>
                  </div>
                  <div className="card-tags">
                    <span className="tag">{eng.layer}</span>
                    <span className="tag">{eng.classification}</span>
                    {eng.verificationStatus && (
                      <span className="tag tag-ok">{eng.verificationStatus}</span>
                    )}
                  </div>
                  <p className="card-desc">{eng.description}</p>
                  <div className="card-meta">
                    <span>Entry: <code>{eng.entrypoint || eng.location}</code></span>
                    {eng.cli && <span>CLI: <code>{eng.cli}</code></span>}
                  </div>
                  <div className="card-actions">
                    <button
                      type="button"
                      onClick={() => void handleLaunchInRoom(eng.id)}
                      disabled={!overview?.available || launching}
                    >
                      Launch in Room
                    </button>
                  </div>
                </article>
              ))}
              {filteredEngines.length === 0 && (
                <div className="empty-state">No engines match your filter.</div>
              )}
            </div>
          ) : section === 'skills' ? (
            <div className="card-grid" data-testid="registry-skills-list">
              {filteredSkills.map((skill) => (
                <article
                  key={skill.id}
                  className="hub-card clickable"
                  onClick={() => void openDoc(skill.docPath)}
                  data-testid={`skill-card-${skill.id}`}
                >
                  <div className="card-title-row">
                    <strong>{skill.id}</strong>
                    <span className="tag">{skill.category}</span>
                  </div>
                  <p className="card-desc">{skill.description}</p>
                  <div className="card-meta">
                    <code>{skill.docPath}</code>
                  </div>
                </article>
              ))}
              {filteredSkills.length === 0 && (
                <div className="empty-state">No skills match your filter.</div>
              )}
            </div>
          ) : section === 'workflows' ? (
            <div className="card-grid" data-testid="registry-workflows-list">
              {filteredWorkflows.map((wf) => (
                <article
                  key={wf.id}
                  className="hub-card clickable"
                  onClick={() => void openDoc(wf.docPath)}
                  data-testid={`workflow-card-${wf.id}`}
                >
                  <div className="card-title-row">
                    <strong>{wf.title}</strong>
                    <span className="pill-badge pill-neutral">
                      {(wf.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  {wf.intent && <p className="card-desc">{wf.intent}</p>}
                  <div className="card-meta">
                    <code>{wf.docPath}</code>
                  </div>
                </article>
              ))}
              {filteredWorkflows.length === 0 && (
                <div className="empty-state">No workflows match your filter.</div>
              )}
            </div>
          ) : (
            <div className="card-grid" data-testid="registry-knowledge-list">
              {filteredKnowledge.map((item) => (
                <article
                  key={item.id}
                  className={`hub-card ${item.isDirectory ? '' : 'clickable'}`}
                  onClick={() => {
                    if (!item.isDirectory) {
                      void openDoc(item.docPath);
                    }
                  }}
                  data-testid={`knowledge-card-${item.id}`}
                >
                  <div className="card-title-row">
                    <strong>{item.name}</strong>
                    <span className="tag">{item.kind}</span>
                  </div>
                  <div className="card-meta">
                    <code>{item.docPath}</code>
                    <span>
                      {item.isDirectory
                        ? `${item.filesCount} files`
                        : 'Click to preview'}
                    </span>
                  </div>
                </article>
              ))}
              {filteredKnowledge.length === 0 && (
                <div className="empty-state">No knowledge entries match your filter.</div>
              )}
            </div>
          )}
        </div>

        {selectedDocPath && (
          <aside className="doc-preview-pane" data-testid="doc-preview-pane">
            <div className="doc-preview-header">
              <div className="doc-preview-title">
                <strong>Document Preview</strong>
                <code>{selectedDocPath}</code>
                {!docLoading && !docError && (
                  <span className="doc-size">
                    {(docSizeBytes / 1024).toFixed(1)} KB
                  </span>
                )}
              </div>
              <button
                type="button"
                className="drawer-close-btn"
                onClick={() => setSelectedDocPath(null)}
                aria-label="Close document preview"
                data-testid="btn-close-doc-preview"
              >
                ×
              </button>
            </div>
            <div className="doc-preview-body">
              {docLoading ? (
                <div className="empty-state">Loading document...</div>
              ) : docError ? (
                <div className="inline-error">{docError}</div>
              ) : (
                <pre className="doc-code" data-testid="doc-preview-content">
                  {docContent}
                </pre>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

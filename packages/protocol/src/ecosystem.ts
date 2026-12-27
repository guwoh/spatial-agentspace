import { Type, type Static } from '@sinclair/typebox';
import {
  BoundedIdSchema,
  BoundedNameSchema,
  PositionSchema,
} from './schemas.js';

export const DYNAMIC_ADAPTER_IDS = [
  'agy',
  'agy-work',
  'shell',
  'gemini',
  'claude',
  'codex',
  'mock',
] as const;
export type DynamicAdapterId = (typeof DYNAMIC_ADAPTER_IDS)[number];

const DynamicAdapterSchema = Type.Union(
  DYNAMIC_ADAPTER_IDS.map((id) => Type.Literal(id)),
);

const NullableString = (maxLength = 1024) =>
  Type.Union([Type.String({ maxLength }), Type.Null()]);

export const CreateRoomRequestSchema = Type.Object(
  {
    roomId: Type.Optional(BoundedIdSchema),
    agentId: Type.Optional(BoundedIdSchema),
    name: BoundedNameSchema,
    adapter: DynamicAdapterSchema,
    cwd: Type.String({ minLength: 1, maxLength: 1024 }),
    floorKey: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
    args: Type.Optional(
      Type.Array(Type.String({ maxLength: 512 }), { maxItems: 32 }),
    ),
    task: Type.Optional(Type.String({ maxLength: 1024 })),
    autoStart: Type.Optional(Type.Boolean()),
    position: Type.Optional(PositionSchema),
  },
  { additionalProperties: false },
);
export type CreateRoomRequest = Static<typeof CreateRoomRequestSchema>;

export const UpdateRoomRequestSchema = Type.Object(
  {
    name: Type.Optional(BoundedNameSchema),
    adapter: Type.Optional(DynamicAdapterSchema),
    cwd: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
    floorKey: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 1024 }), Type.Null()]),
    ),
    args: Type.Optional(
      Type.Array(Type.String({ maxLength: 512 }), { maxItems: 32 }),
    ),
    task: Type.Optional(Type.Union([Type.String({ maxLength: 1024 }), Type.Null()])),
    position: Type.Optional(PositionSchema),
  },
  { additionalProperties: false },
);
export type UpdateRoomRequest = Static<typeof UpdateRoomRequestSchema>;

export const EcosystemEngineSchema = Type.Object(
  {
    id: Type.String(),
    version: Type.String(),
    classification: Type.String(),
    layer: Type.String(),
    location: Type.String(),
    entrypoint: Type.String(),
    cli: Type.Optional(Type.String()),
    description: Type.String(),
    usage: Type.Optional(Type.String()),
    dependencies: Type.Array(Type.String()),
    verificationStatus: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type EcosystemEngine = Static<typeof EcosystemEngineSchema>;

export const EcosystemSkillSchema = Type.Object(
  {
    id: Type.String(),
    category: Type.String(),
    docPath: Type.String(),
    description: Type.String(),
    exists: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type EcosystemSkill = Static<typeof EcosystemSkillSchema>;

export const EcosystemWorkflowSchema = Type.Object(
  {
    id: Type.String(),
    title: Type.String(),
    docPath: Type.String(),
    intent: Type.Optional(Type.String()),
    sizeBytes: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type EcosystemWorkflow = Static<typeof EcosystemWorkflowSchema>;

export const EcosystemKnowledgeEntrySchema = Type.Object(
  {
    id: Type.String(),
    kind: Type.Union([Type.Literal('context'), Type.Literal('research-lab'), Type.Literal('doc')]),
    name: Type.String(),
    docPath: Type.String(),
    isDirectory: Type.Boolean(),
    filesCount: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type EcosystemKnowledgeEntry = Static<typeof EcosystemKnowledgeEntrySchema>;

export const EcosystemOverviewSchema = Type.Object(
  {
    agentspaceRoot: Type.String(),
    available: Type.Boolean(),
    counts: Type.Object(
      {
        engines: Type.Integer({ minimum: 0 }),
        skills: Type.Integer({ minimum: 0 }),
        workflows: Type.Integer({ minimum: 0 }),
        knowledge: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    architectureSummary: NullableString(4096),
    indexedAt: Type.String(),
  },
  { additionalProperties: false },
);
export type EcosystemOverview = Static<typeof EcosystemOverviewSchema>;

export const DevSpaceWorkspaceSchema = Type.Object(
  {
    path: Type.String(),
    name: Type.String(),
    exists: Type.Boolean(),
    source: Type.Union([
      Type.Literal('devspace-config'),
      Type.Literal('agentspace'),
      Type.Literal('engine-allowed-root'),
    ]),
  },
  { additionalProperties: false },
);
export type DevSpaceWorkspace = Static<typeof DevSpaceWorkspaceSchema>;

export const DevSpaceStatusSchema = Type.Object(
  {
    configPath: Type.String(),
    configPresent: Type.Boolean(),
    host: NullableString(128),
    port: Type.Union([Type.Integer({ minimum: 1, maximum: 65535 }), Type.Null()]),
    publicBaseUrl: NullableString(512),
    mcpEndpoint: NullableString(512),
    serviceState: Type.String(),
    localProbe: Type.String(),
    geminiCli: Type.Object(
      {
        installed: Type.Boolean(),
        executable: NullableString(512),
        mcpState: Type.Union([
          Type.Literal('missing'),
          Type.Literal('registered'),
          Type.Literal('conflict'),
          Type.Literal('unavailable'),
        ]),
        summary: Type.String(),
      },
      { additionalProperties: false },
    ),
    geminiWeb: Type.Object(
      {
        oauthAllowed: Type.Boolean(),
        dropInPresent: Type.Boolean(),
        settingsUrl: Type.String(),
        summary: Type.String(),
      },
      { additionalProperties: false },
    ),
    clients: Type.Array(
      Type.Object(
        {
          name: Type.String(),
          settingsUrl: NullableString(512),
          hint: Type.String(),
        },
        { additionalProperties: false },
      ),
    ),
    checkedAt: Type.String(),
  },
  { additionalProperties: false },
);
export type DevSpaceStatus = Static<typeof DevSpaceStatusSchema>;

export const DevSpaceActionRequestSchema = Type.Object(
  {
    action: Type.Union([
      Type.Literal('check-status'),
      Type.Literal('probe-local'),
      Type.Literal('register-gemini-mcp'),
    ]),
    endpoint: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
  },
  { additionalProperties: false },
);
export type DevSpaceActionRequest = Static<typeof DevSpaceActionRequestSchema>;

export const DevSpaceLaunchWorkspaceRequestSchema = Type.Object(
  {
    workspacePath: Type.String({ minLength: 1, maxLength: 1024 }),
    name: Type.Optional(BoundedNameSchema),
    adapter: Type.Optional(DynamicAdapterSchema),
    args: Type.Optional(
      Type.Array(Type.String({ maxLength: 512 }), { maxItems: 32 }),
    ),
    task: Type.Optional(Type.String({ maxLength: 1024 })),
    autoStart: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type DevSpaceLaunchWorkspaceRequest = Static<
  typeof DevSpaceLaunchWorkspaceRequestSchema
>;

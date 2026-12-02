import { z } from "zod";

const string = z.string();
export const stringMap = z.record(string, string);
export const looseObject = z.record(string, z.unknown());

export const ErrorData = z.object({ error: string }).meta({ ref: "ErrorData" });

export const HealthData = z.object({ ready: z.boolean() }).meta({ ref: "HealthData" });

export const NodeData = z.object({
  name: string, ready: z.boolean(), version: string.nullable(),
  ownedCells: z.number().nullable(), residentCells: z.number().nullable(), rssBytes: z.number().nullable(),
}).meta({ ref: "NodeData" });

export const FleetData = z.object({
  nodes: z.array(NodeData), active: looseObject.nullable(), updatedAt: string,
}).meta({ ref: "FleetData" });

export const AppData = z.object({ name: string, active: string.nullable() }).meta({ ref: "AppData" });
export const AppsData = z.object({ apps: z.array(AppData) }).meta({ ref: "AppsData" });
export const CreateAppData = z.object({ name: string }).meta({ ref: "CreateAppData" });

export const ResourceData = z.object({ name: string, kind: z.enum(["kv", "sqlite"]) }).meta({ ref: "ResourceData" });
export const ResourcesData = z.object({ resources: z.array(ResourceData) }).meta({ ref: "ResourcesData" });

export const ProjectData = z.object({
  entry: string.optional(), source: string.optional(), files: stringMap.optional(),
  compatibilityDate: string.optional(), wasm: stringMap.optional(), services: stringMap.optional(),
  bindings: z.record(string, z.union([string, ResourceData])).optional(),
  crons: z.array(string).optional(),
  vars: stringMap.optional(),
  durableObjects: stringMap.optional(),
  workflows: stringMap.optional(),
  queues: z.object({
    producers: stringMap.optional(),
    consumers: z.record(string, z.object({ maxRetries: z.number().optional(), deadLetterQueue: string.optional() })).optional(),
  }).optional(),
  loaders: z.array(string).optional(),
}).meta({ ref: "ProjectData" });
export const PublishData = ProjectData.extend({ label: string }).meta({ ref: "PublishData" });

export const DeploymentData = z.object({
  id: string, app: string, label: string, version: string, createdAt: string,
}).meta({ ref: "DeploymentData" });
export const DeploymentsData = z.object({ deployments: z.array(DeploymentData) }).meta({ ref: "DeploymentsData" });
export const DeploymentDetailData = DeploymentData.extend({ bundle: ProjectData }).meta({ ref: "DeploymentDetailData" });

export const SecretData = z.object({ name: string, updatedAt: string }).meta({ ref: "SecretData" });
export const SecretsData = z.object({ secrets: z.array(SecretData) }).meta({ ref: "SecretsData" });
export const PutSecretData = z.object({ value: string }).meta({ ref: "PutSecretData" });

export const InvokeRequestData = z.object({
  path: string, method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).optional(),
  node: string.optional(), body: string.optional(),
}).meta({ ref: "InvokeRequestData" });
export const InvokeResponseData = z.object({
  node: string, status: z.number(), contentType: string.nullable(), body: string, truncated: z.boolean(),
}).meta({ ref: "InvokeResponseData" });

export const McpRequestData = z.object({
  jsonrpc: z.literal("2.0"), method: string, id: z.union([string, z.number()]).optional(), params: looseObject.optional(),
}).meta({ ref: "McpRequestData" });

export const EntitiesData = z.object({
  app: string, version: string.nullable(), label: string.nullable(), deployedAt: string.nullable(),
  compatibilityDate: string.nullable(),
  storage: z.array(z.object({
    kind: z.enum(["kv", "sqlite"]), name: string.nullable(), aliases: z.array(string),
  })),
  services: stringMap, crons: z.array(string), assets: z.array(string), modules: z.array(string), wasm: z.array(string),
  vars: z.array(string), secrets: z.array(string), durableObjects: stringMap, workflows: stringMap,
  queues: z.object({
    producers: stringMap,
    consumers: z.record(string, z.object({ maxRetries: z.number().optional(), deadLetterQueue: string.optional() })),
  }),
  loaders: z.array(string),
}).meta({ ref: "EntitiesData" });

export const StorageData = z.object({
  entries: z.array(z.array(z.unknown())).optional(),
  tables: z.array(string).optional(),
  columns: z.array(string).optional(),
  rows: z.array(looseObject).optional(),
  rowsRead: z.number().optional(),
  rowsWritten: z.number().optional(),
}).meta({ ref: "StorageData" });

export const ObjectsData = z.object({
  objects: z.array(z.object({ key: string, size: z.number(), uploaded: string.nullable() })),
  truncated: z.boolean(),
}).meta({ ref: "ObjectsData" });

export const DurableData = z.object({
  objects: z.array(z.object({ className: string, id: string, version: string })),
}).meta({ ref: "DurableData" });

export const QueueStatsData = z.object({
  name: string, consumer: z.object({ maxRetries: z.number().optional(), deadLetterQueue: string.optional() }).nullable(),
  sent: z.number(), processed: z.number(), retried: z.number(), deadLettered: z.number(),
  lastSentAt: string.nullable(), lastProcessedAt: string.nullable(),
}).meta({ ref: "QueueStatsData" });
export const InstanceData = z.object({ binding: string, id: string, createdAt: string, status: z.unknown() }).meta({ ref: "InstanceData" });
export const InstancesData = z.object({ instances: z.array(InstanceData) }).meta({ ref: "InstancesData" });
export const DeadLetterData = z.object({
  queue: string, body: z.unknown(), attempts: z.number(), at: z.number(), reason: string, movedTo: string.optional(),
}).meta({ ref: "DeadLetterData" });
export const DeadLettersData = z.object({ deadLetters: z.array(DeadLetterData) }).meta({ ref: "DeadLettersData" });
export const StartWorkflowData = z.object({ id: string.optional(), params: z.unknown().optional() }).meta({ ref: "StartWorkflowData" });
export const WorkflowEventData = z.object({ type: string, payload: z.unknown().optional() }).meta({ ref: "WorkflowEventData" });
export const SendMessageData = z.object({ body: z.unknown() }).meta({ ref: "SendMessageData" });

export const ActivityData = z.object({
  queue: z.object({
    sent: z.number(), processed: z.number(), retried: z.number(),
    lastSentAt: string.nullable(), lastProcessedAt: string.nullable(),
  }),
  queues: z.array(QueueStatsData),
  deadLetters: z.number(),
  loaderRequests: z.number(),
  workflows: z.array(z.object({
    id: string, createdAt: string, steps: z.array(z.unknown()), status: looseObject,
  })),
  instances: z.array(InstanceData),
}).meta({ ref: "ActivityData" });

export const SpecInfoData = z.object({
  name: string, kind: z.enum(["openapi", "asyncapi"]), title: string, version: string, updatedAt: string,
}).meta({ ref: "SpecInfoData" });
export const SpecsData = z.object({ specs: z.array(SpecInfoData) }).meta({ ref: "SpecsData" });
export const PutSpecData = z.object({
  kind: z.enum(["openapi", "asyncapi"]).optional(),
  content: z.union([string, looseObject]),
}).meta({ ref: "PutSpecData" });
export const SpecDocumentData = looseObject.meta({ ref: "SpecDocumentData" });

export const ProjectSummaryData = z.object({
  name: string, version: string.nullable(), label: string.nullable(), deployedAt: string.nullable(),
  storage: z.object({ kv: z.number(), sqlite: z.number() }),
  services: z.array(string), crons: z.number(), assets: z.number(), modules: z.number(), wasm: z.number(),
  specs: z.array(z.object({ name: string, kind: z.enum(["openapi", "asyncapi"]), title: string })),
}).meta({ ref: "ProjectSummaryData" });
export const ProjectsData = z.object({ projects: z.array(ProjectSummaryData) }).meta({ ref: "ProjectsData" });

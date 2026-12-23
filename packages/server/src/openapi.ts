/**
 * OpenAPI 3.1 specification generator.
 *
 * Request body schemas are derived from Zod schemas via z.toJSONSchema (Zod v4).
 * Response schemas are defined inline since they come from TypeScript types.
 */

import { toJSONSchema, type z } from 'zod'
import {
  ChallengeBodySchema,
  EvaluateBodySchema,
  FileAppealBodySchema,
  GuardBodySchema,
  LateSignalsBodySchema,
  RecordSpendBodySchema,
  ResolveAppealBodySchema,
  SplitBodySchema,
  SweepBodySchema,
} from './schemas.js'

// ---------------------------------------------------------------------------
// Reusable component schemas
// ---------------------------------------------------------------------------

const errorResponseSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: { type: 'array', items: {} },
      },
    },
  },
} as const

const reasonSchema = {
  type: 'object',
  required: ['code', 'category', 'points', 'description'],
  properties: {
    code: { type: 'string', description: 'Reason code, for example EMAIL_NORM_MATCH.' },
    category: { type: 'string' },
    points: { type: 'number' },
    description: { type: 'string' },
  },
} as const

const tierEnum = ['allow', 'allow_reduced', 'step_up', 'hold', 'deny'] as const

const decisionResponseSchema = {
  type: 'object',
  description: 'A decision returned by evaluate().',
  required: [
    'decisionId',
    'accountId',
    'tier',
    'score',
    'reasons',
    'phase',
    'evaluationDurationMs',
    'mode',
    'grant',
    'error',
  ],
  properties: {
    decisionId: { type: 'string' },
    accountId: {
      type: ['string', 'null'],
      description: 'Pass to /v1/guard and /v1/record-spend. Null only when evaluation failed.',
    },
    tier: { type: 'string', enum: tierEnum },
    score: { type: 'number', description: 'Risk score 0 to 100. Always 0 in shadow mode.' },
    reasons: { type: 'array', items: reasonSchema },
    phase: { type: 'string', enum: ['sync', 'async'] },
    evaluationDurationMs: { type: 'number' },
    mode: { type: 'string', enum: ['enforce', 'shadow'] },
    grant: {
      type: ['object', 'null'],
      properties: {
        grantId: { type: 'string' },
        amount: { type: 'number' },
        benefitType: { type: 'string' },
        status: { type: 'string' },
        isNew: { type: 'boolean' },
      },
    },
    error: { type: ['string', 'null'] },
    shadow: {
      type: ['object', 'null'],
      description:
        'Shadow mode only: what enforce mode would have decided. In shadow mode the top-level tier is always allow.',
      properties: {
        tier: { type: 'string', enum: tierEnum },
        score: { type: 'number' },
        reasons: { type: 'array', items: reasonSchema },
      },
    },
  },
} as const

const lateSignalResultSchema = {
  type: 'object',
  description: 'Result of recording clues that arrived after sign-up.',
  properties: {
    merged: { type: 'boolean', description: 'True if the account joined another group.' },
    frozen: { type: 'boolean', description: 'True if any grants were frozen.' },
    clusterId: { type: ['string', 'null'] },
    frozenGrantIds: { type: 'array', items: { type: 'string' } },
    tier: { type: 'string', enum: tierEnum },
    score: { type: 'number' },
    reasons: { type: 'array', items: reasonSchema },
  },
} as const

const guardResultSchema = {
  type: 'object',
  required: ['allowed', 'remainingCredits', 'dailyRemaining', 'modelTier'],
  properties: {
    allowed: { type: 'boolean' },
    remainingCredits: { type: 'number' },
    dailyRemaining: { type: 'number' },
    modelTier: { type: 'string', enum: ['standard', 'reduced', 'cheapest'] },
    reason: { type: 'string', nullable: true },
  },
} as const

const recordSpendResultSchema = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    remaining: { type: 'number' },
    dailyRemaining: { type: 'number' },
    reason: { type: 'string' },
  },
} as const

const clusterSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    appId: { type: 'string' },
    memberCount: { type: 'integer' },
    maxScore: { type: 'number', nullable: true },
    status: {
      type: 'string',
      enum: ['active', 'flagged', 'frozen', 'reviewed', 'banned', 'approved'],
    },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const

const redactedAccountSchema = {
  type: 'object',
  description: 'Account with PII hashes (emailNormHash, phoneHash) omitted.',
  properties: {
    id: { type: 'string', format: 'uuid' },
    appId: { type: 'string' },
    externalId: { type: 'string' },
    provider: { type: 'string', nullable: true },
    clusterId: { type: 'string', format: 'uuid', nullable: true },
    status: { type: 'string', enum: ['active', 'suspended', 'banned', 'appeal_pending'] },
    riskScore: { type: 'integer' },
    riskTier: { type: 'string' },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const

const appealSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    appId: { type: 'string' },
    accountId: { type: 'string', format: 'uuid' },
    grantId: { type: 'string', format: 'uuid', nullable: true },
    status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'withdrawn'] },
    reason: { type: 'string' },
    reviewedBy: { type: 'string', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const

// ---------------------------------------------------------------------------
// Helper to convert a Zod schema to a plain JSON Schema object
// ---------------------------------------------------------------------------

function zodToSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  return toJSONSchema(schema) as Record<string, unknown>
}

function requestBody(schema: z.ZodTypeAny, description?: string) {
  return {
    required: true,
    content: {
      'application/json': {
        schema: zodToSchema(schema),
      },
    },
    ...(description ? { description } : {}),
  }
}

function jsonResponse(schemaRef: string, description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: { $ref: `#/components/schemas/${schemaRef}` },
      },
    },
  }
}

function errorResponse(description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorResponse' },
      },
    },
  }
}

const READ_SECURITY = [{ readKey: [] }, { writeKey: [] }]
const WRITE_SECURITY = [{ writeKey: [] }]

// ---------------------------------------------------------------------------
// Main OpenAPI spec generator
// ---------------------------------------------------------------------------

export function generateOpenApiSpec(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'tierguard HTTP API',
      version: '0.0.1',
      description:
        'Optional self-hosted HTTP API for non-JS backends (Python, Go, Rails, Laravel, PHP).',
    },
    components: {
      securitySchemes: {
        readKey: {
          type: 'http',
          scheme: 'bearer',
          description: 'Read API key. Grants access to non-mutating operations.',
        },
        writeKey: {
          type: 'http',
          scheme: 'bearer',
          description: 'Write API key. Required for mutating operations. Also grants read access.',
        },
      },
      schemas: {
        ErrorResponse: errorResponseSchema,
        DecisionResponse: decisionResponseSchema,
        GuardResult: guardResultSchema,
        RecordSpendResult: recordSpendResultSchema,
        LateSignalResult: lateSignalResultSchema,
        Cluster: clusterSchema,
        RedactedAccount: redactedAccountSchema,
        Appeal: appealSchema,
      },
    },
    paths: {
      '/v1/health': {
        get: {
          summary: 'Health check',
          description: 'Returns the server and database status. No authentication required.',
          operationId: 'getHealth',
          tags: ['System'],
          responses: {
            '200': {
              description: 'Server is healthy.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['ok', 'degraded'] },
                      db: { type: 'string' },
                      timestamp: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
            '503': errorResponse('Database unreachable.'),
          },
        },
      },

      '/v1/evaluate': {
        post: {
          summary: 'Evaluate a signup or login event',
          description:
            'Runs the full scoring engine and credit policy, returning a decision and optional grant.',
          operationId: 'evaluate',
          tags: ['Evaluation'],
          security: READ_SECURITY,
          requestBody: requestBody(EvaluateBodySchema),
          responses: {
            '200': jsonResponse('DecisionResponse', 'Evaluation result.'),
            '401': errorResponse('Missing or invalid API key.'),
            '422': errorResponse('Validation error.'),
            '500': errorResponse('Internal error.'),
          },
        },
      },

      '/v1/challenge': {
        post: {
          summary: 'Issue a challenge token',
          description:
            'Issues a server-signed challenge token for the browser SDK anti-tamper flow.',
          operationId: 'issueChallenge',
          tags: ['Evaluation'],
          security: READ_SECURITY,
          requestBody: requestBody(ChallengeBodySchema),
          responses: {
            '200': {
              description: 'Challenge token issued.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['token'],
                    properties: { token: { type: 'string' } },
                  },
                },
              },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/guard': {
        post: {
          summary: 'Pre-spend guard check',
          description:
            'Fast indexed check: does this account have enough credits to cover the requested cost?',
          operationId: 'guard',
          tags: ['Credits'],
          security: READ_SECURITY,
          requestBody: requestBody(GuardBodySchema),
          responses: {
            '200': jsonResponse('GuardResult', 'Guard result.'),
            '401': errorResponse('Missing or invalid API key.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/record-spend': {
        post: {
          summary: 'Record actual spend with atomic decrement',
          description:
            'Atomically deducts credits. Credits can never go negative. Call after a guarded action completes. Requires write key.',
          operationId: 'recordSpend',
          tags: ['Credits'],
          security: WRITE_SECURITY,
          requestBody: requestBody(RecordSpendBodySchema),
          responses: {
            '200': jsonResponse('RecordSpendResult', 'Spend result.'),
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Read key used; write key required.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/signals': {
        post: {
          summary: 'Record clues that arrive after sign-up',
          description:
            "Send a card fingerprint, verified phone, email or OAuth subject learned after sign-up. Values are normalised and hashed on the server. If the clue links the account to an existing group, the group is flagged and the later accounts' unused grants are frozen. Requires write key.",
          operationId: 'recordSignals',
          tags: ['Evaluation'],
          security: WRITE_SECURITY,
          requestBody: requestBody(LateSignalsBodySchema),
          responses: {
            '200': jsonResponse('LateSignalResult', 'Clues recorded and the account re-scored.'),
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Read key used; write key required.'),
            '404': errorResponse('Account not found in this app.'),
            '422': errorResponse('Validation error, or a value that cannot be parsed.'),
          },
        },
      },

      '/v1/accounts/{id}': {
        get: {
          summary: 'Get account by ID',
          description: 'Returns account metadata with PII hashes omitted.',
          operationId: 'getAccount',
          tags: ['Accounts'],
          security: READ_SECURITY,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': jsonResponse('RedactedAccount', 'Account found.'),
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Account not found.'),
          },
        },
      },

      '/v1/clusters': {
        get: {
          summary: 'List clusters',
          description: 'Returns clusters, optionally filtered by status.',
          operationId: 'listClusters',
          tags: ['Clusters'],
          security: READ_SECURITY,
          parameters: [
            { name: 'appId', in: 'query', schema: { type: 'string', default: 'default' } },
            {
              name: 'status',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['active', 'flagged', 'frozen', 'reviewed', 'banned', 'approved'],
              },
            },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
          ],
          responses: {
            '200': {
              description: 'List of clusters.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      clusters: { type: 'array', items: { $ref: '#/components/schemas/Cluster' } },
                      limit: { type: 'integer' },
                      offset: { type: 'integer' },
                    },
                  },
                },
              },
            },
            '401': errorResponse('Missing or invalid API key.'),
          },
        },
      },

      '/v1/clusters/{id}': {
        get: {
          summary: 'Get cluster by ID',
          operationId: 'getCluster',
          tags: ['Clusters'],
          security: READ_SECURITY,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': jsonResponse('Cluster', 'Cluster found.'),
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/clusters/{id}/split': {
        post: {
          summary: 'Emergency cluster split',
          description:
            'Removes the listed accounts from the cluster into a new cluster, re-scores them, and unfreezes their grants if the new cluster is clean. Requires a write key.',
          operationId: 'splitCluster',
          tags: ['Clusters'],
          security: WRITE_SECURITY,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          requestBody: requestBody(SplitBodySchema),
          responses: {
            '200': {
              description: 'Split result.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/clusters/{id}/members': {
        get: {
          summary: 'List cluster members',
          description: 'Returns all accounts that belong to the cluster.',
          operationId: 'listClusterMembers',
          tags: ['Clusters'],
          security: READ_SECURITY,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': {
              description: 'Member list.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/clusters/{id}/signals': {
        get: {
          summary: 'Cluster shared signal clues',
          description:
            'Returns aggregated signal types shared among cluster members (hashes redacted).',
          operationId: 'listClusterSignals',
          tags: ['Clusters'],
          security: READ_SECURITY,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': {
              description: 'Signal summary.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/clusters/{id}/merges': {
        get: {
          summary: 'Cluster merge log timeline',
          description: 'Returns all merge_log entries that involved this cluster.',
          operationId: 'listClusterMerges',
          tags: ['Clusters'],
          security: READ_SECURITY,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': {
              description: 'Merge timeline.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/clusters/{id}/approve': {
        post: {
          summary: 'Approve a cluster',
          description:
            'Marks the cluster as reviewed/approved and unfreezes all its grants. Requires a write key.',
          operationId: 'approveCluster',
          tags: ['Clusters'],
          security: WRITE_SECURITY,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': {
              description: 'Cluster approved.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/clusters/{id}/ban': {
        post: {
          summary: 'Ban a cluster',
          description:
            'Marks the cluster as permanently banned and freezes all its grants. Requires a write key.',
          operationId: 'banCluster',
          tags: ['Clusters'],
          security: WRITE_SECURITY,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          ],
          responses: {
            '200': {
              description: 'Cluster banned.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '404': errorResponse('Cluster not found.'),
          },
        },
      },

      '/v1/grants': {
        get: {
          summary: 'List grants for an account',
          description:
            'Returns all grants for a given account. Accepts internal UUID or app external id.',
          operationId: 'listGrants',
          tags: ['Grants'],
          security: READ_SECURITY,
          parameters: [
            {
              name: 'accountId',
              in: 'query',
              required: true,
              schema: { type: 'string' },
              description: 'Internal UUID or app external user id.',
            },
            { name: 'appId', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'Grant list.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '400': errorResponse('Missing accountId parameter.'),
            '401': errorResponse('Missing or invalid API key.'),
            '404': errorResponse('Account not found.'),
          },
        },
      },

      '/v1/config': {
        get: {
          summary: 'Get resolved config',
          description:
            'Returns the current resolved tierguard configuration (HMAC secret and keys are redacted).',
          operationId: 'getConfig',
          tags: ['System'],
          security: READ_SECURITY,
          responses: {
            '200': {
              description: 'Resolved config.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
          },
        },
      },

      '/v1/grants/{id}/unfreeze': {
        post: {
          summary: 'Manually unfreeze a grant',
          description: 'Sets grant status back to released. Requires a write key.',
          operationId: 'unfreezeGrant',
          tags: ['Grants'],
          security: WRITE_SECURITY,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': {
              description: 'Grant unfrozen.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      unfrozen: { type: 'boolean' },
                      grantId: { type: 'string', format: 'uuid' },
                    },
                  },
                },
              },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '404': errorResponse('Grant not found.'),
          },
        },
      },

      '/v1/appeals': {
        post: {
          summary: 'File an appeal',
          description:
            'Files an appeal for a frozen grant. Pauses the 48-hour clawback timer while pending. Requires a write key.',
          operationId: 'fileAppeal',
          tags: ['Appeals'],
          security: WRITE_SECURITY,
          requestBody: requestBody(FileAppealBodySchema),
          responses: {
            '201': jsonResponse('Appeal', 'Appeal created.'),
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/appeals/{id}/resolve': {
        post: {
          summary: 'Resolve an appeal',
          description:
            'Approve or reject a pending appeal. Approve unfreezes the grant. Requires a write key.',
          operationId: 'resolveAppeal',
          tags: ['Appeals'],
          security: WRITE_SECURITY,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          requestBody: requestBody(ResolveAppealBodySchema),
          responses: {
            '200': {
              description: 'Resolution result.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
            '404': errorResponse('Appeal not found.'),
            '422': errorResponse('Validation error.'),
          },
        },
      },

      '/v1/sweep': {
        post: {
          summary: 'Run maintenance sweep',
          description:
            'Releases delayed grants, processes automatic clawbacks, and re-checks fresh cluster merges. Requires a write key.',
          operationId: 'sweep',
          tags: ['System'],
          security: WRITE_SECURITY,
          requestBody: requestBody(SweepBodySchema),
          responses: {
            '200': {
              description: 'Sweep completed.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      releasedGrants: { type: 'integer' },
                      clawedBackGrants: { type: 'integer' },
                      recheckedMerges: { type: 'integer' },
                      completedAt: { type: 'string', format: 'date-time' },
                    },
                  },
                },
              },
            },
            '401': errorResponse('Missing or invalid API key.'),
            '403': errorResponse('Write key required.'),
          },
        },
      },
    },
  }
}

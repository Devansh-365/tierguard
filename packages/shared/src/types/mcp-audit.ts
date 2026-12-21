/**
 * An audit log entry for every MCP tool invocation (section 3.2, WP11).
 * Minimum columns per plan spec.
 */
export interface McpAuditEntry {
  readonly id: string
  readonly toolName: string
  readonly scope: string
  readonly caller: string
  /** Hash of the input to avoid storing raw PII */
  readonly inputHash: string
  readonly resultSummary: string
  readonly createdAt: Date
}

export interface InsertAuditData {
  toolName: string
  scope: string
  caller: string
  inputHash: string
  resultSummary: string
}

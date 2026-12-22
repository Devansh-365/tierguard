/**
 * Output helpers for the CLI.
 * Supports plain text (default) and --json mode for machine consumption.
 */

export interface OutputContext {
  json: boolean
  yes: boolean
}

export function ok(ctx: OutputContext, message: string, data?: unknown): void {
  if (ctx.json) {
    console.log(JSON.stringify({ ok: true, message, data: data ?? null }))
  } else {
    console.log(`  ok  ${message}`)
  }
}

export function fail(ctx: OutputContext, message: string, data?: unknown): void {
  if (ctx.json) {
    console.error(JSON.stringify({ ok: false, message, data: data ?? null }))
  } else {
    console.error(`  !! ${message}`)
  }
}

export function info(ctx: OutputContext, message: string): void {
  if (!ctx.json) {
    console.log(`     ${message}`)
  }
}

export function step(ctx: OutputContext, n: number, total: number, label: string): void {
  if (!ctx.json) {
    console.log(`\n[${n}/${total}] ${label}`)
  }
}

export function header(ctx: OutputContext, title: string): void {
  if (!ctx.json) {
    console.log(`\n${title}`)
    console.log('─'.repeat(title.length))
  }
}

export function jsonResult(ctx: OutputContext, data: unknown): void {
  if (ctx.json) {
    console.log(JSON.stringify({ ok: true, data }))
  }
}

export function table(ctx: OutputContext, rows: Record<string, string>[]): void {
  if (ctx.json) {
    console.log(JSON.stringify({ ok: true, data: rows }))
    return
  }
  if (rows.length === 0) {
    console.log('     (none)')
    return
  }
  const keys = Object.keys(rows[0] ?? {})
  const widths = keys.map((k) => Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length)))
  const header = keys.map((k, i) => k.padEnd(widths[i] ?? k.length)).join('  ')
  console.log(`  ${header}`)
  console.log(`  ${widths.map((w) => '-'.repeat(w)).join('  ')}`)
  for (const row of rows) {
    console.log(`  ${keys.map((k, i) => String(row[k] ?? '').padEnd(widths[i] ?? 0)).join('  ')}`)
  }
}

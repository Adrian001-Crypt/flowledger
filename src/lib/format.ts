export function shortAddress(a: string | null | undefined, chars = 4): string {
  if (!a) return '—'
  return `${a.slice(0, 2 + chars)}…${a.slice(-chars)}`
}

export const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

function offsetLabel(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'shortOffset' }).formatToParts(d)
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
}

/** "Nov 5, 2026" */
export function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** "Nov 5, 2026, 14:00" in local time. */
export function fmtDateTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** Unambiguous: "Nov 5, 2026, 14:00 GMT+8 (Asia/Shanghai) · 2026-11-05T06:00:00Z". Use on confirmation screens. */
export function fmtExact(ts: number): string {
  const d = new Date(ts * 1000)
  return `${fmtDateTime(ts)} ${offsetLabel(d)} (${localTimeZone}) · ${d.toISOString().replace('.000', '')}`
}

export function fmtRelative(ts: number, now: number): string {
  const diff = ts - now
  const abs = Math.abs(diff)
  const units: [number, string][] = [[86_400 * 30, 'mo'], [86_400, 'd'], [3_600, 'h'], [60, 'm']]
  for (const [s, label] of units) {
    if (abs >= s) {
      const v = Math.floor(abs / s)
      return diff >= 0 ? `in ${v}${label}` : `${v}${label} ago`
    }
  }
  return diff >= 0 ? 'in <1m' : 'just now'
}

export function fmtDuration(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? '' : 's'}`
  if (seconds % 3_600 === 0) return `${seconds / 3_600}h`
  return `${Math.round(seconds / 60)}m`
}

/** Value for <input type="datetime-local"> from unix seconds (local time). */
export function toDateTimeLocal(ts: number): string {
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromDateTimeLocal(v: string): number | null {
  if (!v) return null
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? null : Math.floor(t / 1000)
}

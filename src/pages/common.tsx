import type { ReactNode } from 'react'
import { useConnection } from 'wagmi'
import type { Dataset } from '../shared/domain'
import { roleOf, type Role } from '../shared/workspace'
import { useApp } from '../lib/app'
import { Card, cx, LoadingBlock } from '../components/ui'

/** App-layer role of the connected wallet in the current workspace (Demo: read-only viewer). */
export function useRole(): Role | null {
  const { mode, workspace, session } = useApp()
  const { address } = useConnection()
  if (mode === 'demo') return 'viewer'
  if (!session) return null
  return roleOf(workspace, address)
}

/** Renders children only once a dataset exists; shows loading or nothing (banners explain errors). */
export function WithData({ children }: { children: (d: Dataset) => ReactNode }) {
  const { dataset, datasetLoading } = useApp()
  if (datasetLoading) {
    return (
      <Card>
        <LoadingBlock rows={6} />
      </Card>
    )
  }
  if (!dataset) return null
  return <>{children(dataset)}</>
}

export type Period = '30d' | '90d' | 'ytd' | 'all'
export const periods: { id: Period; label: string }[] = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'ytd', label: 'Year to date' },
  { id: 'all', label: 'All time' },
]

export function periodRange(p: Period, now: number) {
  if (p === '30d') return { from: now - 30 * 86_400, to: now }
  if (p === '90d') return { from: now - 90 * 86_400, to: now }
  if (p === 'ytd') return { from: Math.floor(Date.UTC(new Date(now * 1000).getUTCFullYear(), 0, 1) / 1000), to: now }
  return { from: 0, to: now }
}

export function PeriodSelector({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-ink-200 bg-white p-0.5" role="radiogroup" aria-label="Time range">
      {periods.map((p) => (
        <button
          key={p.id}
          role="radio"
          aria-checked={value === p.id}
          onClick={() => onChange(p.id)}
          className={cx('rounded-md px-2.5 py-1 text-xs font-medium', value === p.id ? 'bg-ink-900 text-white' : 'text-ink-500 hover:text-ink-800')}
        >
          {p.label}
        </button>
      ))}
    </div>
  )
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[]; label: string }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-ink-200 bg-white p-0.5" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx('rounded-md px-2.5 py-1 text-xs font-medium', value === o.id ? 'bg-ink-900 text-white' : 'text-ink-500 hover:text-ink-800')}
        >
          {o.label}
          {o.count !== undefined && <span className={cx('ml-1', value === o.id ? 'text-ink-300' : 'text-ink-300')}>{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

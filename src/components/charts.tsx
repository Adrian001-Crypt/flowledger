import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatUsdc, formatUsdcCompact } from '../shared/amounts'

/** Validated palette (dataviz validator, light surface): teal = inflow / released, indigo = outflow / held. */
export const SERIES = { inflow: '#0d9488', outflow: '#4f46e5', track: '#e6ebf1' }

export function CashflowChart({ data }: { data: { month: string; inflow: bigint; outflow: bigint; net: bigint }[] }) {
  const rows = data.map((d) => ({
    month: new Date(`${d.month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
    inflow: Number(d.inflow) / 1e6,
    outflow: Number(d.outflow) / 1e6,
    raw: d,
  }))
  return (
    <div className="h-64 w-full" role="img" aria-label="Monthly inflow and outflow bar chart. A table with the same data follows.">
      <ResponsiveContainer>
        <BarChart data={rows} barGap={2} barCategoryGap="28%" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#eef1f5" />
          <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: '#cdd6e1' }} tick={{ fontSize: 11, fill: '#7389a3' }} />
          <YAxis tickLine={false} axisLine={false} width={48} tick={{ fontSize: 11, fill: '#7389a3' }} tickFormatter={(v: number) => formatUsdcCompact(BigInt(Math.round(v * 1e6)))} />
          <Tooltip
            cursor={{ fill: 'rgba(11,27,46,0.04)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const r = (payload[0].payload as (typeof rows)[number]).raw
              return (
                <div className="rounded-lg border border-ink-100 bg-white px-3 py-2 text-xs shadow-lg">
                  <div className="mb-1 font-medium text-ink-800">{r.month}</div>
                  <div className="num flex justify-between gap-4"><span className="flex items-center gap-1.5 text-ink-500"><i className="size-2 rounded-sm" style={{ background: SERIES.inflow }} />Inflow</span>{formatUsdc(r.inflow)}</div>
                  <div className="num flex justify-between gap-4"><span className="flex items-center gap-1.5 text-ink-500"><i className="size-2 rounded-sm" style={{ background: SERIES.outflow }} />Outflow</span>{formatUsdc(r.outflow)}</div>
                  <div className="num mt-1 flex justify-between gap-4 border-t border-ink-100 pt-1 font-medium text-ink-800"><span>Net</span>{formatUsdc(r.net, { sign: true })}</div>
                </div>
              )
            }}
          />
          <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 11, color: '#4a6585' }} formatter={(v) => <span className="text-ink-600">{v}</span>} />
          <Bar dataKey="inflow" name="Inflow" fill={SERIES.inflow} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="outflow" name="Outflow" fill={SERIES.outflow} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Stacked progress: released | held in escrow | not yet funded (track). */
export function EscrowBar({ total, released, held, refunded = 0n }: { total: bigint; released: bigint; held: bigint; refunded?: bigint }) {
  const base = total > 0n ? total : 1n
  const pct = (v: bigint) => `${(Number((v * 10_000n) / base) / 100).toFixed(2)}%`
  return (
    <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full" style={{ background: SERIES.track }} role="img" aria-label={`Released ${formatUsdc(released)}, held ${formatUsdc(held)}, refunded ${formatUsdc(refunded)} of ${formatUsdc(total)}`}>
      {released > 0n && <div style={{ width: pct(released), background: SERIES.inflow }} className="rounded-full" />}
      {held > 0n && <div style={{ width: pct(held), background: SERIES.outflow }} className="rounded-full" />}
    </div>
  )
}

export function EscrowLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-ink-500">
      <span className="flex items-center gap-1.5"><i className="size-2 rounded-sm" style={{ background: SERIES.inflow }} />Released</span>
      <span className="flex items-center gap-1.5"><i className="size-2 rounded-sm" style={{ background: SERIES.outflow }} />Held in escrow</span>
      <span className="flex items-center gap-1.5"><i className="size-2 rounded-sm border border-ink-200" style={{ background: SERIES.track }} />Not funded / refunded</span>
    </div>
  )
}

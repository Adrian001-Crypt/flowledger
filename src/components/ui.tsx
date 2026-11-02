import * as Dialog from '@radix-ui/react-dialog'
import * as RTooltip from '@radix-ui/react-tooltip'
import clsx from 'clsx'
import { AlertTriangle, Check, CheckCircle2, Clock, Copy, ExternalLink, Info, Loader2, X, XCircle } from 'lucide-react'
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { explorerAddressUrl, explorerTxUrl } from '../shared/chains'
import { formatUsdc } from '../shared/amounts'
import { shortAddress } from '../lib/format'
import { useApp, useLabeler } from '../lib/app'
import { REPLACED_MESSAGE, type TxFlowState } from '../lib/tx'

export const cx = clsx

// ---------------------------------------------------------------- Button

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent'
const variants: Record<Variant, string> = {
  primary: 'bg-ink-900 text-white hover:bg-ink-800 disabled:bg-ink-300',
  accent: 'bg-accent-600 text-white hover:bg-accent-700 disabled:bg-ink-300',
  secondary: 'border border-ink-200 bg-white text-ink-800 hover:bg-ink-50 disabled:text-ink-300',
  ghost: 'text-ink-600 hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300',
  danger: 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 disabled:text-ink-300',
}

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }
>(function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        variants[variant],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
})

// ---------------------------------------------------------------- Layout primitives

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('card', className)} {...rest}>
      {children}
    </div>
  )
}

export function CardHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-6">
      {back && <div className="mb-2">{back}</div>}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-ink-900">{title}</h1>
          {subtitle && <p className="mt-1 max-w-3xl text-sm text-ink-500">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}

export function Stat({ label, value, hint, tone = 'default', definition }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'accent' | 'warn'; definition?: string }) {
  return (
    <Card className="px-4 py-3.5">
      <div className="flex items-center gap-1 text-xs font-medium text-ink-500">
        {label}
        {definition && (
          <Tooltip content={definition}>
            <button type="button" className="text-ink-300 hover:text-ink-500" aria-label={`How "${label}" is calculated`}>
              <Info className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </div>
      <div className={cx('num mt-1.5 text-xl font-semibold tracking-tight', tone === 'accent' ? 'text-accent-700' : tone === 'warn' ? 'text-amber-700' : 'text-ink-900')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-400">{hint}</div>}
    </Card>
  )
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-3 rounded-full bg-ink-50 p-3 text-ink-400">{icon}</div>}
      <p className="text-sm font-medium text-ink-800">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-ink-500">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-ink-100', className)} />
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-5 w-full" />
      ))}
    </div>
  )
}

export function Notice({ tone = 'info', title, children, action }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const styles = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-rose-200 bg-rose-50 text-rose-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }[tone]
  const Icon = { info: Info, warn: AlertTriangle, error: XCircle, success: CheckCircle2 }[tone]
  return (
    <div className={cx('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm', styles)} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cx(title && 'mt-0.5', 'opacity-90')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- Badges

const badgeTones = {
  gray: 'bg-ink-100 text-ink-600',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200',
  teal: 'bg-accent-50 text-accent-700 ring-accent-100',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  dark: 'bg-ink-800 text-white',
} as const
export type BadgeTone = keyof typeof badgeTones

export function Badge({ tone = 'gray', children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-transparent ring-inset', badgeTones[tone], className)}>{children}</span>
}

const statusMap: Record<string, [BadgeTone, string]> = {
  Draft: ['gray', 'Draft · unfunded'],
  Active: ['blue', 'Active'],
  Completed: ['green', 'Completed'],
  Cancelled: ['gray', 'Cancelled'],
  Settled: ['violet', 'Settled'],
  unfunded: ['gray', 'Not covered by escrow'],
  'awaiting-delivery': ['blue', 'Awaiting delivery'],
  overdue: ['amber', 'Overdue'],
  reclaimable: ['amber', 'Overdue · reclaimable'],
  'in-review': ['teal', 'In review'],
  'review-expired': ['amber', 'Review expired · payee may release'],
  'revision-requested': ['amber', 'Changes requested'],
  released: ['green', 'Released'],
  cancelled: ['gray', 'Cancelled'],
  scheduled: ['blue', 'Scheduled'],
  claimable: ['teal', 'Claimable'],
  paid: ['green', 'Paid'],
}

export function StatusBadge({ status }: { status: string }) {
  const [tone, label] = statusMap[status] ?? ['gray', status]
  return <Badge tone={tone}>{label}</Badge>
}

export function OriginBadge() {
  const { mode } = useApp()
  if (mode === 'demo') return <Badge tone="amber">Demo data</Badge>
  if (mode === 'local') return <Badge tone="violet">Local chain</Badge>
  return <Badge tone="teal">On-chain</Badge>
}

// ---------------------------------------------------------------- Money / address

export function Amount({ value, className, sign, muted }: { value: bigint; className?: string; sign?: boolean; muted?: boolean }) {
  const text = formatUsdc(value, { symbol: false, sign })
  return (
    <span className={cx('num whitespace-nowrap', className)}>
      {text}
      <span className={cx('ml-1 text-[0.8em]', muted === false ? '' : 'text-ink-400')}>USDC</span>
    </span>
  )
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="rounded p-0.5 text-ink-300 hover:bg-ink-100 hover:text-ink-600"
      aria-label={`${label}: ${value}`}
      onClick={async (e) => {
        e.stopPropagation()
        e.preventDefault()
        try {
          await navigator.clipboard.writeText(value)
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        } catch {
          /* clipboard blocked */
        }
      }}
    >
      {done ? <Check className="size-3.5 text-accent-600" /> : <Copy className="size-3.5" />}
    </button>
  )
}

export function AddressChip({ address, showLabel = true, className }: { address: string; showLabel?: boolean; className?: string }) {
  const { dataset } = useApp()
  const label = useLabeler()(address)
  const chainId = dataset?.chainId
  const url = chainId ? explorerAddressUrl(chainId, address) : null
  return (
    <span className={cx('inline-flex min-w-0 items-center gap-1', className)}>
      {showLabel && label && <span className="truncate font-medium text-ink-800">{label}</span>}
      <span className={cx('font-mono text-xs', showLabel && label ? 'text-ink-400' : 'text-ink-700')} title={address}>
        {shortAddress(address)}
      </span>
      <CopyButton value={address} label="Copy address" />
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="rounded p-0.5 text-ink-300 hover:bg-ink-100 hover:text-ink-600" aria-label="View address on explorer">
          <ExternalLink className="size-3.5" />
        </a>
      )}
    </span>
  )
}

export function TxLink({ hash, chainId }: { hash: string | null | undefined; chainId: number | null | undefined }) {
  if (!hash) return <span className="text-xs text-ink-300" title="Demo data has no transaction">—</span>
  const url = chainId ? explorerTxUrl(chainId, hash) : null
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-600">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-accent-700 hover:underline">
          {shortAddress(hash, 6)} <ExternalLink className="size-3" />
        </a>
      ) : (
        <span title={`${hash} (local chain — no public explorer)`}>{shortAddress(hash, 6)}</span>
      )}
      <CopyButton value={hash} label="Copy transaction hash" />
    </span>
  )
}

// ---------------------------------------------------------------- Tooltip / Modal

export function Tooltip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <RTooltip.Root delayDuration={150}>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content sideOffset={6} className="z-50 max-w-xs rounded-md bg-ink-900 px-2.5 py-1.5 text-xs leading-relaxed text-white shadow-lg">
          {content}
          <RTooltip.Arrow className="fill-ink-900" />
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  )
}

export function Modal({ open, onOpenChange, title, description, children, footer, wide, locked }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** Prevent closing (e.g. while a transaction is being signed). */
  locked?: boolean
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => (!locked || o) && onOpenChange(o)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink-950/40 backdrop-blur-[1px]" />
        <Dialog.Content
          className={cx('fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white shadow-2xl', wide ? 'max-w-2xl' : 'max-w-lg')}
          onEscapeKeyDown={(e) => locked && e.preventDefault()}
          onPointerDownOutside={(e) => locked && e.preventDefault()}
        >
          <div className="flex items-start justify-between gap-4 border-b border-ink-100 px-5 py-4">
            <div>
              <Dialog.Title className="text-base font-semibold text-ink-900">{title}</Dialog.Title>
              {description ? <Dialog.Description className="mt-1 text-sm text-ink-500">{description}</Dialog.Description> : <Dialog.Description className="sr-only">Dialog</Dialog.Description>}
            </div>
            <Dialog.Close asChild disabled={locked}>
              <button className="rounded-md p-1 text-ink-400 hover:bg-ink-100 disabled:opacity-30" aria-label="Close">
                <X className="size-4" />
              </button>
            </Dialog.Close>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-ink-100 px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// ---------------------------------------------------------------- Forms

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? <p className="mt-1 text-xs text-rose-600">{error}</p> : hint ? <p className="mt-1 text-xs text-ink-400">{hint}</p> : null}
    </div>
  )
}

export function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-ink-500">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-ink-900">{children}</dd>
    </div>
  )
}

// ---------------------------------------------------------------- Transaction progress

export function TxProgress({ state, chainId }: { state: TxFlowState; chainId: number | null | undefined }) {
  if (state.phase === 'idle') return null
  return (
    <div className="space-y-3">
      <ol className="space-y-2" aria-live="polite">
        {state.steps.map((s, i) => (
          <li key={i} className="flex items-center gap-3 rounded-lg border border-ink-100 px-3 py-2">
            <span className="flex size-6 items-center justify-center">
              {s.state === 'done' && <CheckCircle2 className="size-5 text-emerald-600" />}
              {s.state === 'skipped' && <CheckCircle2 className="size-5 text-ink-300" />}
              {s.state === 'failed' && <XCircle className="size-5 text-rose-600" />}
              {(s.state === 'signing' || s.state === 'confirming') && <Loader2 className="size-5 animate-spin text-accent-600" />}
              {(s.state === 'unconfirmed' || s.state === 'replaced') && <Clock className="size-5 text-amber-600" />}
              {s.state === 'pending' && <span className="size-2 rounded-full bg-ink-200" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink-800">{s.label}</div>
              <div className="text-xs text-ink-500">
                {{ pending: 'Waiting', skipped: 'Not needed (allowance already sufficient)', signing: 'Confirm in your wallet…', confirming: 'Submitted · waiting for confirmation…', unconfirmed: 'Sent · not confirmed yet (will not be resent)', replaced: 'Replaced by a different transaction · outcome not determined', done: 'Confirmed on-chain', failed: 'Failed' }[s.state]}
              </div>
            </div>
            {s.hash && <TxLink hash={s.hash} chainId={chainId} />}
          </li>
        ))}
      </ol>
      {state.phase === 'unconfirmed' && state.error && (
        <Notice tone="warn" title="Not confirmed yet">
          {state.error.message}
        </Notice>
      )}
      {state.phase === 'review' && state.replacement && (
        <Notice tone="warn" title="Replaced by a different transaction">
          <p>{REPLACED_MESSAGE}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Original: <TxLink hash={state.replacement.original} chainId={chainId} /></span>
            <span>Replacement (mined): <TxLink hash={state.replacement.replacement} chainId={chainId} /></span>
          </p>
        </Notice>
      )}
      {state.phase === 'reviewed' && state.replacement && (
        <Notice tone="info" title="Closed after review">
          <p>
            You stopped the block for “{state.replacement.label}”. FlowLedger has not determined whether the replacement made this payment, so
            this step is not marked done or failed, and this action will not send anything again.
          </p>
          <p className="mt-1">If the payment is still needed, close this dialog and start a new action from the page; it shows the current amounts, addresses and network again before anything is signed.</p>
          <p className="mt-1">Replacement: <TxLink hash={state.replacement.replacement} chainId={chainId} /></p>
        </Notice>
      )}
      {state.phase === 'resumable' && (
        <Notice tone="info" title="Earlier step confirmed">
          Nothing more has been sent. Review the remaining steps, then continue with the same wallet and network.
        </Notice>
      )}
      {state.notice && <Notice tone="warn">{state.notice}</Notice>}
      {state.phase === 'error' && state.error && (
        <Notice tone={state.error.kind === 'rejected' ? 'warn' : 'error'} title={state.error.kind === 'rejected' ? 'Request rejected' : 'Transaction failed'}>
          {state.error.message}
        </Notice>
      )}
      {state.phase === 'success' && <Notice tone="success" title="Confirmed">All steps confirmed on-chain. Balances and status are refreshing.</Notice>}
    </div>
  )
}

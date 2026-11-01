import * as Menu from '@radix-ui/react-dropdown-menu'
import { Activity, Bell, Briefcase, ChevronDown, LayoutDashboard, Menu as MenuIcon, PieChart, Settings, Split, CalendarClock, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { formatUsdc } from '../shared/amounts'
import { computeTasks, makeScope } from '../shared/metrics'
import { useApp } from '../lib/app'
import type { AppMode } from '../lib/deployments'
import { fmtRelative } from '../lib/format'
import { PendingTxPanel } from './PendingTx'
import { Badge, Button, cx, Notice } from './ui'
import { NetworkBanner, WalletButton } from './wallet'

const nav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/projects', label: 'Projects', icon: Briefcase },
  { to: '/splits', label: 'Split payments', icon: Split },
  { to: '/schedules', label: 'Scheduled', icon: CalendarClock },
  { to: '/treasury', label: 'Treasury', icon: PieChart },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/settings', label: 'Settings & help', icon: Settings },
]

const modeMeta: Record<AppMode, { label: string; tone: 'amber' | 'violet' | 'teal'; desc: string }> = {
  demo: { label: 'Demo', tone: 'amber', desc: 'Sample workspace, no wallet, nothing on-chain' },
  local: { label: 'Local', tone: 'violet', desc: 'Local anvil chain + MockUSDC, real contract calls' },
  live: { label: 'Live Arc', tone: 'teal', desc: 'Arc network, real USDC, your wallet signs' },
}

export function ModeSwitcher() {
  const { mode, setMode } = useApp()
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className="flex h-8 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 text-xs font-medium text-ink-700 hover:bg-ink-50" aria-label={`Mode: ${modeMeta[mode].label}. Change mode`}>
          <Badge tone={modeMeta[mode].tone}>{modeMeta[mode].label}</Badge>
          <ChevronDown className="size-3.5 text-ink-400" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 w-80 rounded-xl border border-ink-100 bg-white p-1.5 shadow-xl">
          {(Object.keys(modeMeta) as AppMode[]).map((m) => (
            <Menu.Item key={m} onSelect={() => setMode(m)} className={cx('flex cursor-pointer flex-col rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-ink-50', m === mode && 'bg-ink-50')}>
              <span className="flex items-center gap-2 text-sm font-medium text-ink-800">
                <Badge tone={modeMeta[m].tone}>{modeMeta[m].label}</Badge>
                {m === mode && <span className="text-xs text-ink-400">current</span>}
              </span>
              <span className="mt-0.5 text-xs text-ink-500">{modeMeta[m].desc}</span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

const READ_KEY = 'flowledger.notifications.read'

function NotificationBell() {
  const { dataset, scopeAddresses } = useApp()
  const tasks = useMemo(() => (dataset ? computeTasks(dataset, makeScope(scopeAddresses)) : []), [dataset, scopeAddresses])
  const [read, setRead] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(READ_KEY) ?? '[]')
    } catch {
      return []
    }
  })
  const unread = tasks.filter((t) => !read.includes(t.id))
  const markAll = () => {
    const ids = tasks.map((t) => t.id)
    setRead(ids)
    try {
      localStorage.setItem(READ_KEY, JSON.stringify(ids))
    } catch {
      /* ignore */
    }
  }
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className="relative flex size-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 hover:bg-ink-50" aria-label={`Notifications (${unread.length} unread)`}>
          <Bell className="size-4" />
          {unread.length > 0 && <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-600 px-1 text-[10px] font-semibold text-white">{unread.length}</span>}
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="z-50 w-[22rem] max-w-[calc(100vw-1rem)] rounded-xl border border-ink-100 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-ink-100 px-4 py-2.5">
            <span className="text-sm font-semibold">Needs attention</span>
            {unread.length > 0 && <button className="text-xs text-accent-700 hover:underline" onClick={markAll}>Mark all read</button>}
          </div>
          <div className="max-h-96 overflow-y-auto p-1.5">
            {tasks.length === 0 && <p className="px-3 py-6 text-center text-sm text-ink-400">Nothing needs your attention.</p>}
            {tasks.map((t) => (
              <Menu.Item key={t.id} asChild>
                <Link to={t.href} className="block rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-ink-50">
                  <div className="flex items-center gap-2 text-sm font-medium text-ink-800">
                    {!read.includes(t.id) && <span className="size-1.5 shrink-0 rounded-full bg-accent-500" />}
                    <span className="truncate">{t.title}</span>
                    {t.urgency === 'high' && <Badge tone="amber">Action</Badge>}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-ink-500">{t.detail}</div>
                  <div className="num mt-0.5 text-xs text-ink-400">{formatUsdc(t.amount)} · {dataset ? fmtRelative(t.at, dataset.now) : ''}</div>
                </Link>
              </Menu.Item>
            ))}
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function WorkspaceSwitcher() {
  const { workspaces, workspace, selectWorkspace } = useApp()
  if (!workspace) return <span className="text-sm text-ink-300">No workspace</span>
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button className="flex w-full items-center justify-between gap-2 rounded-lg bg-ink-800/70 px-3 py-2 text-left hover:bg-ink-700">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-white">{workspace.name}</span>
            <span className="block text-[11px] text-ink-300">{workspace.members.length} members</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-ink-300" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} className="z-50 w-56 rounded-xl border border-ink-100 bg-white p-1.5 shadow-xl">
          {workspaces.map((w) => (
            <Menu.Item key={w.id} onSelect={() => selectWorkspace(w.id)} className="cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-ink-50">
              {w.name}
            </Menu.Item>
          ))}
          <Menu.Separator className="my-1 h-px bg-ink-100" />
          <Menu.Item asChild>
            <Link to="/settings" className="block rounded-md px-3 py-2 text-xs text-ink-500 outline-none data-[highlighted]:bg-ink-50">Manage workspaces…</Link>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-ink-900 px-3 py-4">
      <Link to="/" className="mb-5 flex items-center gap-2 px-2" onClick={onNavigate}>
        <img src="/favicon.svg" alt="" className="size-7" />
        <span className="text-[15px] font-semibold tracking-tight text-white">FlowLedger</span>
      </Link>
      <div className="mb-4">
        <WorkspaceSwitcher />
      </div>
      <nav className="flex-1 space-y-0.5" aria-label="Main">
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} onClick={onNavigate} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors', isActive ? 'bg-ink-700 font-medium text-white' : 'text-ink-300 hover:bg-ink-800 hover:text-white')}>
            <Icon className="size-4" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-4 rounded-lg border border-ink-700 px-3 py-2.5 text-[11px] leading-relaxed text-ink-300">
        Unaudited draft. Contracts have no admin keys; use small amounts.
      </div>
    </div>
  )
}

function ModeBanners() {
  const { mode, deployment, deploymentPending, datasetError, apiOnline, historySource, health, setMode, refresh } = useApp()
  const indexer = deployment ? health?.indexers.find((i) => i.chainId === deployment.chainId) : undefined
  const banners: ReactNode[] = []
  if (mode === 'demo') {
    banners.push(
      <Notice key="demo" tone="warn" title="Demo data" action={<Button size="sm" onClick={() => setMode('local')}>Try Local mode</Button>}>
        You are viewing a sample workspace generated in your browser. Nothing here exists on a blockchain, and no transaction hashes are shown.
      </Notice>,
    )
  }
  if (mode !== 'demo' && !deployment) {
    banners.push(
      <Notice key="nodep" tone="error" title={mode === 'live' ? 'Live Arc is not configured' : 'Local contracts not deployed'}>
        {mode === 'live'
          ? deploymentPending
            ? 'deployments/arc-mainnet.json exists but is still marked “pending”: no mainnet contract addresses have been recorded. FlowLedger will not invent addresses. See Settings → Contracts.'
            : 'No Arc deployment record found. Deploy the contracts and fill deployments/arc-mainnet.json.'
          : 'Run `npm run local:chain` and `npm run local:deploy` (see README), then reload.'}
      </Notice>,
    )
  }
  if (mode !== 'demo' && deployment && datasetError) {
    banners.push(
      <Notice key="err" tone="error" title="Could not read chain data" action={<Button size="sm" onClick={() => refresh()}>Retry</Button>}>
        {datasetError}. FlowLedger does not fall back to demo data.
      </Notice>,
    )
  }
  if (mode !== 'demo' && deployment && !apiOnline) {
    banners.push(
      <Notice key="api" tone="info" title="Workspace service offline">
        On-chain state is read directly from RPC{historySource === 'direct-rpc' ? ', and history is read from logs in this browser' : ''}. Workspace members, labels, budgets and project names need the service (`npm run server`).
      </Notice>,
    )
  }
  if (indexer && (indexer.lastError || (indexer.lagBlocks !== null && indexer.lagBlocks > 20))) {
    banners.push(
      <Notice key="lag" tone="warn" title={indexer.lastError ? 'Indexer is failing' : `Indexer is ${indexer.lagBlocks} blocks behind`}>
        History is being read directly from RPC in this browser until the indexer is healthy again (slower, but complete). Project and payment states always come from the contracts.{indexer.lastError ? ` Last error: ${indexer.lastError}` : ''}
      </Notice>,
    )
  }
  if (mode !== 'demo') banners.push(<PendingTxPanel key="pending" />)
  return <div className="mb-4 space-y-2 empty:hidden">{banners}</div>
}

export function Shell() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const loc = useLocation()
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 lg:block">
        <Sidebar />
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </div>
          <button className="absolute top-3 right-3 rounded-md bg-white p-1.5" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X className="size-4" />
          </button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-ink-100 bg-white/90 px-4 backdrop-blur lg:px-8">
          <button className="rounded-md p-1.5 text-ink-600 hover:bg-ink-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <MenuIcon className="size-5" />
          </button>
          <div className="flex-1" />
          <ModeSwitcher />
          <NotificationBell />
          <WalletButton />
        </header>
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 lg:px-8" key={loc.pathname}>
          <ModeBanners />
          <NetworkBanner />
          <Outlet />
        </main>
      </div>
    </div>
  )
}

import { isAddress, getAddress } from 'viem'
import { useId } from 'react'
import { useApp } from '../lib/app'
import { tryParseUsdc } from '../shared/amounts'

export function validateAddress(v: string, { notSelf, label = 'Address' }: { notSelf?: string; label?: string } = {}): string | null {
  const s = v.trim()
  if (!s) return `${label} is required`
  if (!isAddress(s, { strict: false })) return 'Not a valid EVM address (0x + 40 hex characters)'
  const body = s.slice(2)
  const mixedCase = body !== body.toLowerCase() && body !== body.toUpperCase()
  if (mixedCase && !isAddress(s, { strict: true })) return 'Checksum mismatch — re-copy the address'
  if (/^0x0{40}$/i.test(s)) return 'The zero address cannot receive funds'
  if (notSelf && s.toLowerCase() === notSelf.toLowerCase()) return 'Cannot be your own connected address'
  return null
}

export function normalizeAddress(v: string) {
  return getAddress(v.trim())
}

/** Address input with workspace address-book suggestions and inline label resolution. */
export function AddressInput({ value, onChange, error, placeholder = '0x…', id, ariaLabel }: { value: string; onChange: (v: string) => void; error?: string | null; placeholder?: string; id?: string; ariaLabel?: string }) {
  const { workspace } = useApp()
  const listId = useId()
  const match = workspace?.addressBook.find((a) => a.address.toLowerCase() === value.trim().toLowerCase())
  return (
    <div>
      <input id={id} aria-label={ariaLabel} className="input font-mono text-xs" list={listId} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} spellCheck={false} autoComplete="off" />
      <datalist id={listId}>
        {workspace?.addressBook.map((a) => (
          <option key={a.address} value={a.address}>{a.label}</option>
        ))}
      </datalist>
      {match && !error && <p className="mt-1 text-xs text-accent-700">Address book: {match.label}</p>}
    </div>
  )
}

export function AmountInput({ value, onChange, id, error, ariaLabel }: { value: string; onChange: (v: string) => void; id?: string; error?: string | null; ariaLabel?: string }) {
  return (
    <div className="relative">
      <input id={id} aria-label={ariaLabel} className="input num pr-14" inputMode="decimal" placeholder="0.00" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))} aria-invalid={!!error} autoComplete="off" />
      <span className="pointer-events-none absolute top-2 right-3 text-xs font-medium text-ink-400">USDC</span>
    </div>
  )
}

export { tryParseUsdc }

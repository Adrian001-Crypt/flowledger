import { useQuery } from '@tanstack/react-query'
import { hashJson } from '../shared/hash'
import { api } from './api'

export type BlobStatus = 'ok' | 'missing' | 'hash-mismatch' | 'invalid'

/**
 * Fetch a content-addressed blob, verify its hash locally, then validate its structure with `parse`.
 * `content` is non-null only when both checks pass; anything else must not be rendered as content.
 */
export function useBlob<T>(hash: string | null | undefined, parse: (v: unknown) => T | null, enabled = true) {
  return useQuery({
    queryKey: ['blob', hash, parse],
    enabled: !!hash && enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<{ content: T | null; status: BlobStatus }> => {
      const { blobs } = await api.getBlobs([hash!.toLowerCase()])
      const raw = (blobs as Record<string, unknown>)[hash!.toLowerCase()]
      if (raw === undefined) return { content: null, status: 'missing' }
      if (hashJson(raw).toLowerCase() !== hash!.toLowerCase()) return { content: null, status: 'hash-mismatch' }
      const content = parse(raw)
      return content ? { content, status: 'ok' } : { content: null, status: 'invalid' }
    },
  })
}

export function randomNonce() {
  const b = new Uint8Array(12)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

import { useQuery } from '@tanstack/react-query'
import { hashJson } from '../shared/hash'
import { api } from './api'

/** Fetch a content-addressed blob and verify its hash locally. */
export function useBlob<T>(hash: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ['blob', hash],
    enabled: !!hash && enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { blobs } = await api.getBlobs([hash!.toLowerCase()])
      const content = (blobs as Record<string, unknown>)[hash!.toLowerCase()]
      if (content === undefined) return { content: null as T | null, verified: false }
      return { content: content as T, verified: hashJson(content).toLowerCase() === hash!.toLowerCase() }
    },
  })
}

export function randomNonce() {
  const b = new Uint8Array(12)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

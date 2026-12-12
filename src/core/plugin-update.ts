export const updatePath = '/v1/settings/plugin-update'
export const releasesPage = 'https://github.com/theBeautifulIce/dsh-orchestra/releases'

export type ReleaseRef = { version: string; sha256: string; bytes: number }
export type UpdateAction =
  | { action: 'check' }
  | { action: 'automatic'; enabled: boolean }
  | { action: 'schedule'; version: string; sha256: string }
  | { action: 'cancel'; ticket: string }

export type UpdateStatus = {
  current: string
  supported: boolean
  automatic: boolean
  checkedAt?: number
  nextCheckAt?: number
  latest?: ReleaseRef
  ticket?: string
  phase: 'idle' | 'checking' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'installed' | 'failed' | 'uncertain'
  message?: string
}

export const stableVersion = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
export function newerRelease(candidate: string, current: string): boolean {
  if (!stableVersion.test(candidate) || !stableVersion.test(current)) return false
  const parts = current.split('.')
  for (const [i, value] of candidate.split('.').entries()) {
    if (value !== parts[i]) return Number(value) > Number(parts[i])
  }
  return false
}

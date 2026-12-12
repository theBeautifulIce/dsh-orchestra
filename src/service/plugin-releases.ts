import { createHash } from 'node:crypto'
import { z } from 'zod'
import { releasesPage, stableVersion, type ReleaseRef } from '../core/plugin-update.ts'

const api = 'https://api.github.com/repos/theBeautifulIce/dsh-orchestra/releases/latest'
const maxBytes = 65 * 1024 * 1024
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
export const releaseRef = z.object({
  version: z.string().regex(stableVersion), sha256, bytes: z.number().int().positive().max(maxBytes),
}).strict()
export const updateAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('check') }).strict(),
  z.object({ action: z.literal('automatic'), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('schedule'), version: z.string().regex(stableVersion), sha256 }).strict(),
  z.object({ action: z.literal('cancel'), ticket: z.string().uuid() }).strict(),
])

const packageName = (version: string) => 'dsh-orchestra-' + version + '.tgz'
const packageUrl = (version: string) => releasesPage + '/download/v' + version + '/' + packageName(version)

export function parseRelease(json: unknown): ReleaseRef {
  const release = z.object({
    draft: z.literal(false), prerelease: z.literal(false), tag_name: z.string().startsWith('v'),
    assets: z.array(z.object({ name: z.string(), digest: z.string().nullable().optional(),
      size: z.number(), browser_download_url: z.string(), state: z.string() })),
  }).parse(json)
  const version = release.tag_name.slice(1)
  const matches = release.assets.filter(asset => asset.name === packageName(version))
  const asset = matches[0]
  if (matches.length !== 1 || asset?.state !== 'uploaded' || asset.browser_download_url !== packageUrl(version)
    || !asset.digest?.startsWith('sha256:')) throw Error('release asset unavailable')
  return releaseRef.parse({ version, sha256: asset.digest.slice(7), bytes: asset.size })
}

// A fixed origin and a single GitHub asset redirect. Never forward DSH cookies, API keys or headers.
async function bytes(url: string, limit: number, signal: AbortSignal, asset: boolean, request: typeof fetch) {
  const init = { credentials: 'omit', redirect: 'manual', signal,
    headers: { 'User-Agent': 'dsh-orchestra', Accept: asset ? 'application/octet-stream' : 'application/vnd.github+json' },
  } as const
  let response = await request(url, init)
  if (asset && [301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const target = new URL(response.headers.get('location') ?? '')
    if (target.origin !== 'https://release-assets.githubusercontent.com' || target.username || target.password) {
      throw Error('unexpected asset redirect')
    }
    response = await request(target.href, init)
  }
  if (response.status !== 200 || response.redirected || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error('release unavailable')
  }
  const reader = response.body.getReader()
  let total = 0
  const chunks: Uint8Array[] = []
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    total += part.value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw Error('release too large')
    }
    chunks.push(part.value)
  }
  return Buffer.concat(chunks, total)
}

export async function latestRelease(signal: AbortSignal, request = fetch) {
  const data = await bytes(api, 1024 * 1024, AbortSignal.any([signal, AbortSignal.timeout(15000)]), false, request)
  return parseRelease(JSON.parse(data.toString('utf8')))
}

export async function downloadRelease(ref: ReleaseRef, signal: AbortSignal, request = fetch) {
  releaseRef.parse(ref)
  const data = await bytes(packageUrl(ref.version), ref.bytes, AbortSignal.any([signal, AbortSignal.timeout(90000)]), true, request)
  if (data.length !== ref.bytes || createHash('sha256').update(data).digest('hex') !== ref.sha256) {
    throw Error('archive integrity mismatch')
  }
  return data
}

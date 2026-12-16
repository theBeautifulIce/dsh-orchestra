// 进程所有权：账本同一时刻只该有一个写者进程（proper-lockfile，锁文件与库同目录）
import { setTimeout as delay } from 'node:timers/promises'
import lockfile from 'proper-lockfile'

export async function acquireDbLock(dbFile: string): Promise<() => Promise<void>> {
  const release = await lockfile.lock(dbFile + '.lock', { realpath: false, stale: 10000 })
  return async () => { await release() }
}

// A crashed DSH can leave its locks until the existing 10 s stale check.
// Share a bounded wait across opening this profile, including its old ledgers.
// Never delete a lock or shorten the library's own ownership check.
export function profileStartupLock(signal: AbortSignal) {
  const waits = [150, 350, 1_000, 2_000, 4_000, 4_500]
  return async (file: string) => {
    for (;;) {
      signal.throwIfAborted()
      try { return await acquireDbLock(file) } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'ELOCKED') throw error
        const wait = waits.shift()
        if (wait === undefined) throw error
        await delay(wait, undefined, { signal })
      }
    }
  }
}

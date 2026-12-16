// 进程所有权：账本同一时刻只该有一个写者进程（proper-lockfile，锁文件与库同目录）
import { setTimeout as delay } from 'node:timers/promises'
import lockfile from 'proper-lockfile'

// A crashed DSH can leave its locks until the existing 10 s stale check.
// Share a bounded wait across cutover, old ledgers and the profile writer.
// Only proper-lockfile can decide whether ownership has expired.
export function profileLockBudget(signal: AbortSignal) {
  return { signal, remaining: [150, 350, 1_000, 2_000, 4_000, 4_500] }
}

export async function acquireDbLock(dbFile: string, startup?: ReturnType<typeof profileLockBudget>): Promise<() => Promise<void>> {
  for (;;) {
    startup?.signal.throwIfAborted()
    try {
      const release = await lockfile.lock(dbFile + '.lock', { realpath: false, stale: 10000 })
      if (startup?.signal.aborted) {
        await release()
        startup.signal.throwIfAborted()
      }
      return async () => { await release() }
    } catch (error) {
      if (!startup || (error as NodeJS.ErrnoException)?.code !== 'ELOCKED') throw error
      const wait = startup.remaining.shift()
      if (wait === undefined) throw error
      await delay(wait, undefined, { signal: startup.signal })
    }
  }
}

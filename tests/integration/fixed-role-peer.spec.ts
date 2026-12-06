import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { defaultRole, effectiveRole } from '../../src/core/fixed-role.ts'
import { connectRolePeer, type PeerAddress } from '../../src/executor/fixed-role-peer.ts'
import type { RoleJob } from '../../src/executor/fixed-role-runtime.ts'
import { mountRolePeers } from '../../src/service/fixed-role-peers.ts'

const project = 'c'.repeat(64)
const job: RoleJob = {
  node_run_id: randomUUID(), attempt: 1, action_generation: 7,
  role: { ...effectiveRole(defaultRole, project), endpoint: 'independent', project, name: 'Peer reviewer',
    role_id: randomUUID(), version: 2, digest: 'a'.repeat(64), task_id: randomUUID(), run_id: randomUUID() },
}
const spawnParams = { nodeRunId: job.node_run_id, attempt: job.attempt, actionGeneration: job.action_generation,
  inheritHistory: false, input: {}, outputSchema: {}, toolPolicy: {} }
type Actor = { sessionId: string; agentId: string; pid: number; tmp: string }

it('keeps the host role catalog mounted when an optional worker certificate is missing',async()=>{
  const profile=mkdtempSync(join(tmpdir(),'orchestra-unavailable-peer-'))
  const signal=new AbortController()
  const warnings=vi.spyOn(process,'emitWarning').mockImplementation(()=>{})
  try{
    const directory=join(profile,'orchestra')
    mkdirSync(directory)
    writeFileSync(join(directory,'role-peers.json'),JSON.stringify({
      projects:{},worker:{host:'127.0.0.1',port:12345,
        clientFingerprint:Array(32).fill('ab').join(':'),tls:{key:'missing.key',cert:'missing.crt',ca:'missing-ca.crt'}},
    }))
    const options=mountRolePeers(new Context(),profile,()=>undefined,async()=>({profiles:[]}),signal.signal)
    expect(options([project])[project]).toMatchObject({paired:false,tools:[]})
    await expect.poll(()=>warnings.mock.calls).toContainEqual([expect.stringContaining('独立端监听失败')])
  }finally{
    signal.abort()
    warnings.mockRestore()
    rmSync(profile,{recursive:true,force:true})
  }
})

// The child uses the shipped TLS transport. Its small executor is deliberately
// deterministic and writes receipts only after its own live authorization.
const workerProgram = `
import { randomUUID, X509Certificate } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { startRolePeer } = await import(process.argv[1])
const dir = process.argv[2]
const read = name => readFileSync(join(dir, name))
const record = (...fields) => appendFileSync(join(dir, 'receipts'), JSON.stringify(fields) + '\\n')
const gates = new Map()
const server = await startRolePeer({
  tls: { key: read('server.key'), cert: read('server.crt'), ca: read('ca.crt') },
  host: '127.0.0.1', port: 0, clientFingerprint: new X509Certificate(read('client.crt')).fingerprint256,
  async open(job, authorize, signal) {
    if (job.role.project !== 'c'.repeat(64) || job.role.endpoint !== 'independent') throw new Error('project is not present here')
    const id = randomUUID()
    record('open', id, job.node_run_id, job.attempt, job.action_generation, job.role.role_id)
    signal.addEventListener('abort', () => record('disconnect', id), { once: true })
    return {
      async request(method, params) {
        if (method === 'executor.spawn') return {sessionId: id, agentId: id, pid: process.pid, tmp: tmpdir()}
        if (method === 'executor.cancel' || method === 'executor.dispose') { record(method, id); return 'interrupted' }
        if (method !== 'executor.send') throw new Error('unexpected fixture method')
        if (params.instruction === 'wait') {
          record('started', id)
          await new Promise(resolve => gates.set(id, resolve))
        }
        await authorize()
        signal.throwIfAborted()
        record('executed', id, params.instruction)
        return {received: params.instruction}
      },
      async *listen(params, stop) {
        if (params.fromSeq !== 0 || stop.aborted) return
        await authorize()
        yield { seq: 1, type: 'step', at: '2026-12-01T00:00:00.000Z', toolStartAt: null,
          attempt: job.attempt, executorAgentId: id, payload: { node: job.node_run_id } }
      },
    }
  },
})
process.on('message', async message => {
  if (message.resume) { gates.get(message.resume)?.(); gates.delete(message.resume) }
  if (message.close) { for (const release of gates.values()) release(); await server.close(); process.disconnect() }
})
process.send({port: server.port})
`

function generateCertificates(dir: string) {
  const ssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe', timeout: 5000 })
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes']
  ssl('req', '-x509', ...key, '-keyout', 'ca.key', '-out', 'ca.crt', '-subj', '/CN=Peer test CA', '-days', '1',
    '-addext', 'basicConstraints=critical,CA:TRUE')
  for (const [index, name] of ['server', 'client', 'other'].entries()) {
    const cn = name === 'server' ? 'localhost' : name
    ssl('req', '-new', ...key, '-keyout', name + '.key', '-out', name + '.csr', '-subj', '/CN=' + cn)
    const extensions = ['basicConstraints=CA:FALSE', 'keyUsage=digitalSignature',
      'extendedKeyUsage=' + (name === 'server' ? 'serverAuth' : 'clientAuth')]
    if (name === 'server') extensions.push('subjectAltName=DNS:localhost,IP:127.0.0.1')
    writeFileSync(join(dir, name + '.ext'), extensions.join('\n') + '\n')
    ssl('x509', '-req', '-in', name + '.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-set_serial', String(index + 1),
      '-days', '1', '-sha256', '-extfile', name + '.ext', '-out', name + '.crt')
  }
}

describe.sequential('fixed-role peer across two Node processes', () => {
  let dir: string
  let child: ChildProcess
  let stopped: Promise<void>
  let address: PeerAddress

  function receipts(): string[][] {
    const path = join(dir, 'receipts')
    return existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line)) : []
  }
  function credentials(name: string) {
    return { key: readFileSync(join(dir, name + '.key')), cert: readFileSync(join(dir, name + '.crt')), ca: readFileSync(join(dir, 'ca.crt')) }
  }
  function send(actor: Actor, instruction: string) {
    return { executorAgentId: actor.agentId, attempt: job.attempt, attemptId: randomUUID(), instruction }
  }
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orchestra-peer-'))
    generateCertificates(dir)
    const workerDir = join(dir, 'child')
    mkdirSync(workerDir)
    const moduleUrl = new URL('../../src/executor/fixed-role-peer.ts', import.meta.url).href
    child = spawn(process.execPath, ['--input-type=module', '-e', workerProgram, moduleUrl, dir], {
      cwd: workerDir, env: { ...process.env, TMPDIR: workerDir, TEMP: workerDir, TMP: workerDir },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    const errors: string[] = []
    child.stderr!.on('data', chunk => errors.push(String(chunk)))
    stopped = new Promise(resolve => child.once('exit', () => resolve()))
    const port = await new Promise<number>((resolve, reject) => {
      child.once('error', reject)
      child.once('message', message => resolve((message as { port: number }).port))
      child.once('exit', () => reject(new Error('peer stopped during startup: ' + errors.join(''))))
    })
    address = { host: '127.0.0.1', servername: 'localhost', port, tls: credentials('client'),
      serverFingerprint: new X509Certificate(credentials('server').cert).fingerprint256 }
  }, 15_000)
  afterAll(async () => {
    if (child?.connected) child.send({ close: true })
    if (child) {
      const watchdog = setTimeout(() => child.kill(), 2500)
      try { await stopped } finally { clearTimeout(watchdog) }
    }
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('binds the approved job, delivers RPC and a scoped event, then disposes the worker', async () => {
    const check = vi.fn(() => {})
    const peer = await connectRolePeer(address, job, check)
    try {
      await expect(peer.request('executor.spawn', { ...spawnParams, actionGeneration: job.action_generation + 1 })).rejects.toThrow()
      const actor = await peer.request<Actor>('executor.spawn', spawnParams)
      expect(actor.pid).toBe(child.pid)
      expect(actor.tmp).toBe(join(dir, 'child'))
      expect(receipts()).toContainEqual(['open', actor.agentId, job.node_run_id, job.attempt, job.action_generation, job.role.role_id])
      await expect(peer.request('executor.send', send(actor, 'collect'))).resolves.toEqual({ received: 'collect' })
      expect(receipts()).toContainEqual(['executed', actor.agentId, 'collect'])
      await expect(peer.request('executor.send', { ...send(actor, 'wrong-attempt'), attempt: job.attempt + 1 })).rejects.toThrow()
      const stream = peer.listen({ executorAgentId: actor.agentId, attempt: job.attempt, fromSeq: 0 }, AbortSignal.timeout(2500))[Symbol.asyncIterator]()
      expect((await stream.next()).value).toMatchObject({ seq: 1, executorAgentId: actor.agentId, attempt: job.attempt, payload: { node: job.node_run_id } })
      await stream.return?.()
      expect(check.mock.calls.length).toBeGreaterThan(3)
      await peer.request('executor.dispose', { executorAgentId: actor.agentId, attempt: job.attempt })
      expect(receipts()).toContainEqual(['executor.dispose', actor.agentId])
    } finally { peer.close() }
  })

  it('rejects either wrong certificate pin and a locally unowned project before opening an executor', async () => {
    const before = receipts().filter(([kind]) => kind === 'open')
    const other = credentials('other')
    await expect(connectRolePeer({ ...address, tls: other }, job, () => {})).rejects.toThrow()
    await expect(connectRolePeer({ ...address, serverFingerprint: new X509Certificate(other.cert).fingerprint256 }, job, () => {})).rejects.toThrow()
    await expect(connectRolePeer(address, { ...job, role: { ...job.role, project: 'd'.repeat(64) } }, () => {})).rejects.toThrow()
    expect(receipts().filter(([kind]) => kind === 'open')).toEqual(before)
  })

  it('rechecks authority in the worker after admission and cancels its original actor on disconnect', async () => {
    let current = true
    const peer = await connectRolePeer(address, job, () => { if (!current) throw new Error('source revoked') })
    const actor = await peer.request<Actor>('executor.spawn', spawnParams)
    try {
      const rejected = expect(peer.request('executor.send', send(actor, 'wait'))).rejects.toThrow()
      await vi.waitFor(() => expect(receipts()).toContainEqual(['started', actor.agentId]))
      current = false
      child.send({ resume: actor.agentId })
      await rejected
      await expect(peer.request('executor.send', send(actor, 'after revocation'))).rejects.toThrow()
      expect(receipts().filter(([kind, id]) => kind === 'executed' && id === actor.agentId)).toEqual([])
    } finally { peer.close() }
    await vi.waitFor(() => {
      expect(receipts()).toContainEqual(['disconnect', actor.agentId])
      expect(receipts()).toContainEqual(['executor.cancel', actor.agentId])
      expect(receipts()).toContainEqual(['executor.dispose', actor.agentId])
    })
  })
})

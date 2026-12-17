// Isolated topology exercise only. No external model, external operations, real user decisions or publications.
// node scripts/dsh-long-chain-probe.mjs <installed dsh/lib/bin.js> after building Orchestra.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { uuidv7 } from '../src/core/ids.ts'
import { probeOperator } from './dsh-probe-identity.mjs'

const self = fileURLToPath(import.meta.url)
const PROVIDER = 'orchestra-chain-fixture'
const PARENT = 'fixture-parent'
const MODEL = 'fixture-step'
const FLOW = 'isolated-chain'
const TOOL = 'ro.chain_sample'
const key = n => 'step' + String(n).padStart(2, '0')
const approvals = [17, 35]
const graph = [
  [1,"确认交付范围",[]],
  [2,"冻结素材目录",[1]],
  [3,"安装依赖",[2]],
  [4,"安装步骤",[2]],
  [5,"旧版差异",[2]],
  [6,"迁移限制",[2]],
  [7,"功能清单",[2]],
  [8,"变更摘要",[2]],
  [9,"平台范围",[2]],
  [10,"已知限制",[2]],
  [11,"安装说明",[3,4]],
  [12,"迁移说明",[5,6]],
  [13,"功能说明",[7,8]],
  [14,"限制说明",[9,10]],
  [15,"整合技术稿",[11,12,13,14]],
  [16,"核对版本与口径",[12,15]],
  [17,"技术稿确认",[16]],
  [18,"中文稿",[15,17]],
  [19,"英文稿",[15,17]],
  [20,"双语复核",[18,19]],
  [21,"截图索引",[2]],
  [22,"隐私检查",[21]],
  [23,"配图说明",[22]],
  [24,"示例目录",[2]],
  [25,"使用范围核对",[24]],
  [26,"示例摘要",[25]],
  [27,"双语排版",[20,23]],
  [28,"演示脚本",[20,23,26]],
  [29,"回退说明",[11,14]],
  [30,"脚本复核",[28]],
  [31,"全包一致性检查",[27,29,30]],
  [32,"打包索引",[31]],
  [33,"离线阅读检查",[32]],
  [34,"生成交付摘要",[33]],
  [35,"用户验收演练",[34]],
  [36,"归档清单演练",[35]],
]

function workflow() {
  const nodes = [{ node_id: 'start', title: '发起', type: 'trigger', position: { x: 0, y: 0 } }]
  const edges = [{ from: 'start', to: key(1) }]
  const depths = [0]
  for (const [id, title, inputs] of graph) {
    const approval = approvals.includes(id)
    depths[id] = 1 + Math.max(0, ...inputs.map(n => depths[n]))
    nodes.push({ node_id: key(id), type: approval ? 'approval' : 'agent', title,
      position: { x: depths[id] * 240, y: id * 90 },
      config: approval ? { prompt: '仅确认隔离演练继续', on_timeout: 'fail' }
        : { tools: { allow: [TOOL] }, side_effect_policy: 'pure', pass_conditions: [{ path: 'evidence.exitCode', op: 'eq', value: 0 }] } })
    for (const n of inputs) edges.push({ from: key(n), to: key(id) })
  }
  assert.deepEqual([graph.length, edges.length - 1, Math.max(...depths)], [36, 52, 17])
  return { name: '隔离协作演练', nodes, edges }
}

export const name = 'orchestra-long-chain-probe'
export const inject = ['agents', 'tools', 'llm', 'appExit']
export function apply(context) {
  void run(context).then(proof => {
    console.log('ORCHESTRA_CHAIN_PROBE ' + JSON.stringify(proof))
    context.get('appExit')(0)
  }, error => {
    console.error(error?.stack ?? error)
    context.get('appExit')(1)
  })
}

async function run(context) {
  const entry = process.env.ORCHESTRA_DSH_TEST_ENTRY
  const { serveDshOrchestra, ToolRegistry, ReadOnlyToolRunner } = await import(entry ? pathToFileURL(entry).href : '../lib/index.js')
  const cwd = process.cwd()
  const parent = await context.agents.create({ sessionId: randomUUID(), meta: { cwd }, agentOptions: { provider: PROVIDER, model: PARENT } })
  const operator = probeOperator(parent.agent)
  const registry = new ToolRegistry()
  await writeFile(join(cwd, 'sample.txt'), 'Orchestra isolated chain sample')
  registry.register({ name: TOOL, capability: 'read_only', command: { bin: process.execPath,
    args: ['-e', "process.stdout.write(require('node:fs').readFileSync('sample.txt'))"] } })
  const runner = new ReadOnlyToolRunner(registry, {
    readonlyAvailable: () => true,
    async run({ bin, args, cwd, timeoutMs }) {
      const result = await promisify(execFile)(bin, args, { cwd, timeout: timeoutMs, windowsHide: true })
      assert.equal(result.stdout, 'Orchestra isolated chain sample')
      return { ...result, exitCode: 0 }
    },
  }, cwd)
  const secret = randomUUID()
  const uses = []
  let service
  const boot = () => serveDshOrchestra({
    dbFile: join(cwd, 'orchestra.sqlite'), secret, phase: 'S6', tools: { registry, runner },
    resolveHttpHuman: operator.resolveHttpHuman,
    dsh: { context, parentForNode: () => parent.agent,
      models: [{ ref: 'approved/fixture', capacity: 'routine', provider: PROVIDER, model: MODEL }],
      recommend: () => ({ complexity: 'routine', reason: '隔离协作演练' }), onModelUse: u => uses.push(u) },
    asOfSeq: () => Number(service?.orchestra.db.raw.prepare('SELECT MAX(seq) AS seq FROM events').get().seq ?? 0),
    listTasks: () => [], listEvents: () => [], appendLedgerEvent: () => {},
  })
  const call = async (path, body, bound = true) => {
    const headers = { 'x-orchestra-secret': secret, 'content-type': 'application/json', ...(bound ? operator.headers : {}) }
    const response = await fetch(new URL(path, service.endpoint),
      body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) })
    const receipt = await response.json()
    if (!bound) {
      assert.equal(response.status, 403)
      assert.equal(receipt.error?.code, 'FORBIDDEN')
      return
    }
    assert.equal(receipt.ok, true, path + ' ' + JSON.stringify(receipt.error))
    return receipt.data
  }
  try {
    service = await boot()
    const definition = workflow()
    const { revision } = await call('/v1/workflows', { operation_id: uuidv7(), workflow_id: FLOW, name: definition.name, definition })
    const test = await call('/v1/workflows/test', { workflow_id: FLOW, revision })
    assert.equal(test.passed, true, JSON.stringify(test))
    await call('/v1/workflows/publish', { operation_id: uuidv7(), workflow_id: FLOW, base_version: 0, revision, publish_note: '仅在隔离测试库注册' })
    const { run_id: runId } = await call('/v1/runs/start', { workflowId: FLOW, workflowVersion: '1', taskTitle: definition.name, operationId: uuidv7(), autonomy: 'supervised' })
    const query = sql => service.orchestra.db.raw.prepare(sql).all(runId)
    const state = () => query('SELECT node_id, node_run_id, attempt, status FROM node_runs WHERE run_id=? ORDER BY seq')
    const card = () => query("SELECT decision_id, revision, content_hash FROM decisions WHERE run_id=? AND status='pending'")
    const nodes = Object.fromEntries(graph.map(([id]) => [key(id), { tools: approvals.includes(id) ? [] : [{ command: TOOL, args: [], cwd, timeoutMs: 15000 }] }]))
    const dispatch = () => call('/v1/runs/dispatch', { runId, nodes })
    const gates = []
    let rounds = 0
    while (state().some(n => n.status !== 'done')) {
      assert.ok(++rounds <= 40, 'did not converge')
      const results = await dispatch()
      const rows = state()
      const status = id => rows.find(n => n.node_id === key(id)).status
      assert.equal(rows.length, graph.length)
      assert.ok(rows.every(n => n.attempt === 1 && ['queued', 'blocked_pre', 'done'].includes(n.status)), JSON.stringify(results))
      for (const [id, , up] of graph) {
        if (status(id) !== 'queued') assert.ok(up.every(n => status(n) === 'done'), 'premature step ' + id)
      }
      const [decision, extra] = card()
      assert.equal(extra, undefined)
      if (!decision) {
        assert.ok(results.length, 'no progress')
        continue
      }
      const id = approvals[gates.length]
      assert.equal(status(id), 'blocked_pre')
      assert.equal(status(id + 1), 'queued')
      if (id === 17) {
        assert.equal(status(19), 'queued')
        assert.equal(status(29), 'done')
        await service.close()
        service = undefined
        service = await boot()
        assert.deepEqual(state(), rows)
        assert.deepEqual(card(), [decision])
      }
      const resolveBody = { operation_id: uuidv7(), decisionId: decision.decision_id,
        revision: decision.revision, contentHash: decision.content_hash, resolution: 'approved' }
      await call('/v1/decisions/resolve', resolveBody, false)
      assert.deepEqual(card(), [decision])
      const receipt = await call('/v1/decisions/resolve', resolveBody)
      assert.equal(receipt.replayed, false)
      assert.deepEqual(await call('/v1/decisions/resolve', resolveBody), { ...receipt, replayed: true })
      assert.equal(card().length, 0)
      gates.push(id)
    }
    assert.deepEqual(gates, approvals)
    assert.deepEqual(await dispatch(), [])
    const status = query('SELECT status FROM runs WHERE run_id=?')[0].status
    assert.equal(status, 'succeeded')
    const sessions = new Set(uses.map(u => u.sessionId))
    assert.ok(!sessions.has(undefined))
    assert.deepEqual([uses.length, sessions.size], [34, 34])
    const observed = query("SELECT n.node_id FROM node_run_events e JOIN node_runs n USING(node_run_id) WHERE n.run_id=? AND e.type='executor.model_used'")
    assert.deepEqual(observed.map(n => n.node_id).sort(), graph.filter(([id]) => !approvals.includes(id)).map(([id]) => key(id)))
    const reads = query("SELECT DISTINCT n.node_id FROM tool_executions t JOIN node_runs n USING(node_run_id) WHERE n.run_id=? AND t.tool='ro.chain_sample' AND t.exit_code=0")
    assert.deepEqual(reads.map(r => r.node_id).sort(), observed.map(n => n.node_id).sort())
    const usage = await inspect(call, runId, state())
    return { status, runId, steps: graph.length, edges: definition.edges.length - 1, rounds, gates,
      verifiedReadSteps: reads.length, serviceReopen: true, syntheticOperator: operator.evidence.synthetic, dshSessions: sessions.size,
      modelUseObservations: observed.length, usage }
  } finally {
    try { await service?.close() } finally { await parent.dispose() }
  }
}

async function inspect(call, runId, rows) {
  const url = '/v1/run-usage?run_id=' + encodeURIComponent(runId)
  const first = await call(url)
  assert.equal(first.order, 'sequence')
  assert.equal(first.count, 36)
  // The local provider reports 30 + ordinal tokens on each of 68 replies.
  assert.deepEqual(first.total, { attempts: 34, calls: 68, calls_partial: false, tokens: 4386,
    token_partial: false, elapsed: first.total.elapsed, elapsed_partial: false })
  const sample = await call(url + '&detail=' + encodeURIComponent(first.items[0].id))
  const calls = sample.detail.attempt.calls
  assert.deepEqual(calls.map(r => r.tokens.total_tokens), [31, 32])
  assert.ok(calls[1].input_composition.parts.some(part => part.category === 'tool_results' && part.utf8_bytes > 0))
  assert.ok(!JSON.stringify(sample).includes('Orchestra isolated chain sample'))
  for (const order of ['sequence','tokens','elapsed','elapsed_asc']) {
    const items = []
    for (let page = 1; page <= 8; page++) {
      const result = await call(url + '&page=' + page + '&order=' + order)
      assert.equal(result.page, page)
      assert.deepEqual(result.total, first.total)
      assert.equal(result.items.length, page === 8 ? 1 : 5)
      items.push(...result.items)
    }
    assert.equal(new Set(items.map(r => r.id)).size, 36)
    if (order === 'sequence') {
      assert.deepEqual(items.map(r => r.id), rows.map(n => n.node_run_id))
      const agents = items.filter(r => !approvals.map(key).includes(r.node_id))
      assert.equal(agents.length, 34)
      assert.ok(agents.every(r => r.tokens > 0 && r.elapsed > 0 && r.calls === 2))
      assert.ok(agents.reduce((sum, row) => sum + row.elapsed, 0) > first.total.elapsed)
    }
    const metric = order.split('_')[0]
    const measured = items.map(n => n[metric]).filter(v => v != null)
    const sign = order === 'sequence' || order.endsWith('_asc') ? 1 : -1
    assert.deepEqual(measured, [...measured].sort((a,b) => sign * (a-b)))
  }
  for (const [id, affected] of [[12, [15,16,17,18,19,20,27,28,30,31,32,33,34,35,36]], [23, [27,28,30,31,32,33,34,35,36]]]) {
    const found = []
    const selected = rows.find(n => n.node_id === key(id)).node_run_id
    for (let page = 1; page <= Math.ceil(affected.length / 6); page++) {
      const trace = await call('/v1/run-trace?run_id=' + encodeURIComponent(runId) + '&node_run_id=' + encodeURIComponent(selected) + '&section=impact&page=' + page)
      assert.equal(trace.counts.impact, affected.length)
      assert.equal(trace.page, page)
      found.push(...trace.links.map(r => rows.find(n => n.node_run_id === r.id).node_id))
    }
    assert.deepEqual(found.sort(), affected.map(key))
  }
  assert.ok(first.total.elapsed > 0)
  return first.total
}

// The authored graph exercises dispatch. It must never be offered as
// evidence that a natural-language request can narrow two approval scopes.
async function assertUnprovenScopesRefused() {
  const { requirementIssues } = await import('../src/service/task-requirement-checks.ts')
  const { requirementsContractSchema } = await import('../src/core/task-requirements.ts')
  const requests = [
    { id: 'technical', quote: '技术稿须经我确认，再分别准备中文和英文版', action: '准备中文和英文版', gate: 17, ids: [18, 19] },
    { id: 'archive', quote: '等我验收后再整理归档清单', action: '整理归档清单', gate: 35, ids: [36] },
  ]
  const source = 'chain-operator'
  const contract = requirementsContractSchema.parse({ version: 1, start_policy: 'immediate',
    sources: [{ message_id: source, text: requests.map(r => r.quote).join('。') }],
    constraints: requests.map(({ id, quote, action }) => ({ id, quote, action, source_message_id: source,
      kind: 'approval_before', scope: 'steps', reviewer: { kind: 'operator' } })) })
  const nodes = graph.map(([id, , up]) => ({ id: key(id), type: approvals.includes(id) ? 'approval' : 'agent',
    dependsOn: up.map(key), declaredTools: [] }))
  const issues = requirementIssues(contract, {
    steps: nodes.filter(n => n.type === 'agent').map(n => ({ node_id: n.id, tools: [] })), deliverables: [],
    constraint_bindings: requests.map(r => ({ constraint_id: r.id, approval_node_id: key(r.gate), protected_node_ids: r.ids.map(key) })),
  }, nodes)
  for (const { id } of requests) {
    assert.ok(issues.some(issue => issue.includes(id) && issue.includes('覆盖全部执行步骤')), JSON.stringify(issues))
  }
}

async function main(bin) {
  if (!bin) throw new Error('Pass the installed DSH CLI entry path.')
  await assertUnprovenScopesRefused()
  const root = await mkdtemp(join(tmpdir(), 'orchestra-dsh-chain-'))
  let current = 0, peak = 0, requests = 0
  const failures = []
  const provider = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) { res.writeHead(404).end(); return }
    try {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const request = JSON.parse(raw)
      assert.equal(request.model, MODEL)
      const replies = request.messages.filter(m => m.role === 'tool')
      assert.ok(replies.length <= 1)
      const final = replies.length === 1
      if (!final) assert.ok(request.tools?.some(t => t.function.name === 'orchestra_read_tool'))
      const index = ++requests
      peak = Math.max(peak, ++current)
      await delay(80 + index % 3 * 20)
      --current
      const delta = final ? { role: 'assistant', content: '{"status":"done","output":{"ok":true}}' }
        : { role: 'assistant', tool_calls: [{ index: 0, id: 'chain_' + index, type: 'function',
          function: { name: 'orchestra_read_tool', arguments: JSON.stringify({ tool: TOOL, args: [] }) } }] }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const usage = { prompt_tokens: 20 + index, completion_tokens: 10, total_tokens: 30 + index }
      for (const chunk of [{ delta, finish_reason: null }, { delta: {}, finish_reason: final ? 'stop' : 'tool_calls' }]) {
        res.write('data: ' + JSON.stringify({ id: 'probe-' + index, object: 'chat.completion.chunk', created: 1,
          model: request.model, choices: [{ index: 0, ...chunk }], ...(chunk.finish_reason && { usage }) }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    } catch (error) {
      failures.push(String(error))
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: String(error) } }))
    }
  })
  await new Promise(done => provider.listen(0, '127.0.0.1', done))
  try {
    const patch = join(root, 'probe.patch.yml')
    await writeFile(patch, JSON.stringify([
      { id: 'headless-runner', disabled: true },
      { id: 'llm-pi-ai', config: { providers: { [PROVIDER]: {
        api: 'openai-completions', apiKeyEnv: 'ORCHESTRA_DSH_PROBE_KEY', baseURL: 'http://127.0.0.1:' + provider.address().port + '/v1',
        models: [PARENT, MODEL].map(id => ({ id, contextWindow: 32768, maxTokens: 8192, input: ['text'] })),
      } } } },
      { insert: [{ id: name, name: self.replaceAll('\\', '/') }] },
    ]))
    const result = await promisify(execFile)(process.execPath, [resolve(bin), '--profile', 'headless', '--patch', patch, 'Orchestra chain probe'], {
      cwd: root, timeout: 150_000, windowsHide: true, env: { ...process.env, DSH_HOME: join(root, 'dsh'), ORCHESTRA_DSH_PROBE_KEY: 'loopback-fixture' },
    }).catch(error => {
      throw new Error(String(error.stderr) + '\n' + String(error.stdout) + '\n' + failures.join('\n'), { cause: error })
    })
    const line = result.stdout.split(/\r?\n/).find(item => item.startsWith('ORCHESTRA_CHAIN_PROBE '))
    assert.ok(line, result.stdout + '\n' + result.stderr)
    assert.deepEqual(failures, [])
    assert.equal(requests, 68)
    assert.ok(peak >= 2 && peak <= 3, 'unexpected peak concurrency ' + peak)
    console.log(line)
    console.log('Source requirements: both unproven partial gate bindings refused')
    console.log('Loopback requests: ' + requests + ' peak: ' + peak)
  } finally {
    await new Promise(done => provider.close(done))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === self) await main(process.argv[2])

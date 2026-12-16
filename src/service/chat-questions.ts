import { z } from 'zod'
import { sha256Hex } from '../core/canonical.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ProgressKey } from './chat-planning-progress.ts'
import type { HandoffResult } from './command-handoff.ts'

const prompts = {
  dates: '这份统计要从哪天算到哪天？',
  year: '要统计哪一年？',
  place: '成果要保存在哪个文件夹？',
  source: '要用哪份材料？',
  target: '这份内容是给谁的？',
  format: '想要什么格式的成果？',
  goal: '你想收到什么成果？',
  scope: '这次需要处理哪部分内容？',
  review: '哪一步要先让你确认？',
  context: '前面提到的哪条要求需要保留？',
}
type Topic = keyof typeof prompts

// Model text can suggest which fact is missing. It cannot supply the
// question, an action button, a destination, an approval or an expiry.
export function questionTopic(issue: Extract<HandoffResult,{kind:'clarify'}>): Topic | undefined {
  if (issue.reason === 'handoff_brief_empty') return 'goal'
  if (issue.reason === 'handoff_approval_name_required') return 'review'
  if (issue.reason === 'handoff_context_unresolved') return 'context'
  // A conflict over creation or read-back is not a missing directory.
  if (issue.fields.includes('workspace_file_requirements')) return undefined
  if (issue.fields.includes('constraints')) return 'review'
  for (const item of issue.conditions ?? []) {
    if (/授权|凭据|许可|密码|密钥|令牌|登录|权限|工具|安装|审批|批准|是否执行|credential|password|permission|tool\b/iu.test(item)) continue
    if (/年份|哪一年/u.test(item)) return 'year'
    if (/日期|时段|时间|月份|统计期|何时|哪天|date range/iu.test(item)) return 'dates'
    if (/保存|文件夹|目录|路径/u.test(item)) return 'place'
    if (/材料|来源|原件|附件|数据源/u.test(item)) return 'source'
    if (/收件|联系人|发给|受众|读者/u.test(item)) return 'target'
    if (/格式|文件类型/u.test(item)) return 'format'
    if (/范围|口径|筛选|对象/u.test(item)) return 'scope'
    if (/目标|交付物|要做什么/u.test(item)) return 'goal'
  }
}

export function issuePrompt(issue:Extract<HandoffResult,{kind:'clarify'}>) {
  const topic=questionTopic(issue)
  return topic?prompts[topic]:undefined
}

const issued = z.object({
  topic:z.string().refine((t):t is Topic=>Object.hasOwn(prompts,t)),
  id:z.string().regex(/^[a-f0-9]{64}$/u), issued:z.number().int(), expires:z.number().int(),
  snapshot:z.string().regex(/^[a-f0-9]{64}$/u),
})
const key = (request:string) => 'orc:question:'+request
const ttl = 24*60*60_000
function version(k:ProgressKey, snapshot:string, topic:string, now:number) {
  return sha256Hex(JSON.stringify([k.request,k.actor,k.scope,k.hash,snapshot,topic,now,now+ttl]))
}

export function issueQuestion(tx:Tx,k:ProgressKey,snapshot:string,topic:Topic,now:number) {
  const id=version(k,snapshot,topic,now)
  appendEvent(tx,{type:'chat.question_opened',idempotencyKey:key(k.request),
    payload:{id,topic,snapshot,issued:now,expires:now+ttl}})
  return prompts[topic]
}

export type IntakeQuestion = { id:string; text:string; expires:number }
export function activeQuestion(tx:Pick<Tx,'all'>,request:string,actor:string,scope?:string,now=Date.now()) {
  const [row]=tx.all<{data:string;scope:string;hash:string}>(
    `SELECT e.payload_redacted data,c.scope,c.input_hash hash FROM chat_planning_progress c
       JOIN events e ON e.idempotency_key=? AND e.type='chat.question_opened'
       WHERE c.request_key=? AND c.actor=? AND (? IS NULL OR c.scope=?)
       AND c.stage='blocked' AND c.run_id IS NULL AND c.plan_id IS NULL
       AND NOT EXISTS(SELECT 1 FROM chat_task_receipts WHERE request_key=c.request_key)
       AND NOT EXISTS(SELECT 1 FROM events WHERE idempotency_key=?)`,
    [key(request),request,actor,scope??null,scope??null,'orc:answered:'+request])
  if(!row)return
  let data: unknown
  try {data=JSON.parse(row.data)} catch {return}
  const decoded=issued.safeParse(data)
  if(!decoded.success)return
  const {topic,id,issued:at,expires,snapshot}=decoded.data
  const k={request,actor,scope:row.scope,hash:row.hash}
  if(now<at||now>=expires||expires!==at+ttl||id!==version(k,snapshot,topic,at))return
  return {snapshot,hash:row.hash,question:{id,text:prompts[topic as Topic],expires}}
}

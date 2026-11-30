import { CURRENT_SOURCE_BOUND_PLANNING } from './source-bound-planning.ts'

/** Only the v2 single lexical expression assignment opts into this check.
 * General prose, reviews, multi-step and nonintegral arithmetic retain ordinary
 * registration evidence. No model verdict, dynamic evaluation or float rounding. */
function expression(text: string) {
  const m = /^(\d{1,12})[ \t]*([+−×*÷/\-])[ \t]*(\d{1,12})$/u.exec(text.trim())
  if (!m) return null
  const a=BigInt(m[1]!), b=BigInt(m[3]!), op=m[2]!
  if ((op==='/'||op==='÷') && (b===0n||a%b!==0n)) return null
  const value=op==='+'?a+b:op==='-'||op==='−'?a-b:op==='×'||op==='*'?a*b:a/b
  const normalized=String(a)+(op==='−'?'-':op==='×'?'*':op==='÷'?'/':op)+String(b)
  return {normalized, value}
}
export function exactTextExpression(proposal: unknown, nodeId: string): string | undefined {
  if (!proposal || typeof proposal!=='object' || !('planning_protocol' in proposal) || proposal.planning_protocol!==CURRENT_SOURCE_BOUND_PLANNING
    || !('steps' in proposal)||!Array.isArray(proposal.steps)||!('deliverables' in proposal)||!Array.isArray(proposal.deliverables)) return
  const steps=proposal.steps.filter(s=>s?.node_id===nodeId)
  const items=proposal.deliverables.filter(d=>d?.node_id===nodeId)
  if (steps.length!==1||items.length!==1||items[0]?.acceptance?.kind!=='chat/text_result') return
  const step=steps[0]
  if (!Array.isArray(step.tools)||step.tools.length!==0||!Array.isArray(step.source_fragment_ids)||step.source_fragment_ids.length!==1||typeof step.source_fragment_ids[0]!=='string'
    || !/\.p[1-9]\d*$/u.test(step.source_fragment_ids[0])||typeof step.description!=='string'||!expression(step.description)) return
  return step.description
}
export function checkExactTextResult(assigned: string, text: string): boolean {
  const expected=expression(assigned)
  const fields=text.trim().split(/[=＝]/u)
  if (!expected||fields.length!==2||!/^[-−]?\d{1,25}$/u.test(fields[1]!.trim())) return false
  const actual=expression(fields[0]!)
  return actual!==null && actual.normalized===expected.normalized && BigInt(fields[1]!.trim().replace('−','-'))===expected.value
}

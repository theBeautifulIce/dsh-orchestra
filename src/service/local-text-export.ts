import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { plainTextPdf } from '../core/plain-text-pdf.ts'
import type { LocalReadProof } from '../executor/export-read-proof.ts'
import type { PlanInput, TaskPlanProposal } from './task-plan-schema.ts'

// This producer can only typeset one plain text original. Do not claim
// conversion of layouts, locked converters, scanned pages or revised text.
export function localTextExport(brief:PlanInput,proposal:TaskPlanProposal) {
  const contract=brief.requirements_contract,h=contract?.handoff
  const step=proposal.steps[0],result=proposal.deliverables[0]
  if (!proposal.engine_contract || !proposal.workflow_id.startsWith('tl_') || !h || !contract
    || h.omitted || h.non_text || h.references.length || h.adopted_message_id || h.proposed_brief!==brief.goal
    || contract.sources.length!==1 || contract.sources[0]?.text!==brief.goal || contract.start_policy!=='immediate'
    || contract.workflow_references?.length || contract.constraints.some(c=>!['no_network','no_external_send','preserve_input'].includes(c.kind))
    || brief.materials?.length || brief.workflow_id || brief.requirements.length || proposal.risks.length
    || proposal.steps.length!==1 || step?.node_id!=='work' || step.fixed_role_id || step.role_binding || step.tools.length
    || proposal.deliverables.length!==1 || result?.node_id!==step.node_id || result.acceptance.kind!=='artifact'
    || result.acceptance.development || !/\.pdf$/iu.test(result.acceptance.file_name))return
  const match=/^(?:请)?(?:在本机)?(?:将|把)\s*(?:第\s*(\d{1,6})\s*份(?:本机|本地)?(?:纯文本)?报告|[「“"]?([\p{L}\p{N}_-]{1,180}\.txt)[」”"]?)\s*(?:在本机)?(?:导出|转换|转|另存)(?:为|成)?\s*[“「"]?PDF[」”"]?(?:格式)?(?:[，,]\s*(?:不外传|不外发|不联网|仅在本机处理))*[。.]?$/iu.exec(brief.goal)
  if (!match || /(?:仅限|只能|限定|必须|指定|专用|调用|工具|转码器|转换器|用我|只用)/u.test(brief.goal))return
  return {name:result.acceptance.file_name, source:match[2]??'报告'+match[1]+'.txt'}
}

export function verifiedPdfBytes(target:ReturnType<typeof localTextExport>,name:string,text:string,proof?:LocalReadProof){
  if (!target||target.name!==name||!proof||proof.name!==target.source||!proof.callId
    ||sha256Hex(text.replace(/\r\n/gu,'\n'))!==proof.sha256)
    throw new OrchError('VERDICT_POLICY_UNMET','需要完整读取指定的本机文本原件，且 PDF 正文须逐行一致')
  return plainTextPdf(text)
}

/** Host-issued obligations for the opt-in isolated development workflow. No model may mint one. */
export const DEV_PREFIX = 'orchestra_dev_'
export const DEVELOPMENT_TOOL = 'orchestra_development'
export const developmentReceiptName = (role: 'edit' | 'verify') => `orchestra-dev-${role}.json`
export const reservedDevelopmentArtifact = (name: string) => /^orchestra-dev(?:[-.]|$)/iu.test(name)
export const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
export const isGitId = (value: unknown): value is string => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value)
export const isDevelopmentId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/u.test(value)
export function safeDevelopmentPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 240 && value === value.normalize('NFC')
    && value.split('/').every(part => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(part)
      && !part.endsWith('.') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part))
}
export type DevelopmentCheck = {id:string;bin:string;bin_sha256?:string;args:string[];cwd:string;timeout_ms:number;command_sha256:string}
export type DevelopmentRule = {
  role: 'edit' | 'verify'
  execution_environment?: 'trusted-local-test'
  max_repair_rounds?: number
  repair_files?: string[]
  profile_sha256: string
  base: string
  edit_nodes: string[]
  checks: DevelopmentCheck[]
  files: string[]
}
export function developmentCheck(value: unknown): value is DevelopmentCheck {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const c=value as Record<string,unknown>
  return ['args,bin,command_sha256,cwd,id,timeout_ms','args,bin,bin_sha256,command_sha256,cwd,id,timeout_ms'].includes(Object.keys(c).sort().join(','))
    && (c.bin_sha256===undefined||isDigest(c.bin_sha256))
    && isDevelopmentId(c.id) && isDigest(c.command_sha256) && typeof c.bin==='string' && c.bin.length>0 && c.bin.length<=1024
    && Array.isArray(c.args) && c.args.length<=128 && c.args.every(v=>typeof v==='string'&&v.length<=8192&&!v.includes('\0'))
    && (c.cwd==='.'||safeDevelopmentPath(c.cwd)) && typeof c.timeout_ms==='number' && Number.isSafeInteger(c.timeout_ms) && c.timeout_ms>=100 && c.timeout_ms<=1_800_000
}
export function developmentRule(value: unknown): DevelopmentRule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  const unique = (x: unknown, pred: (v: unknown) => boolean, max: number) => Array.isArray(x) && x.length <= max && x.every(pred) && new Set(x).size === x.length
  if (!['base,checks,edit_nodes,files,profile_sha256,role','base,checks,edit_nodes,execution_environment,files,max_repair_rounds,profile_sha256,repair_files,role'].includes(Object.keys(r).sort().join(','))
    || (r.execution_environment!==undefined&&r.execution_environment!=='trusted-local-test')
    || !['edit','verify'].includes(String(r.role)) || !isDigest(r.profile_sha256) || !isGitId(r.base)
    || !unique(r.edit_nodes,isDevelopmentId,16) || !(r.edit_nodes as string[]).length
    || !Array.isArray(r.checks) || r.checks.length>32 || !r.checks.every(developmentCheck) || new Set(r.checks.map(c=>c.id)).size!==r.checks.length
    || (r.execution_environment==='trusted-local-test' && (r.checks.some(c=>!isDigest(c.bin_sha256))
      || typeof r.max_repair_rounds!=='number' || !Number.isSafeInteger(r.max_repair_rounds) || r.max_repair_rounds<0 || r.max_repair_rounds>2
      || !unique(r.repair_files,safeDevelopmentPath,128) || (r.max_repair_rounds===0)!==((r.repair_files as string[]).length===0)
      || r.role==='edit'&&r.max_repair_rounds!==0))
    || (r.execution_environment===undefined&&(r.max_repair_rounds!==undefined||r.repair_files!==undefined))
    || !unique(r.files,safeDevelopmentPath,128)
    || (r.role === 'edit' ? !(r.files as string[]).length || r.checks.length !== 0
      : !r.checks.length || (r.files as string[]).length !== 0)) return null
  return r as DevelopmentRule
}
export function describeDevelopmentRule(rule: DevelopmentRule): string {
  return `基线 ${rule.base}；${rule.role==='edit'?'隔离修改范围：'+rule.files.join('、'):(rule.execution_environment==='trusted-local-test'?'固定候选本机验证（同一 OS 用户执行，不是安全沙箱，限受信测试项目）：':'固定候选验证（历史策略）：')+rule.checks.map(c=>JSON.stringify([c.bin,...c.args])+` @ ${c.cwd}`+(c.bin_sha256?` [程序 SHA-256 ${c.bin_sha256}]`:'')).join('；')}${rule.role==='verify'&&rule.execution_environment==='trusted-local-test'?`；失败修复上限 ${rule.max_repair_rounds} 轮；修复范围 ${rule.repair_files?.join('、')||'无'}`:''}；策略摘要 ${rule.profile_sha256}`
}

export const developmentParameters={type:'object' as const,properties:{action:{type:'string' as const,enum:['info','list','read','write','seal','verify','read_evidence']},path:{type:'string' as const},prefix:{type:'string' as const},after:{type:['string','null'] as const},expected_sha256:{type:['string','null'] as const},text:{type:['string','null'] as const},artifact_id:{type:'string' as const},sha256:{type:'string' as const},offset:{type:'integer' as const,minimum:0},check_id:{type:'string' as const},stream:{type:'string' as const,enum:['stdout','stderr']}},required:['action'],additionalProperties:false}

/** One outcome vocabulary for the execution loop, receipt validation and display.
 * Missing flags, transport/launcher failures and source drift are never a test verdict. */
export type DevelopmentCheckOutcome = 'passed' | 'failed' | 'unknown'
export function classifyDevelopmentCheck(check: unknown): DevelopmentCheckOutcome {
  if (!check || typeof check !== 'object') return 'unknown'
  const c = check as Record<string, unknown>
  if (c.signal !== null || c.timed_out !== false || c.truncated !== false || c.unchanged !== true
    || typeof c.exit_code !== 'number' || !Number.isSafeInteger(c.exit_code) || c.exit_code < 0) return 'unknown'
  if (c.exit_code === 0) return 'passed'
  return [124,125,126,127].includes(c.exit_code) ? 'unknown' : 'failed'
}
/** Only a proven fail-fast sequence may grant a repair or deterministic failure. */
export function repairableCheckFailure(checks: readonly unknown[]): boolean {
  return checks.length > 0 && classifyDevelopmentCheck(checks.at(-1)) === 'failed'
    && checks.slice(0,-1).every(c => classifyDevelopmentCheck(c) === 'passed')
}

/** These names describe existing runtime controls, never new permission grants.
 * An unclassified high risk remains a pre-start blocker. Only the host-bound
 * verifier of the explicitly selected fixed development plan can use them. */
export const DEVELOPMENT_RUNTIME_GUARDS = ['development_check_result','development_repair_gate','development_stop_on_failure','development_preserve_inputs'] as const
export type DevelopmentRuntimeGuard = (typeof DEVELOPMENT_RUNTIME_GUARDS)[number]
export const DEVELOPMENT_RUNTIME_GUARD_LABELS: Record<DevelopmentRuntimeGuard,string> = {
  development_check_result: '实际检查结果与证据核验',
  development_repair_gate: '真实失败后限次修复',
  development_stop_on_failure: '零修复预算，失败即收口',
  development_preserve_inputs: '宿主修改范围与固定检查入口保护（非 OS 隔离）',
}
type RiskReference = {node_id?:string;runtime_guard?:DevelopmentRuntimeGuard;partial_result?:unknown}
type RiskPlan = {workflow_id:string;workflow_version:string;steps:readonly {node_id:string;depends_on:readonly string[];tools:readonly string[]}[];
  deliverables:readonly {node_id:string;acceptance:{kind:string;file_name?:string;development?:unknown}}[]}
type RiskWorkflow = {workflowId:string;version:string;nodes:readonly {id:string;type:string;sideEffectPolicy?:string;declaredTools:readonly string[];dependsOn:readonly string[]}[]}
/** Check the actual bound obligations, not the model's wording or severity.
 * The planner cannot mint development rules; the host checks the live profile
 * again at launch and dispatch. This classifies risk timing, not test success. */
export function developmentRuntimeRiskAllowed(risk:RiskReference,brief:{workflow_id?:string;workflow_version?:string;requirements_contract?:unknown},plan:RiskPlan,workflow:RiskWorkflow|undefined):boolean {
  if(!risk.runtime_guard||!DEVELOPMENT_RUNTIME_GUARDS.includes(risk.runtime_guard)||!risk.node_id||risk.partial_result!==undefined
    ||!brief.requirements_contract||!workflow||!plan.workflow_id.startsWith(DEV_PREFIX)
    ||brief.workflow_id!==plan.workflow_id||workflow.workflowId!==plan.workflow_id||workflow.version!==plan.workflow_version
    ||brief.workflow_version!==undefined&&brief.workflow_version!==plan.workflow_version
    ||workflow.nodes.some(n=>n.type!=='agent'||n.sideEffectPolicy!=='pure'||n.declaredTools.length>0)
    ||plan.steps.some(s=>s.tools.length>0))return false
  const binding=(id:string,role:'edit'|'verify')=>{
    const rows=plan.deliverables.filter(d=>d.node_id===id&&d.acceptance.kind==='artifact'&&d.acceptance.development!==undefined)
    if(rows.length!==1||rows[0]!.acceptance.file_name!==developmentReceiptName(role))return null
    const rule=developmentRule(rows[0]!.acceptance.development)
    return rule?.role===role&&rule.execution_environment==='trusted-local-test'?rule:null
  }
  const nodeId=risk.node_id
  const verifier=binding(nodeId,'verify'),step=plan.steps.find(s=>s.node_id===nodeId),node=workflow.nodes.find(n=>n.id===nodeId)
  if(!verifier||!step||!node||verifier.edit_nodes.includes(nodeId)||plan.steps.some(s=>s.depends_on.includes(nodeId))
    ||workflow.nodes.some(n=>n.dependsOn.includes(nodeId))||verifier.edit_nodes.some(id=>{
      const edit=binding(id,'edit')
      return !edit||!step.depends_on.includes(id)||!node.dependsOn.includes(id)||!workflow.nodes.some(n=>n.id===id)
        ||!plan.steps.some(s=>s.node_id===id)||edit.base!==verifier.base||edit.profile_sha256!==verifier.profile_sha256
        ||edit.edit_nodes.length!==verifier.edit_nodes.length||edit.edit_nodes.some(n=>!verifier.edit_nodes.includes(n))
    }))return false
  if(risk.runtime_guard==='development_repair_gate')return (verifier.max_repair_rounds??0)>0&&Boolean(verifier.repair_files?.length)
  if(risk.runtime_guard==='development_stop_on_failure')return verifier.max_repair_rounds===0&&verifier.repair_files?.length===0
  return verifier.checks.length>0
}

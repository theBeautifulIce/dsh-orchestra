import { sha256Hex, canonicalJson } from './canonical.ts'
import { OrchError } from './errors.ts'
import type { RequirementsContract } from './task-requirements.ts'

export type FormSource = { message_id: string; text: string }
type FormInput = { goal: string; requirements: readonly string[]; revises?: { plan_id: string; content_hash: string } }
export type PreviousForm = { goal: string; requirements: readonly { id: string; text: string }[];
  requirements_contract?: RequirementsContract; workflow_id?: string; workflow_version?: string }
export type FormPreparation = { protocol: 'orc-form-preparation-v1'; mode: 'new' | 'revise' | 'migrate_legacy'; current: FormSource;
  previous?: { goal: string; requirements: PreviousForm['requirements']; start_policy?: RequirementsContract['start_policy'];
    constraints?: RequirementsContract['constraints']; workflow_id?: string; workflow_version?: string; legacy_source?: FormSource } }

function explicitFormSource(text: string): FormSource {
  return { message_id: 'task-form-' + sha256Hex(text), text }
}

export function frozenLegacyFormSource(reference: NonNullable<FormInput['revises']>, form: PreviousForm): FormSource {
  const text = [form.goal, ...form.requirements.map(item => item.text)].join('\n')
  return { message_id: 'legacy-form-' + sha256Hex(canonicalJson([reference, text])), text }
}

export function storedExplicitFormSources(form: PreviousForm) {
  const current = explicitFormSource([form.goal, ...form.requirements.map(item => item.text)].join('\n'))
  const sources = form.requirements_contract?.sources ?? []
  const pinned = sources.some(source => source.message_id === current.message_id && source.text === current.text)
  // A typed form revision retains only its own earlier, content-bound forms.
  // Chat messages never become previous forms by appearing in this array.
  return { current, pinned, forms: pinned ? sources.filter(source => source.message_id === explicitFormSource(source.text).message_id) : [] }
}

/** The server has already verified the old plan's identity, actor, hash and active state.
 * The caller never supplies its previous context. No text or model reply selects the mode. */
export function createExplicitFormPreparation(input: FormInput, previous?: PreviousForm): FormPreparation {
  if (Boolean(input.revises) !== Boolean(previous))
    throw new OrchError('CONFIRMATION_MISMATCH','修订缺少已核验的原计划，原计划未变更',{fields:['revises']})
  const current = explicitFormSource([input.goal, ...input.requirements].join('\n'))
  if (!previous) return { protocol:'orc-form-preparation-v1', mode:'new', current }
  const prior = previous.requirements_contract
  const legacy_source = prior ? undefined : frozenLegacyFormSource(input.revises!, previous)
  return { protocol:'orc-form-preparation-v1', mode:prior?'revise':'migrate_legacy', current, previous:{
    goal:previous.goal, requirements:previous.requirements,
    ...(prior?{start_policy:prior.start_policy,constraints:prior.constraints}:{}),
    ...(previous.workflow_id!==undefined?{workflow_id:previous.workflow_id}:{}),
    ...(previous.workflow_version!==undefined?{workflow_version:previous.workflow_version}:{}),
    ...(legacy_source?{legacy_source}:{}) } }
}

/** New and typed revision: only current text can add restrictions. Legacy
 * untyped revision: the exact previously stored human form must also be cited.
 * It is never automatically run: the host creates a content-bound draft. */
export function formPreparationSources(input: FormPreparation): FormSource[] {
  return input.previous?.legacy_source ? [input.previous.legacy_source,input.current] : [input.current]
}

export function assertLegacyFormSources(input: FormPreparation, contract: Pick<RequirementsContract,'sources'|'start_policy'>): void {
  if (input.mode!=='migrate_legacy') return
  if (contract.start_policy!=='plan_only' || formPreparationSources(input).some(source =>
    !contract.sources.some(s => s.message_id===source.message_id && s.text===source.text)))
    throw new OrchError('CONFIRMATION_REQUIRED','历史草稿缺少原始需求或新的待确认契约，请重新核对原计划',{reason:'handoff_contract_invalid',fields:['sources','start_policy']})
}

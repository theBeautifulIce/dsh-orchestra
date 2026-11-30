// Historical adapter fixture only; production uses explicit task preparation.
import { interpretSemanticAdmission, semanticCorrectionHint, SEMANTIC_INSTRUCTIONS, type SemanticInput } from './semantic-admission.ts'
import { createDshJsonCompletion, type JsonModelRoute } from '../../../src/executor/dsh-json.ts'

/** Only reference fields are shortened on the wire. Human quotes and the stored contract keep their original values. */
function mapSources(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map(item => mapSources(item, ids))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, child]) =>
    [key, (key === 'message_id' || key === 'source_message_id') && typeof child === 'string'
      ? ids.get(child) ?? child : mapSources(child, ids)]))
}

export function createDshSemanticInterpreter(llm: Parameters<typeof createDshJsonCompletion>[0], complete = createDshJsonCompletion(llm, 'admission')) {
  if (!complete) return
  return async (route: JsonModelRoute | undefined, input: SemanticInput, signal: AbortSignal, current: () => void) => {
    const sources = [...new Set([...(input.draft?.sources ?? []).map(source => source.message_id), input.current.message_id])]
    const aliases = new Map(sources.map((id, index) => [id, 'm' + (index + 1)]))
    const wire = mapSources(input, aliases) as SemanticInput
    const raw = await complete(route, SEMANTIC_INSTRUCTIONS, wire, signal, current,
      value => semanticCorrectionHint(value, wire))
    return mapSources(raw, new Map([...aliases].map(([id, alias]) => [alias, id])))
  }
}

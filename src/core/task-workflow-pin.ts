/** A model-extracted citation is evidence, not an executable selection. */
export type TaskWorkflowPin = { name: string; version?: string; quote: string; source_message_id: string }

/** Citation integrity is not intent recognition. Numeric tokens only validate
 * the supplied version citation; no text fragment can grant selection authority. */
export function validWorkflowReference(sources:ReadonlyMap<string,string>,ref:TaskWorkflowPin):boolean {
  return Boolean(sources.get(ref.source_message_id)?.includes(ref.quote) && ref.quote.includes(ref.name)
    && (!ref.version || ref.quote.match(/[0-9]+/gu)?.includes(ref.version)))
}

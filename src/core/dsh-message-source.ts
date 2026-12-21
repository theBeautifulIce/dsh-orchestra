// DSH v4 uses the producer as the source kind. Its v3 upgrader assigns this
// same kind to messages previously written as { kind: 'plugin', plugin: 'dsh-orchestra' }.
export const ORCHESTRA_MESSAGE_SOURCE = 'plugin:dsh-orchestra'
export const INTAKE_PROGRESS = 'intake_progress'
export function isIntakeProgress(source: unknown, messageId?: string) {
  const s = source as { kind?: unknown; form?: unknown; commandId?: unknown } | undefined
  return s?.kind === ORCHESTRA_MESSAGE_SOURCE && s.form === INTAKE_PROGRESS
    && typeof s.commandId === 'string' && s.commandId.length > 0 && (!messageId || messageId === s.commandId)
}

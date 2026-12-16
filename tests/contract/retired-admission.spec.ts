import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const { retirementViolation } = createRequire(import.meta.url)('../../scripts/check-explicit-task-intake.mjs') as {
  retirementViolation: (source: string) => boolean
}
const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

describe('production task intake retirement', () => {
  it.each([
    'classifyChatTask(text)', 'shouldDeferTask(text)', 'type Decision = ChatTaskIntent',
    "import { ask } from './legacy-chat-classifier.ts'",
    "import('../host/semantic-interpreter.js')",
    "export * from './chat-routing-api'",
    "import('../../tests/fixtures/legacy-admission/native-chat-routing-settings.ts')",
  ])('rejects a retired call or import %s', statement => {
    expect(retirementViolation(statement)).toBe(true)
  })

  it('catches the original classifier but allows the surviving native settings and notes helpers', () => {
    expect(retirementViolation(source('../fixtures/legacy-chat-classifier.ts'))).toBe(true)
    for (const file of ['chat-task-intent', 'native-chat-routing-settings']) {
      expect(retirementViolation(source('../../src/service/' + file + '.ts'))).toBe(false)
    }
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { columns, compareDispatch } from '../../scripts/compare-dispatch.ts'

function exportRows() {
  const lines = [columns]
  for (const version of ['old', 'new']) {
    for (const group of 'ABCDE') {
      for (let n = 1; n <= 20; n++) {
        const id = group + String(n).padStart(2, '0')
        const received = version === 'old' ? 10 * n : 7 * n
        lines.push([version, id, 'succeeded', 0, 3, 1, 0, 0, 1, 1, 0, received, 201, 202].join(','))
      }
    }
  }
  return lines
}

const compare = (lines: string[]) => compareDispatch(lines.join('\r\n') + '\r\n', 'old', 'new')

describe('frozen dispatch measurements', () => {
  it('uses nearest ranks, separating a handoff from a single work call', () => {
    const { before, after, paired } = compare(exportRows())
    expect(before.received).toEqual({ count: 100, median: 100, p95: 190, max: 200 })
    expect(after.textTotal).toBe(40)
    expect(after.textSingleWorkCall).toBe(0)
    expect(after.extraPlanning).toEqual([])
    expect(paired.receivedReductionPct).toBe(30)
  })

  it('reports lost and timed out deliveries without substituting zero or dropping them', () => {
    const lines = exportRows()
    lines[101] = 'new,A01,waiting,1,2,1,0,0,0,1,0,,,'
    lines[102] = 'new,A02,failed,0,4,1,1,0,1,1,0,14,,'
    const { after, paired, lost } = compare(lines)
    expect(lost).toEqual(['A01', 'A02'])
    expect(after).toMatchObject({ total: 100, delivered: 98, timeout: 1, extraPlanning: ['A02'] })
    expect(after.received.count).toBe(99)
    expect(paired.before.received.count).toBe(98)
    expect(paired.after.received.count).toBe(98)
  })

  it('leaves percentiles empty when no requests can be paired', () => {
    const lines = exportRows().map(line => line.replace(/^(new,[A-E]\d\d),.+$/, '$1,blocked,0,1,1,0,0,0,0,0,,,'))
    const { paired } = compare(lines)
    expect(paired.before.received.p95).toBeNull()
    expect(paired.receivedReductionPct).toBeNull()
  })

  it('rejects partial sets, duplicates and unaccounted calls', () => {
    const lines = exportRows()
    expect(() => compare(lines.slice(0,-1))).toThrow(/100/)
    expect(() => compare([...lines, lines[1]!])).toThrow(/Duplicate/)
    lines[1] = lines[1]!.replace(',0,3,', ',0,4,')
    expect(() => compare(lines)).toThrow(/Unaccounted/)
  })

  it.each([
    'new,A00,succeeded,0,1,0,0,0,1,0,0,1,2,3',
    'new,A01,succeeded,1,1,0,0,0,1,0,0,1,2,3',
    'new,A01,succeeded,0,1,1,0,0,0,0,0,1,2,3',
    'new,A01,succeeded,0,1,0,0,0,1,0,0,,2,3',
    'new,A01,succeeded,0,1,0,0,0,1,0,0,2,1,3',
    'new,A01,blocked,0,1,0,0,0,1,0,0,2,3,4',
    'new,A01,blocked,0,1,0,0,0,1,0,0,-2,,',
  ])('rejects faulty samples %s', bad => {
    const lines = exportRows()
    lines[101] = bad
    expect(() => compare(lines)).toThrow()
  })

  it('reproduces the first frozen comparison independently of the order of rows', () => {
    const evidence = readFileSync(new URL('../../docs/audits/S6-two-step-dispatch-samples.csv', import.meta.url), 'utf8')
    const { before, after, paired } = compareDispatch(evidence, 'v0.2.11', 'c8c07ac')
    expect([before.delivered, after.delivered, after.undelivered.length]).toEqual([80, 80, 20])
    expect([before.planning, after.planning]).toEqual([300, 100])
    expect([paired.before.received.p95, paired.after.received.p95]).toEqual([1683, 1184])
  })
})

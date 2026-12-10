// @vitest-environment node
// Synthetic chat lines and figures only: real exports never enter the repo.
import { expect, test } from 'vitest'
import { chatIssues, chatMonth, declarations, mergeChats, parseChat, parseDeclaration, workbookIssues } from './ledger-sot.mjs'

const ANDROID = `16/02/2026, 8:15 am - Ann B: <Media omitted>
16/02/2026, 8:20 pm - +260 111: Name: Ann
Saving: k1,000
Transaction fee: K10`
const IOS = `[3/5/26, 11:37:47 AM] +260 111: <image omitted> Name: Ann
Saving:K500
Loan Repayment: K2,874.93
Excess Interest: K27.07
Total sending: K3,402
[3/5/26, 11:40:00 AM] +260 111: Loan request:4700
[3/6/26, 9:00:00 AM] Bo: Cal
loan request 4200`

test('both export formats parse, with continuation lines and media markers stripped', () => {
  const [a, b] = parseChat(ANDROID)
  expect(a).toEqual({ at: '2026-02-16 08:15', sender: 'Ann B', text: '' })
  expect(b.at).toBe('2026-02-16 20:20')
  expect(b.text).toBe('Name: Ann\nSaving: k1,000\nTransaction fee: K10')
  const [c] = parseChat(IOS)
  expect(c.at).toBe('2026-03-05 11:37')
  expect(c.text.startsWith('Name: Ann')).toBe(true)
})

test('declaration amounts parse in every spelling', () => {
  expect(parseDeclaration('Name: Ann\nSaving:K500\nLoan Repayment: K2,874.93\nExcess Interest: K27.07\nTotal sending: K3,402')).toEqual({
    name: 'Ann', saving: 500, repayment: 2874.93, excess: 27.07, total: 3402,
  })
  expect(parseDeclaration('Transaction 10\nTotal 11070')).toEqual({ fee: 10, total: 11070 })
  expect(parseDeclaration('Loan payment: K3,450\nTotal Sending: *K8,540*')).toEqual({ repayment: 3450, total: 8540 })
  expect(parseChat('[3/5/26, 9:00:00 AM] X: Saving: K5 <This message was edited>')[0].text).toBe('Saving: K5')
  expect(parseDeclaration('Loan to be sent to: 0976157969')).toBeUndefined()
  expect(parseDeclaration('Sent\nKindly confirm receipt')).toBeUndefined()
  // The treasurer's template carries example figures inside a long notice.
  expect(parseDeclaration(`Declaration Format\nName: Cal\nSaving: K500\n${'x'.repeat(400)}`)).toBeUndefined()
})

test('months count from February 2026, and a nameless request takes the sender\'s member', () => {
  expect(chatMonth('2026-02-16 08:00')).toBe(1)
  expect(chatMonth('2027-01-03 08:00')).toBe(12)
  const d = declarations(parseChat(IOS), ['Ann', 'Cal'])
  expect(d.map((x) => [x.member, x.request])).toEqual([['Ann', undefined], ['Ann', 4700], ['Cal', 4200]])
  // A name on the last line; a nameless message before the sender's first named one.
  const later = parseChat('[3/5/26, 9:00:00 AM] Z: Loan request: k1,500\nDot\n[3/1/26, 9:00:00 AM] Y: Loan request 850\n[3/9/26, 9:00:00 AM] Y: Name: Ann\nSaving: 5')
  expect(declarations(later, ['Ann', 'Dot']).map((x) => x.member)).toEqual(['Dot', 'Ann', 'Ann'])
})

test('overlapping exports keep one copy of each message', () => {
  const m = parseChat(IOS)
  expect(mergeChats([m, m])).toHaveLength(m.length)
})

const row = (name, o) => ({ name, saving: 0, cum_savings: 0, loans: [], interest: 0, excess: 0, penalty: 0, total: 0, received: 0, ...o })
const bundle = {
  months: [
    { month_index: 3, fee_spent: 0, group: { opening_cash: 0, idle_cash: 1000, excess_billed: 100 }, rows: [row('Ann', { saving: 1000, cum_savings: 1000, excess: 100, total: 100, received: 100 })] },
    // The cum formula skipped a month: 1000 + 500 should be 1500.
    { month_index: 4, fee_spent: 0, group: { opening_cash: 1100, idle_cash: 1600, excess_billed: 160 }, rows: [row('Ann', { saving: 500, cum_savings: 500, excess: 160, total: 160 })] },
  ],
}

test('a broken cumulative-savings chain is reported, sound months are not', () => {
  expect(workbookIssues(bundle)).toEqual([
    expect.objectContaining({ month: 'May', member: 'Ann', field: 'cum_savings', recorded: 500, expected: 1500 }),
  ])
})

test('chat figures that differ from the workbook become issues', () => {
  const decls = [{ at: '2026-05-05 10:00', month_index: 4, member: 'Ann', saving: 600, repayment: 90 }]
  expect(chatIssues(bundle, decls).map((i) => [i.month, i.field, i.recorded, i.expected])).toEqual([
    ['May', 'saving', 500, 600],
    ['Apr', 'received', 100, 90],
  ])
})

// @vitest-environment node
// Made-up members and amounts.
import { expect, test } from 'vitest'
import { plan, planChat } from './ledger-load-month.mjs'

const mm = [
  { '#': 9, Member: 'Ann', Received: 300 },
  { '#': 9, Member: 'Bo', Received: 0 },
  { '#': 10, Member: 'Ann', Saving: 500, 'Txn fee': 10, Membership: 0, Loans: 4000, 'Fee spent': 6 },
  { '#': 10, Member: 'Bo', Saving: 0, 'Txn fee': 0, Membership: 0, Loans: 0, 'Fee spent': 0 },
]

test('a member pays last month\'s receipts and saves this month; decided overrides win', () => {
  const issues = [
    { ID: 1, Month: 'Nov', Member: 'Bo', Field: 'saving', Decision: 'use expected', Value: 300 },
    { ID: 2, Month: 'Oct', Member: 'Bo', Field: 'received', Decision: 'use expected', Value: 3100 },
    { ID: 3, Month: 'Nov', Member: 'Ann', Field: 'saving', Decision: 'use recorded', Value: 999 },
    { ID: 4, Month: 'May', Member: 'Ann', Field: 'interest', Decision: 'owner to decide' }, // another month: ignored
  ]
  expect(plan(mm, issues, 10)).toEqual([
    { member: 'Ann', saving: 500, payment: 300, txn_fee: 10, membership: 0, loan: 4000, loan_fee: 6 },
    { member: 'Bo', saving: 300, payment: 3100, txn_fee: 0, membership: 0, loan: 0, loan_fee: 0 },
  ])
})

test('an undecided issue on the month\'s savings or receipts stops the load', () => {
  expect(() => plan(mm, [{ ID: 7, Month: 'Oct', Member: 'Ann', Field: 'received' }], 10)).toThrow(/#7 Oct Ann received/)
})

test('from the chats: repayment, excess and penalty are the payment; two messages from one member add up', () => {
  const chat = [
    { Month: 'Dec', Member: 'Ann', Saving: 500, Repayment: 3500, 'Txn fee': 10, 'Total sent': 4010 },
    { Month: 'Dec', Member: 'Bo', Repayment: 1000, Excess: 50, Penalty: 50, 'Total sent': 1100 },
    { Month: 'Dec', Member: 'Bo', Saving: 250 },
    { Month: 'Nov', Member: 'Ann', Saving: 999 },
  ]
  expect(planChat(chat, 11)).toEqual([
    { member: 'Ann', saving: 500, payment: 3500, txn_fee: 10, membership: 0, loan: 0, loan_fee: 0 },
    { member: 'Bo', saving: 250, payment: 1100, txn_fee: 0, membership: 0, loan: 0, loan_fee: 0 },
  ])
})

test('from the chats: a total that disagrees with its lines stops the load', () => {
  expect(() => planChat([{ Month: 'Dec', Member: 'Ann', Saving: 500, 'Total sent': 600 }], 11)).toThrow(/Ann's Dec message/)
})

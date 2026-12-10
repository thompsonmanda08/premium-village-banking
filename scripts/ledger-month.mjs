// pnpm ledger:month -- --target <ref>|local [--month Nov]
// Read-only snapshot of one month as the database holds it: every period's status, every group statement, and the
// month's entries and declarations. Runs in a READ ONLY transaction. Prints group totals only; member-level detail
// goes to data/private/ledger-month-<Mon>.json (git-ignored, never leaves this machine), to compare with the
// single-source workbook (pnpm ledger:sot). Like ledger:check it needs the owner connection.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect, failure, groupId, guardedUrl, parseArgs } from './ledger-import.mjs'
import { MONTHS, monthIndex } from './ledger-workbook.mjs'

export async function main(argv) {
  const args = parseArgs(argv, { target: undefined, month: 'Nov' })
  // Any cycle month, Feb to Jan, by name or number (1 to 12); unlike --through this includes Dec and Jan.
  const month = /^\d+$/.test(args.month) ? Number(args.month) : monthIndex(args.month)
  if (!(month >= 1 && month <= 12)) throw new Error(`--month takes Feb to Jan (1 to 12), not "${args.month}"`)
  const url = guardedUrl(args.target, false)
  const sql = connect(url)
  try {
    await sql.unsafe('begin read only')
    const group = await groupId(sql)
    const periods = await sql`
      select p.month_index, p.label, p.status, p.deadline, p.closed_at
      from periods p join cycles c on c.id = p.cycle_id
      where p.group_id = ${group} and c.status = 'active' order by p.month_index`
    const statements = await sql`
      select p.month_index, g.opening_cash, g.received, g.savings, g.loans_sent, g.idle_cash, g.excess_billed,
             g.interest_collected, g.total_savings, g.total_owed, g.source
      from group_statements g join periods p on p.id = g.period_id join cycles c on c.id = p.cycle_id
      where g.group_id = ${group} and c.status = 'active' order by p.month_index`
    const [period] = await sql`
      select p.id from periods p join cycles c on c.id = p.cycle_id
      where p.group_id = ${group} and c.status = 'active' and p.month_index = ${month}`
    if (!period) throw new Error(`No ${MONTHS[month - 1]} period in the active cycle.`)
    const entries = await sql`
      select m.short_name as member, e.kind, e.source, sum(e.amount)::float8 as amount, count(*)::int as n
      from entries e left join members m on m.id = e.member_id
      where e.period_id = ${period.id} group by 1, 2, 3 order by 1 nulls first, 2, 3`
    const declarations = await sql`
      select m.short_name as member, d.status, d.saving::float8, d.loan_repayment::float8, d.excess::float8,
             d.penalty::float8, d.membership::float8, d.txn_fee::float8, d.borrowing_request::float8,
             d.submitted_at, d.decided_at, d.supersedes_id is not null as resubmitted
      from declarations d join members m on m.id = d.member_id
      where d.period_id = ${period.id} order by 1, d.submitted_at`
    const statementsThisMonth = await sql`
      select m.short_name as member, s.opening_owed::float8, s.saving::float8, s.cum_savings::float8,
             s.loan_principal_sent::float8, s.loan_interest_charged::float8, s.excess_charged::float8,
             s.paid_total::float8, s.closing_owed::float8, s.next_minimum::float8, s.interest_earned_to_date::float8, s.source
      from statements s join members m on m.id = s.member_id
      where s.period_id = ${period.id} order by 1`
    await sql.unsafe('rollback')

    const out = fileURLToPath(new URL(`../data/private/ledger-month-${MONTHS[month - 1]}.json`, import.meta.url))
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, `${JSON.stringify({ month: MONTHS[month - 1], periods, statements, entries, declarations, statementsThisMonth }, null, 2)}\n`)

    const byKind = {}
    for (const e of entries) byKind[`${e.kind}/${e.source}`] = (byKind[`${e.kind}/${e.source}`] ?? 0) + e.amount
    return [
      `Periods: ${periods.map((p) => `${MONTHS[p.month_index - 1]} ${p.status}`).join(', ')}`,
      `${MONTHS[month - 1]} entries by kind/source: ${Object.entries(byKind).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ') || 'none'}`,
      `${MONTHS[month - 1]} declarations: ${declarations.length} (${declarations.filter((d) => d.status === 'approved').length} approved), member statements: ${statementsThisMonth.length}`,
      `Detail: ${out}`,
    ]
  } catch (e) {
    await sql.unsafe('rollback').catch(() => {})
    throw e
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {})
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (lines) => console.log(lines.join('\n')),
    (e) => {
      console.error(failure('ledger:month', e))
      process.exit(1)
    },
  )
}

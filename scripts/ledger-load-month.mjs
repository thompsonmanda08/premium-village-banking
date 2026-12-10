// pnpm ledger:load -- --target <ref>|local --as <admin short name> [--month Nov] [--wallet <name>] [--from chat] [--write]
// Enters one open month from the single-source workbook (pnpm ledger:sot) through the app's own functions, signed in
// as the named admin: each member's declaration (saving, payment against last month's statement, fees), approved, then
// the month's loans. Every check the Desk applies still applies. Members who already have a declaration this month,
// and loans already sent, are skipped. Without --write it runs everything, shows the close preview, and rolls back.
// Refuses while an issue touching the month's savings or receipts has no decision. --from chat takes the month from the
// WhatsApp declarations alone (the ChatDeclarations sheet), for a month with no workbook yet; it sends no loans. Prints group totals only; member
// detail goes to data/private/ledger-load-<Mon>.json (git-ignored).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { connect, failure, groupId, guardedUrl, parseArgs } from './ledger-import.mjs'
import { MONTHS, monthIndex } from './ledger-workbook.mjs'

const NOTE = 'Loaded by ledger:load from the single-source workbook (treasurer workbook and WhatsApp declarations).'
const LOAN_REASON = 'Sent as recorded in the treasurer workbook; entered by ledger:load.'

function sheetRows(wb, name) {
  const ws = wb.getWorksheet(name)
  if (!ws) throw new Error(`The single-source workbook has no ${name} sheet. Rebuild it: pnpm ledger:sot`)
  const head = ws.getRow(1).values
  const rows = []
  ws.eachRow((r, i) => {
    if (i === 1) return
    const o = {}
    r.values.forEach((v, j) => (o[head[j]] = v && typeof v === 'object' && 'result' in v ? v.result : v))
    rows.push(o)
  })
  return rows
}

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100

/** Per member: what to declare (saving and fees this month, payment = last month's receipts) and the loans to send. */
export function plan(memberMonths, issues, month) {
  const label = MONTHS[month - 1]
  const prevLabel = MONTHS[month - 2]
  const touched = issues.filter((i) => (i.Month === label && ['saving', 'txn_fee', 'membership', 'loans'].includes(i.Field))
    || (i.Month === prevLabel && i.Field === 'received'))
  const open = touched.filter((i) => !i.Decision || i.Decision === 'owner to decide')
  if (open.length) {
    throw new Error(`Decide these issues first (data/private/sot-decisions.json): ${open.map((i) => `#${i.ID} ${i.Month} ${i.Member} ${i.Field}`).join(', ')}`)
  }
  const override = (mon, member, field, recorded) => {
    const i = touched.find((x) => x.Month === mon && x.Member === member && x.Field === field && x.Decision !== 'use recorded')
    return i ? r2(i.Value) : r2(recorded)
  }
  const now = memberMonths.filter((r) => r['#'] === month)
  if (!now.length) throw new Error(`The single-source workbook has no ${label} rows.`)
  return now.map((r) => {
    const prev = memberMonths.find((p) => p['#'] === month - 1 && p.Member === r.Member)
    return {
      member: r.Member,
      saving: override(label, r.Member, 'saving', r.Saving),
      payment: override(prevLabel, r.Member, 'received', prev?.Received),
      txn_fee: r2(r['Txn fee']),
      membership: r2(r.Membership),
      loan: r2(r.Loans),
      loan_fee: r2(r['Fee spent']),
    }
  })
}

/** Per member, from the month's chat declarations: repayment, excess and penalty pay last month's statement. */
export function planChat(chatRows, month) {
  const label = MONTHS[month - 1]
  const by = new Map()
  for (const c of chatRows.filter((x) => x.Month === label)) {
    const parts = { saving: r2(c.Saving), payment: r2(r2(c.Repayment) + r2(c.Excess) + r2(c.Penalty)), txn_fee: r2(c['Txn fee']), membership: r2(c.Membership) }
    const total = r2(c['Total sent'])
    if (total && total !== r2(parts.saving + parts.payment + parts.txn_fee + parts.membership)) {
      throw new Error(`${c.Member}'s ${label} message says K${total} sent, but its lines add up to something else. Fix it in data/private/sot-decisions.json or the chat.`)
    }
    const o = by.get(c.Member) ?? { member: c.Member, saving: 0, payment: 0, txn_fee: 0, membership: 0, loan: 0, loan_fee: 0 }
    for (const k of Object.keys(parts)) o[k] = r2(o[k] + parts[k])
    by.set(c.Member, o)
  }
  if (!by.size) throw new Error(`The chats have no ${label} declarations.`)
  return [...by.values()]
}

export async function main(argv) {
  const args = parseArgs(argv, {
    target: undefined, as: undefined, month: 'Nov', wallet: undefined, from: 'workbook', write: false, sot: 'data/private/premium-vb-2026-sot.xlsx',
  })
  if (!args.as) throw new Error('--as <short name> names the admin the entries are made as (the audit log records them).')
  const month = /^\d+$/.test(args.month) ? Number(args.month) : monthIndex(args.month)
  const label = MONTHS[month - 1]
  const url = guardedUrl(args.target, args.write)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(args.sot)
  const rows = args.from === 'chat' ? planChat(sheetRows(wb, 'ChatDeclarations'), month) : plan(sheetRows(wb, 'MemberMonths'), sheetRows(wb, 'Issues'), month)

  const sql = connect(url)
  const done = []
  const skipped = []
  const failed = []
  let preview
  try {
    await sql.unsafe('begin')
    const group = await groupId(sql)
    const [period] = await sql`
      select p.id, p.status from periods p join cycles c on c.id = p.cycle_id
      where p.group_id = ${group} and c.status = 'active' and p.month_index = ${month}`
    if (!period || period.status !== 'open') throw new Error(`${label} is not the open month (${period?.status ?? 'missing'}).`)
    const [admin] = await sql`select user_id from members where group_id = ${group} and short_name = ${args.as} and role = 'admin' and user_id is not null`
    if (!admin) throw new Error(`No signed-up admin named "${args.as}" in this group.`)
    const members = new Map((await sql`select id, short_name from members where group_id = ${group}`).map((m) => [m.short_name, m.id]))
    const declared = new Set((await sql`
      select m.short_name from declarations d join members m on m.id = d.member_id
      where d.period_id = ${period.id} and d.status in ('submitted', 'approved')
        and not exists (select 1 from declarations n where n.supersedes_id = d.id)`).map((x) => x.short_name))
    const lent = new Set((await sql`
      select m.short_name from loans l join members m on m.id = l.member_id where l.period_id = ${period.id}`).map((x) => x.short_name))
    const wallets = await sql`select id, name from wallets where group_id = ${group} and active`
    let wallet = args.wallet ? wallets.find((w) => w.name === args.wallet) : undefined
    if (!wallet && !args.wallet) {
      const [used] = await sql`select wallet_id from declarations where period_id = ${period.id} and status = 'approved' and wallet_id is not null limit 1`
      wallet = wallets.find((w) => w.id === used?.wallet_id) ?? (wallets.length === 1 ? wallets[0] : undefined)
    }
    if (!wallet) throw new Error(`Name the wallet with --wallet: ${wallets.map((w) => w.name).join(', ')}`)

    // From here on, act as the admin: auth.uid() and is_admin() see them, as in the Desk.
    await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: admin.user_id, role: 'authenticated' })}, true),
                     set_config('role', 'authenticated', true)`

    const attempt = async (what, member, fn) => {
      await sql.unsafe('savepoint step')
      try {
        await fn()
        await sql.unsafe('release savepoint step')
        done.push({ what, member })
      } catch (e) {
        await sql.unsafe('rollback to savepoint step')
        failed.push({ what, member, error: e.message, detail: e.detail })
      }
    }

    for (const r of rows) {
      const id = members.get(r.member)
      if (!id) {
        failed.push({ what: 'declaration', member: r.member, error: 'no member with this short name' })
        continue
      }
      const amount = r.saving + r.payment + r.txn_fee + r.membership
      if (declared.has(r.member)) skipped.push({ what: 'declaration', member: r.member, why: 'already declared this month', planned: r })
      else if (amount > 0) {
        await attempt('declaration', r.member, async () => {
          const [d] = await sql`select id from submit_declaration(${period.id}, ${id}, ${r.saving}, ${r.payment}, 0, ${r.membership}, 0,
                                  ${r.txn_fee}, ${r.loan}, ${wallet.id}, ${NOTE})`
          await sql`select approve_declaration(${d.id})`
        })
      }
    }
    // Loans after the payments, so lending cash includes this month's receipts.
    for (const r of rows.filter((x) => x.loan > 0)) {
      if (lent.has(r.member)) skipped.push({ what: 'loan', member: r.member, why: 'a loan was already sent this month', planned: r })
      else await attempt('loan', r.member, () => sql`select send_loan(${members.get(r.member)}, ${r.loan}, ${wallet.id}, ${LOAN_REASON}, ${r.loan_fee})`)
    }

    ;[{ preview }] = await sql`select close_month(${period.id}, false) as preview`
    const commit = args.write && failed.length === 0
    await sql.unsafe(commit ? 'commit' : 'rollback')

    const out = fileURLToPath(new URL(`../data/private/ledger-load-${label}.json`, import.meta.url))
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, `${JSON.stringify({ month: label, wallet: wallet.name, rows, done, skipped, failed, preview }, null, 2)}\n`)

    const sum = (k) => r2(rows.filter((r) => !declared.has(r.member)).reduce((s, r) => s + r[k], 0))
    const diff = preview?.diff ?? []
    const byField = {}
    for (const d of diff.filter((x) => x.reason_code === 'unexplained')) byField[d.field] = (byField[d.field] ?? 0) + 1
    const g = preview?.group ?? preview ?? {}
    return [
      `${commit ? 'LOADED' : args.write ? 'NOT LOADED (a step failed; nothing written)' : 'DRY RUN (nothing written)'}: ${label}, as ${args.as}, wallet ${wallet.name}`,
      `  declarations ${done.filter((d) => d.what === 'declaration').length} (savings K${sum('saving')}, payments K${sum('payment')}), loans ${done.filter((d) => d.what === 'loan').length} (K${r2(rows.filter((r) => !lent.has(r.member)).reduce((s, r) => s + r.loan, 0))})`,
      `  skipped ${skipped.length}${skipped.length ? `: ${skipped.map((s) => `${s.what} ${s.member}`).join(', ')}` : ''}`,
      `  failed ${failed.length}${failed.length ? `: ${failed.map((f) => `${f.what} ${f.member} (${f.error})`).join(', ')}` : ''}`,
      `  close preview: opening ${g.opening_cash}, received ${g.received}, savings ${g.savings}, loans ${g.loans_sent}, idle ${g.idle_cash}, excess billed ${g.excess_billed}`,
      `  workbook differences ${diff.length}, unexplained ${preview?.unexplained ?? '?'}${Object.keys(byField).length ? ` (${Object.entries(byField).map(([f, n]) => `${f} ${n}`).join(', ')})` : ''}`,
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
      console.error(failure('ledger:load', e))
      process.exit(1)
    },
  )
}

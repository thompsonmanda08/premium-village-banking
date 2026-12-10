// pnpm ledger:sot [--dir data/content] [--out data/private/premium-vb-2026-sot.xlsx]
// Builds one workbook that holds everything known about Cycle 2026: the latest treasurer workbook's figures for every
// month, every declaration posted in the WhatsApp exports (*.txt in --dir), and a list of issues where the sources
// disagree or the workbook breaks its own arithmetic. Each issue has a blank Decision column for the owner; a later
// backfill uses only figures whose issues are decided. Offline: no database. The output holds member data, so it goes
// to data/private/ (git-ignored) by default.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { parseArgs } from './ledger-import.mjs'
import { MONTHS, pickWorkbook, readBundle } from './ledger-workbook.mjs'

const r2 = (x) => Math.round(x * 100) / 100
const total = (xs, f = (x) => x) => xs.reduce((s, x) => s + (f(x) || 0), 0)

// Android export: "16/02/2026, 8:15 am - Sender: text". iOS export: "[10/5/26, 11:33:32 AM] Sender: text".
// Android system lines ("X added Y") have no sender.
const ANDROID = /^(\d{2})\/(\d{2})\/(\d{4}), (\d{1,2}):(\d{2})\s?([ap]m) - (?:([^:]+): )?(.*)$/i
const IOS = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2}), (\d{1,2}):(\d{2}):\d{2}\s?([ap]m)\] ([^:]+): ?(.*)$/i
const MEDIA = /<(media|image|document|sticker|video|audio|album|this message was edited)[^>]*>\s*/gi

const hour24 = (h, ap) => (Number(h) % 12) + (ap.toLowerCase() === 'pm' ? 12 : 0)
const pad = (n) => String(n).padStart(2, '0')

/** WhatsApp export text to messages {at: 'YYYY-MM-DD HH:MM', sender, text}. Lines without a header continue the last one. */
export function parseChat(raw) {
  const out = []
  for (const line of raw.replace(/[\u200e\u200f\u202f\r]/g, (c) => (c === '\u202f' ? ' ' : '')).split('\n')) {
    let m = ANDROID.exec(line)
    if (m) {
      const [, d, mo, y, h, mi, ap, sender, text] = m
      out.push({ at: `${y}-${mo}-${d} ${pad(hour24(h, ap))}:${mi}`, sender: (sender ?? '').trim(), text })
      continue
    }
    m = IOS.exec(line)
    if (m) {
      const [, mo, d, y, h, mi, ap, sender, text] = m
      out.push({ at: `20${y}-${pad(mo)}-${pad(d)} ${pad(hour24(h, ap))}:${mi}`, sender: sender.trim(), text })
      continue
    }
    if (out.length) out.at(-1).text += `\n${line}`
  }
  for (const msg of out) msg.text = msg.text.replace(MEDIA, '').trim()
  return out
}

/** Messages from several exports, oldest first, with the overlap between exports dropped. */
export function mergeChats(lists) {
  const seen = new Set()
  return lists
    .flat()
    .filter((m) => {
      const key = `${m.at}|${m.sender}|${m.text.replace(/\s+/g, ' ').slice(0, 60)}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.at.localeCompare(b.at))
}

const FIELDS = [
  ['request', /request|borrow/i],
  ['repayment', /repay|loan pay|carry/i],
  ['excess', /excess/i],
  ['saving', /sav/i],
  ['membership', /member/i],
  ['penalty', /penal/i],
  ['fee', /transaction|fee/i],
  ['total', /total/i],
]

/** The figures in one declaration message, or undefined when it carries none. Amounts like "k1,300" or "K2,874.93".
 * Long messages are notices (the treasurer's declaration template has example figures), not declarations. */
export function parseDeclaration(text) {
  if (text.length > 400) return undefined
  const d = {}
  const name = /name\s*:?\s*([A-Za-z]+)/i.exec(text)
  if (name) d.name = name[1]
  for (const line of text.split('\n')) {
    const m = /^(.*?)[:\s]\s*k?\s*([\d,]+(?:\.\d+)?)\s*$/i.exec(line.replace(/\*/g, '').trim())
    if (!m) continue
    const field = FIELDS.find(([, re]) => re.test(m[1]))?.[0]
    if (field && d[field] === undefined) d[field] = Number(m[2].replace(/,/g, ''))
  }
  return FIELDS.some(([f]) => d[f] !== undefined) ? d : undefined
}

/** Cycle month of a chat date: February 2026 is month 1, January 2027 month 12. */
export const chatMonth = (at) => (Number(at.slice(0, 4)) - 2026) * 12 + Number(at.slice(5, 7)) - 1

/** Declarations with the member they belong to. A message without a name takes the sender's last named member. */
export function declarations(messages, memberNames) {
  const match = (n) => memberNames.find((m) => m.toLowerCase() === n.toLowerCase() || m.toLowerCase().startsWith(n.toLowerCase()))
  // A bare name on its own line ("Cal\nloan request 4200") counts as a name.
  const named = (msg, d) =>
    (d.name && match(d.name)) || msg.text.split('\n').map((l) => l.trim()).filter((l) => /^[A-Za-z]+$/.test(l)).map(match).find(Boolean)
  const parsed = messages.map((msg) => ({ msg, d: parseDeclaration(msg.text) })).filter((x) => x.d)
  // Sender to member from every named message, earlier or later, for the nameless ones.
  const bySender = new Map(parsed.map(({ msg, d }) => [msg.sender, named(msg, d)]).filter(([, m]) => m))
  return parsed.map(({ msg, d }) => ({
    at: msg.at, month_index: chatMonth(msg.at), member: named(msg, d) || bySender.get(msg.sender), ...d, text: msg.text,
  }))
}

/** Places where the workbook breaks its own arithmetic. Known, deliberate quirks are marked as such. */
export function workbookIssues(bundle) {
  const issues = []
  const add = (m, member, field, recorded, expected, why, kind = 'workbook arithmetic') => {
    if (Math.abs(recorded - expected) > 0.05) {
      issues.push({ month: MONTHS[m.month_index - 1], member, field, kind, recorded: r2(recorded), expected: r2(expected), why })
    }
  }
  bundle.months.forEach((m, i) => {
    const p = bundle.months[i - 1]
    const g = m.group
    const loans = total(m.rows, (r) => total(r.loans))
    if (p) add(m, '', 'opening_cash', g.opening_cash, p.group.idle_cash + total(p.rows, (r) => r.received), 'Opening cash should be last month\'s idle cash plus the receipts against last month\'s statement.')
    add(m, '', 'idle_cash', g.idle_cash, g.opening_cash + total(m.rows, (r) => r.saving) - loans - (m.fee_spent || 0),
      m.month_index <= 2 ? 'Known: February and March idle cash ignores the fee spent.' : 'Idle cash should be opening + savings − loans − fee spent.')
    add(m, '', 'excess_billed', g.excess_billed, 0.1 * g.idle_cash, 'Excess billed should be 10% of idle cash.')
    const cumAll = total(m.rows, (r) => r.cum_savings)
    for (const r of m.rows) {
      const q = p?.rows.find((x) => x.name === r.name)
      if (q) add(m, r.name, 'cum_savings', r.cum_savings, q.cum_savings + r.saving, 'Cumulative savings should be last month\'s plus this month\'s saving.')
      add(m, r.name, 'interest', r.interest, 0.15 * total(r.loans), 'Loan interest should be 15% of the month\'s loans.')
      add(m, r.name, 'excess', r.excess, (r.cum_savings / cumAll) * g.excess_billed, 'Excess share should be cumulative savings / group cumulative × excess billed.')
      const carried = q ? q.total - (q.received || 0) : 0
      add(m, r.name, 'total', r.total, carried + total(r.loans) + r.interest + r.excess + (r.penalty || 0), 'Total payable should be carried balance + loans + interest + excess + penalty.')
    }
  })
  return issues
}

/** Where a chat declaration and the workbook disagree. Month m's chat pays month m−1's statement. */
export function chatIssues(bundle, decls) {
  const issues = []
  const row = (mi, name) => bundle.months.find((m) => m.month_index === mi)?.rows.find((r) => r.name === name)
  for (const d of decls) {
    const base = { month: MONTHS[d.month_index - 1] ?? `month ${d.month_index}`, member: d.member ?? `? (${d.name ?? 'no name'})`, kind: 'chat vs workbook', chat: d.at }
    if (!d.member) {
      issues.push({ ...base, field: 'member', why: 'Declaration could not be matched to a member.' })
      continue
    }
    const now = row(d.month_index, d.member)
    const before = row(d.month_index - 1, d.member)
    if (!now) continue // a month the workbook does not hold yet (December on)
    if (d.saving !== undefined && Math.abs(d.saving - now.saving) > 0.05) {
      issues.push({ ...base, field: 'saving', recorded: now.saving, expected: d.saving, why: 'Saving in the chat differs from the workbook.' })
    }
    const paid = (d.repayment ?? 0) + (d.excess ?? 0) + (d.penalty ?? 0)
    if (before && paid > 0 && Math.abs(paid - (before.received ?? 0)) > 0.05) {
      issues.push({ ...base, month: MONTHS[d.month_index - 2], field: 'received', recorded: before.received ?? 0, expected: r2(paid), why: 'Repayment + excess in the chat differs from the amount received in the workbook.' })
    }
  }
  return issues
}

const MONEY = '#,##0.00'
function sheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = columns.map(([key, header, width = 14, money]) => ({ key, header, width, style: money ? { numFmt: MONEY } : {} }))
  ws.getRow(1).font = { bold: true }
  ws.addRows(rows)
  ws.autoFilter = { from: 'A1', to: { row: 1, column: columns.length } }
  return ws
}

/** The owner's decisions (data/private/sot-decisions.json, kept across rebuilds), looked up by month, member and field.
 * A rule with member "*" covers every member. */
export function decisions(path) {
  let rules = []
  try {
    rules = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  return (issue) => {
    const r = rules.find((x) => x.month === issue.month && x.field === issue.field && (x.member === '*' || x.member === (issue.member || '')))
    return r ? { decision: r.decision, value: r.decision === 'use expected' ? issue.expected : r.value, note: r.note } : {}
  }
}

export async function build({ dir, out, decisions: decisionsFile }) {
  const { file, through } = pickWorkbook(readdirSync(dir).filter((f) => f.endsWith('.xlsx')))
  const bundle = await readBundle(join(dir, file), through)
  const names = bundle.months[0].rows.map((r) => r.name)
  const chats = readdirSync(dir).filter((f) => f.endsWith('.txt'))
  const messages = mergeChats(chats.map((f) => parseChat(readFileSync(join(dir, f), 'utf8'))))
  const decls = declarations(messages, names)
  const decided = decisions(decisionsFile)
  const issues = [...workbookIssues(bundle), ...chatIssues(bundle, decls)].map((x, i) => ({ id: i + 1, ...x, ...decided(x) }))

  const wb = new ExcelJS.Workbook()
  sheet(wb, 'README', [['line', 'Premium Village Banking, Cycle 2026: single source of truth', 120]], [
    { line: `Built ${new Date().toISOString().slice(0, 10)} by scripts/ledger-sot.mjs. Do not edit the data sheets: rebuild them.` },
    { line: `Figures: ${file} (the latest workbook; its copy of every earlier month wins over older workbooks).` },
    { line: `Chats: ${chats.join(', ')} (${messages.length} messages, ${decls.length} declarations).` },
    { line: 'Months: group cash per month. MemberMonths: one row per member per month, exactly as the workbook records it.' },
    { line: 'ChatDeclarations: what each member posted. Month m\'s message pays month m−1\'s statement and saves for month m.' },
    { line: 'Issues: where the workbook breaks its own arithmetic or the chat disagrees. Decisions live in data/private/sot-decisions.json (use recorded / use expected / other + value / owner to decide) and are merged in on every rebuild.' },
    { line: 'Backfill in phases: only months whose issues all have a decision are loaded.' },
  ])
  sheet(wb, 'Months', [
    ['month', 'Month', 8], ['month_index', '#', 5], ['opening_cash', 'Opening cash', 14, 1], ['savings', 'Savings', 12, 1],
    ['loans', 'Loans', 12, 1], ['fee_spent', 'Fee spent', 10, 1], ['idle_cash', 'Idle cash', 14, 1], ['excess_billed', 'Excess billed', 13, 1],
    ['received', 'Received (for this statement)', 16, 1], ['cum_savings', 'Cum. savings', 14, 1], ['owed', 'Total owed', 14, 1],
  ], bundle.months.map((m) => ({
    month: MONTHS[m.month_index - 1], month_index: m.month_index, ...m.group, fee_spent: m.fee_spent,
    savings: total(m.rows, (r) => r.saving), loans: total(m.rows, (r) => total(r.loans)), received: total(m.rows, (r) => r.received),
    cum_savings: total(m.rows, (r) => r.cum_savings), owed: total(m.rows, (r) => r.total),
  })))
  sheet(wb, 'MemberMonths', [
    ['month', 'Month', 8], ['month_index', '#', 5], ['name', 'Member', 12], ['saving', 'Saving', 11, 1], ['cum_savings', 'Cum. savings', 13, 1],
    ['txn_fee', 'Txn fee', 9, 1], ['membership', 'Membership', 11, 1], ['loans', 'Loans', 12, 1], ['interest', 'Interest', 11, 1],
    ['excess', 'Excess', 11, 1], ['penalty', 'Penalty', 9, 1], ['fee_spent', 'Fee spent', 10, 1], ['total', 'Total payable', 13, 1],
    ['minimum', 'Minimum', 12, 1], ['received', 'Received', 12, 1],
  ], bundle.months.flatMap((m) => m.rows.map((r) => ({ month: MONTHS[m.month_index - 1], month_index: m.month_index, ...r, loans: total(r.loans) }))))
  sheet(wb, 'ChatDeclarations', [
    ['at', 'Posted', 17], ['month', 'Month', 8], ['member', 'Member', 12], ['saving', 'Saving', 10, 1], ['repayment', 'Repayment', 11, 1],
    ['excess', 'Excess', 10, 1], ['penalty', 'Penalty', 9, 1], ['membership', 'Membership', 11, 1], ['fee', 'Txn fee', 9, 1],
    ['total', 'Total sent', 11, 1], ['request', 'Loan request', 12, 1], ['text', 'Message', 60],
  ], decls.map((d) => ({ ...d, month: MONTHS[d.month_index - 1] })))
  sheet(wb, 'Issues', [
    ['id', 'ID', 5], ['month', 'Month', 8], ['member', 'Member', 12], ['field', 'Field', 13], ['kind', 'Kind', 18],
    ['recorded', 'Workbook', 12, 1], ['expected', 'Expected / chat', 14, 1], ['why', 'Why', 70], ['chat', 'Chat message at', 17],
    ['decision', 'Decision', 16], ['value', 'Value', 12, 1], ['note', 'Note', 30],
  ], issues)
  sheet(wb, 'Announcements', [['at', 'Posted', 17], ['text', 'Message', 120]],
    messages.filter((m) => m.text.length >= 150 && !parseDeclaration(m.text)).map(({ at, text }) => ({ at, text })))
  await wb.xlsx.writeFile(out)
  return [`Wrote ${out}`, `  ${bundle.months.length} months, ${decls.length} chat declarations, ${issues.length} issues`]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), {
    dir: 'data/content', out: 'data/private/premium-vb-2026-sot.xlsx', decisions: 'data/private/sot-decisions.json',
  })
  build(args).then(
    (lines) => console.log(lines.join('\n')),
    (e) => {
      console.error(`ledger:sot failed: ${e?.message ?? e}`)
      process.exit(1)
    },
  )
}

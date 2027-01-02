// Data loader for docs/roadmap/tree.md ("Roadmap as a tree", task 1.8.4) and docs/roadmap/progress.md ("Roadmap
// progress", task 1.8.5); plan docs/plans/1.8-documentation.md, packages 1 and 2.
//
// It reads index.md (the Milestones table only), the seven PHASE_FILES and the separate standalone UI plan.
// Nothing else is read, apart from a listing of this folder (to refuse an unknown phase-*.md), the
// existence of pages that task links point to, and srcExclude and rewrites from the site's config.
//
// It fails loudly: anything it cannot read the way the plan describes throws with the file and line, and the docs
// build fails. It renders no Markdown and no HTML: task texts become typed segments (text, code, link) that the
// component draws by interpolation only.
//
// VitePress replaces this module with its `data` export alone when a page or component imports it, so everything the
// components show is in Data: the size weights and every percentage included.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineLoader } from 'vitepress'
import siteConfig from '../.vitepress/config.mts'
import { percent, percentText } from './progress-math.mts'

export type Segment =
  | { k: 'text'; v: string }
  | { k: 'code'; v: string }
  | { k: 'link'; v: string; href: string }

export interface Task {
  id: string
  size: string
  status: 'done' | 'open' | 'retired'
  text: Segment[]
}

export type Size = 'S' | 'M' | 'L'

// Weights of the sizes for the size-weighted totals: a rough estimate of relative effort, not time. The progress page
// prints them from here (through Data.weights).
export const WEIGHTS: Readonly<Record<Size, number>> = Object.freeze({ S: 1, M: 2, L: 4 })
const SIZES: Size[] = ['S', 'M', 'L']

// Progress of a set of tasks. Retired tasks are in neither done nor total. The weighted fields and bySize are 0 when
// sized is false (phase 0 has no sizes, and every total that includes phase 0).
export interface Count {
  done: number
  total: number
  pct: number | null // Math.floor(100 * done / total); null when total is 0
  pctText: string // "58 %", or "–" when total is 0
  sized: boolean
  bySize: Record<Size, { done: number; total: number }>
  wDone: number
  wTotal: number
  wPct: number | null
  wPctText: string
}

export interface Epic extends Count {
  id: string
  title: string
  label: string // the track or standalone priority heading, or ''
  anchor?: string
  open: boolean
  tasks: Task[]
}

export interface Track extends Count {
  slug: string
  open: boolean
  epics: Epic[]
}

export interface Phase extends Track {
  n: number
  title: string
  milestoneId: string
  milestoneName: string
  status: string
}

export interface Data {
  phases: Phase[]
  standaloneUI: Track
  done: number // phases 0 to 6, by tasks (the tree's total)
  total: number
  weights: Record<Size, number>
  all: Count // phases 0 to 6 (sized: false, since phase 0 has no sizes)
  sizedPhases: Count // phases 1 to 6
  firstUnfinished: number | null // the first phase, in order, with an unfinished task; null when every task is done
}

export declare const data: Data

const INDEX_FILE = 'index.md'
const STANDALONE_UI_FILE = 'standalone-ui.md'
const PHASE_FILES = [
  'phase-0-foundations.md',
  'phase-1-identity-content.md',
  'phase-2-dashboards.md',
  'phase-3-ai-agent.md',
  'phase-4-scheduling-alerts.md',
  'phase-5-ops-modeling-lakes.md',
  'phase-6-hardening-packaging.md',
]

const here = path.dirname(fileURLToPath(import.meta.url))
const docsDir = path.resolve(here, '..')

function fail(file: string, line: number | null, msg: string): never {
  const where = line == null ? `docs/roadmap/${file}` : `docs/roadmap/${file}:${line}`
  throw new Error(`[roadmap tree] ${where}: ${msg}`)
}

function failConfig(msg: string): never {
  throw new Error(`[roadmap tree] docs/.vitepress/config.mts: ${msg}`)
}

// ---- Markdown tables (GitHub-flavoured splitting) ----

interface Row {
  line: number
  cells: string[]
}
interface Table {
  line: number
  header: string[]
  rows: Row[]
}

function splitRow(raw: string): string[] {
  let s = raw.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
    } else if (c === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += c
  }
  cells.push(cur.trim())
  return cells
}

const DELIM = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

type Block = { kind: 'heading'; line: number; level: number; text: string } | { kind: 'table'; table: Table }

// Headings and tables in document order; fenced code is skipped.
function blocks(lines: string[]): Block[] {
  const out: Block[] = []
  let fence = false
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence
      continue
    }
    if (fence) continue
    const h = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(l)
    if (h) {
      out.push({ kind: 'heading', line: i + 1, level: h[1].length, text: h[2] })
      continue
    }
    if (l.trimStart().startsWith('|') && i + 1 < lines.length && DELIM.test(lines[i + 1].trim())) {
      const table: Table = { line: i + 1, header: splitRow(l), rows: [] }
      let j = i + 2
      while (j < lines.length && lines[j].trimStart().startsWith('|')) {
        table.rows.push({ line: j + 1, cells: splitRow(lines[j]) })
        j++
      }
      out.push({ kind: 'table', table })
      i = j - 1
    }
  }
  return out
}

// ---- Links: only site-absolute paths to published pages are kept ----

const GLOB = /[*?[\]{}()!+@]/

interface PathRules {
  excluded: (p: string) => boolean
  fromUrl: Map<string, string> // rewritten output path -> source path
  rewrittenAway: Set<string> // source paths that are served under another path
}

function pathRules(): PathRules {
  const src = (siteConfig as { srcExclude?: unknown }).srcExclude ?? []
  if (!Array.isArray(src)) failConfig('srcExclude is not a list')
  const literal: string[] = []
  const prefixes: string[] = []
  for (const p of src) {
    if (typeof p !== 'string') failConfig(`srcExclude entry ${JSON.stringify(p)} is not a string`)
    if (p.endsWith('/**') && !GLOB.test(p.slice(0, -3)) && p.length > 3) prefixes.push(p.slice(0, -3) + '/')
    else if (!GLOB.test(p) && !p.endsWith('/') && !p.startsWith('/')) literal.push(p)
    else
      failConfig(`srcExclude pattern "${p}" has a shape the roadmap tree does not support (a literal file or prefix/**)`)
  }
  const rw = (siteConfig as { rewrites?: unknown }).rewrites ?? {}
  if (typeof rw !== 'object' || rw === null || Array.isArray(rw))
    failConfig('rewrites is not a plain object (a function is not supported)')
  const fromUrl = new Map<string, string>()
  const rewrittenAway = new Set<string>()
  for (const [from, to] of Object.entries(rw as Record<string, unknown>)) {
    if (typeof to !== 'string' || GLOB.test(from) || GLOB.test(to) || from.includes(':') || to.includes(':'))
      failConfig(`rewrite "${from}" has a shape the roadmap tree does not support (literal file to literal file)`)
    fromUrl.set(to, from)
    if (from !== to) rewrittenAway.add(from)
  }
  return {
    excluded: (p) => literal.includes(p) || prefixes.some((x) => p.startsWith(x)),
    fromUrl,
    rewrittenAway,
  }
}

let rules: PathRules | null = null

// ---- Progress counts ----

function count(tasks: Task[], sized: boolean): Count {
  const bySize = { S: { done: 0, total: 0 }, M: { done: 0, total: 0 }, L: { done: 0, total: 0 } }
  let done = 0
  let total = 0
  let wDone = 0
  let wTotal = 0
  for (const t of tasks) {
    if (t.status === 'retired') continue
    total++
    if (t.status === 'done') done++
    if (!sized) continue
    // The parser has refused every other size in a sized phase.
    const s = t.size as Size
    bySize[s].total++
    wTotal += WEIGHTS[s]
    if (t.status === 'done') {
      bySize[s].done++
      wDone += WEIGHTS[s]
    }
  }
  return {
    done,
    total,
    pct: percent(done, total),
    pctText: percentText(done, total),
    sized,
    bySize,
    wDone,
    wTotal,
    wPct: percent(wDone, wTotal),
    wPctText: percentText(wDone, wTotal),
  }
}

// Returns the href to keep, or null when the link is to be reduced to its text.
function checkLink(target: string, file: string, line: number): string | null {
  if (!target.startsWith('/') || target.startsWith('//')) return null
  const slash = target.indexOf('/')
  if (target.slice(0, slash).includes(':')) return null
  const hash = target.indexOf('#')
  const p = hash >= 0 ? target.slice(0, hash) : target
  if (p.includes('?')) fail(file, line, `link "${target}": a query string ("?") is not allowed`)
  if (!/^[A-Za-z0-9/_.-]*$/.test(p)) fail(file, line, `link "${target}": unexpected character in the path`)
  const segs = p.slice(1).split('/')
  const last = segs[segs.length - 1]
  if (segs.slice(0, -1).some((s) => s === '' || s === '.' || s === '..') || last === '.' || last === '..')
    fail(file, line, `link "${target}": empty, "." or ".." path segment`)
  // A file extension is a final dot followed by letters and digits only (.md, .html, .png); a page name such as
  // "1.2-keycloak" has none.
  if (/\.[A-Za-z0-9]+$/.test(last)) fail(file, line, `link "${target}": a file extension is not allowed (write the page path)`)
  const out = p.endsWith('/') ? `${p.slice(1)}index.md` : `${p.slice(1)}.md`
  rules ??= pathRules()
  let source = rules.fromUrl.get(out)
  if (source === undefined) {
    if (rules.rewrittenAway.has(out)) fail(file, line, `link "${target}": that page is published under another path`)
    source = out
  }
  const abs = path.join(docsDir, source)
  if (!abs.startsWith(docsDir + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile())
    fail(file, line, `link "${target}": no page docs/${source}`)
  if (rules.excluded(source)) fail(file, line, `link "${target}": docs/${source} is not published (srcExclude)`)
  return target
}

// ---- Task text to typed segments; no Markdown rendering ----

function stripEmphasis(s: string): string {
  return s
    .replace(/\*\*|__/g, '')
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?![\w_])/g, '$1$2')
}

function unescape(s: string): string {
  return s.replace(/\\([!-/:-@[-`{-~])/g, '$1')
}

function inlineText(s: string): string {
  // Link text: code spans lose their backticks, emphasis markers go.
  return unescape(stripEmphasis(s.replace(/(`+)([\s\S]*?)\1/g, (_m, _t, c: string) => c)))
}

function segments(src: string, file: string, line: number): Segment[] {
  const out: Segment[] = []
  let text = ''
  const flush = () => {
    if (text) out.push({ k: 'text', v: unescape(stripEmphasis(text)) })
    text = ''
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && i + 1 < src.length) {
      text += src.slice(i, i + 2)
      i += 2
      continue
    }
    if (c === '`') {
      let n = 0
      while (src[i + n] === '`') n++
      const ticks = '`'.repeat(n)
      let close = -1
      for (let j = src.indexOf(ticks, i + n); j >= 0; j = src.indexOf(ticks, j + 1)) {
        if (src[j - 1] !== '`' && src[j + n] !== '`') {
          close = j
          break
        }
      }
      if (close < 0) {
        text += ticks
        i += n
        continue
      }
      flush()
      let v = src.slice(i + n, close)
      if (v.length > 1 && v.startsWith(' ') && v.endsWith(' ') && v.trim() !== '') v = v.slice(1, -1)
      out.push({ k: 'code', v })
      i = close + n
      continue
    }
    if (c === '[') {
      const m = /^\[((?:`[^`]*`|\\.|[^\]\\`])*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/.exec(src.slice(i))
      if (m) {
        flush()
        const label = inlineText(m[1])
        const href = checkLink(m[2], file, line)
        out.push(href === null ? { k: 'text', v: label } : { k: 'link', v: label, href })
        i += m[0].length
        continue
      }
    }
    text += c
    i++
  }
  flush()
  // Merge neighbouring text segments (a reduced link next to text).
  return out.reduce<Segment[]>((acc, s) => {
    const prev = acc[acc.length - 1]
    if (s.k === 'text' && prev?.k === 'text') prev.v += s.v
    else acc.push(s)
    return acc
  }, [])
}

// ---- index.md: the Milestones table ----

interface Milestone {
  id: string
  name: string
  line: number
}

function readFile(file: string): string[] {
  const abs = path.join(here, file)
  if (!fs.existsSync(abs)) fail(file, null, 'file is missing')
  return fs.readFileSync(abs, 'utf8').split(/\r?\n/)
}

function parseIndex(): Map<string, Milestone> {
  const lines = readFile(INDEX_FILE)
  const bl = blocks(lines)
  const h = bl.findIndex((b) => b.kind === 'heading' && b.level === 2 && b.text === 'Milestones')
  if (h < 0) fail(INDEX_FILE, null, 'no "## Milestones" heading')
  const next = bl[h + 1]
  if (!next || next.kind !== 'table')
    fail(INDEX_FILE, (bl[h] as { line: number }).line, 'no table under "## Milestones" before the next heading')
  const t = next.table
  const col = (name: string) => {
    const k = t.header.indexOf(name)
    if (k < 0) fail(INDEX_FILE, t.line, `the Milestones table has no "${name}" column`)
    return k
  }
  const cName = col('Milestone')
  const cPhase = col('Phase')
  const bySlug = new Map<string, Milestone>()
  for (const r of t.rows) {
    if (r.cells.length !== t.header.length)
      fail(INDEX_FILE, r.line, `row has ${r.cells.length} cells, the header ${t.header.length}`)
    const id = r.cells[0]
    if (!/^M\d+$/.test(id)) fail(INDEX_FILE, r.line, `milestone ID "${id}" is not M followed by a number`)
    const name = /^\*\*(.+)\*\*$/.exec(r.cells[cName])?.[1]
    if (!name) fail(INDEX_FILE, r.line, `milestone ${id} has no bold name`)
    const link = /^\[[^\]]*\]\(([^()\s]+)\)$/.exec(r.cells[cPhase])?.[1]
    if (!link) fail(INDEX_FILE, r.line, `milestone ${id}: the Phase cell is not a single link`)
    if (!PHASE_FILES.includes(`${link}.md`))
      fail(INDEX_FILE, r.line, `milestone ${id}: phase link "${link}" is not one of the seven phase pages`)
    if (bySlug.has(link)) fail(INDEX_FILE, r.line, `phase link "${link}" appears in two rows`)
    if ([...bySlug.values()].some((m) => m.id === id)) fail(INDEX_FILE, r.line, `milestone ID ${id} appears twice`)
    bySlug.set(link, { id, name, line: r.line })
  }
  for (const f of PHASE_FILES) {
    const slug = f.slice(0, -3)
    if (!bySlug.has(slug)) fail(INDEX_FILE, t.line, `no Milestones row links to ${slug}`)
  }
  return bySlug
}

// ---- A phase page ----

// Two rules over every line of a phase page, run before any table is read (so a prefixed first row is reported by
// its own rule, not as a table without rows). They are not part of blocks(): index.md holds a code fence.
// - No code fence: a line whose first non-space characters are three or more backticks or tildes, whether it opens,
//   closes or is prose. A fence hides the epics after it; a phase page uses inline code only.
// - No prefixed task row: a line with a cell holding a task ID ("| N.M.K |", "~~" allowed around the ID) whose first
//   non-space character is not "|" ("> | 1.1.1 |", "- | 1.1.1 |"). Such a line is not part of the table above it.
// Known gap, recorded in the plan: a last row with both a prefix and no leading pipe ("> 1.1.9 | … |") is caught by
// neither rule and leaves the table silently; it takes two typos on one line.
function lineRules(file: string, lines: string[]) {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*(`{3,}|~{3,})/.test(l))
      fail(file, i + 1, 'a code fence (a line starting with three backticks or three tildes); phase pages use inline code only')
    if (!/^\s*\|/.test(l) && /\|\s*(~~)?\s*\d+\.\d+\.\d+\s*(~~)?\s*\|/.test(l))
      fail(file, i + 1, 'a task row with something before its leading "|"; a table row must start with "|"')
  }
}

function parsePhase(file: string, milestone: Milestone): Phase {
  const n = Number(/^phase-(\d+)-/.exec(file)![1])
  const lines = readFile(file)
  lineRules(file, lines)
  const bl = blocks(lines)

  const titleBlock = bl.find((b) => b.kind === 'heading' && b.level === 1)
  if (!titleBlock || titleBlock.kind !== 'heading') fail(file, null, 'no "# Phase N: Title" heading')
  const tm = /^Phase (\d+): (.+)$/.exec(titleBlock.text)
  if (!tm) fail(file, titleBlock.line, `title "${titleBlock.text}" is not "Phase N: Title"`)
  if (Number(tm[1]) !== n) fail(file, titleBlock.line, `title says phase ${tm[1]}, the file name phase ${n}`)

  const ml = lines.findIndex((l) => /^\*\*Milestone M\d+/.test(l))
  if (ml < 0) fail(file, null, 'no milestone line ("**Milestone MN …")')
  // Only this one line is read: a line wrapped in the editor would cut the status short without an error.
  if (!/\*\*\s*$/.test(lines[ml]))
    fail(file, ml + 1, 'milestone line does not end with "**" (it must be a single line; a wrapped line would cut the status short)')
  const mid = /^\*\*Milestone (M\d+)/.exec(lines[ml])![1]
  if (mid !== milestone.id)
    fail(file, ml + 1, `milestone line names ${mid}, the Milestones table of index.md ${milestone.id}`)
  const statusSeg = lines[ml]
    .replace(/\*\*\s*$/, '')
    .split(' · ')
    .map((s) => s.trim())
    .find((s) => s.startsWith('Status:'))
  if (!statusSeg) fail(file, ml + 1, 'milestone line has no "Status:" segment')
  const status = statusSeg.slice('Status:'.length).trim()
  if (!status) fail(file, ml + 1, 'milestone line has an empty "Status:" segment')

  const epics = parseEpics(file, n, lines, bl)
  return {
    n,
    slug: file.slice(0, -3),
    title: tm[2],
    milestoneId: milestone.id,
    milestoneName: milestone.name,
    status,
    open: false,
    epics,
    ...count(
      epics.flatMap((e) => e.tasks),
      n !== 0,
    ),
  }
}

// The standalone follow-ups share Phase 2's ID space and task format, but have their own counts.
function parseEpics(file: string, n: number, lines: string[], bl: Block[]): Epic[] {
  const consumed = new Set<number>() // line numbers of rows read as tasks
  const epics: Epic[] = []
  const ids = new Set<string>()
  let label = ''
  for (let b = 0; b < bl.length; b++) {
    const blk = bl[b]
    if (blk.kind !== 'heading') continue
    if (blk.level === 2) {
      const priority = file === STANDALONE_UI_FILE && blk.text.endsWith(' priority')
      label = blk.text.startsWith('Track') || priority ? blk.text : ''
      continue
    }
    if (blk.level !== 3) continue
    const em = /^(\d+)\.(\d+) (.+?)(?: \{#([\w-]+)\})?$/.exec(blk.text)
    if (!em) continue
    const epicId = `${em[1]}.${em[2]}`
    if (Number(em[1]) !== n) fail(file, blk.line, `epic ${epicId} is numbered for phase ${em[1]}, on the page of phase ${n}`)
    if (epics.some((e) => e.id === epicId)) fail(file, blk.line, `epic number ${epicId} appears twice`)
    const nextBlk = bl[b + 1]
    if (!nextBlk || nextBlk.kind !== 'table') fail(file, blk.line, `epic ${epicId} has no task table before the next heading`)
    const t = nextBlk.table
    const col = (name: string, required: boolean) => {
      const k = t.header.indexOf(name)
      if (k < 0 && required) fail(file, t.line, `the task table of epic ${epicId} has no "${name}" column`)
      return k
    }
    const cId = col('ID', true)
    const cTask = col('Task', true)
    const cStatus = col('Status', true)
    const cSize = col('Size', false)
    // Phase 0 has no sizes; every task table of phases 1 to 6 has a Size column, so no epic drops out of the
    // weighted totals because its header was renamed.
    if (n === 0 && cSize >= 0) fail(file, t.line, `the task table of epic ${epicId} has a "Size" column; phase 0 has no sizes`)
    if (n !== 0 && cSize < 0)
      fail(file, t.line, `the task table of epic ${epicId} has no "Size" column (every task table of phases 1 to 6 needs one)`)
    if (t.rows.length === 0) fail(file, t.line, `the task table of epic ${epicId} has no rows`)
    const tasks: Task[] = []
    for (const r of t.rows) {
      if (r.cells.length !== t.header.length)
        fail(file, r.line, `row has ${r.cells.length} cells, the header ${t.header.length}`)
      const rawId = r.cells[cId]
      const retired = /^~~.*~~$/.test(rawId)
      if (!retired && r.cells.some((c) => c.includes('~~')))
        fail(file, r.line, `"~~" in a row whose ID cell is not struck through (a retired task strikes out its ID)`)
      const id = retired ? rawId.slice(2, -2).trim() : rawId
      if (!new RegExp(`^${em[1]}\\.${em[2]}\\.\\d+$`).test(id))
        fail(file, r.line, `task ID "${id}" is not ${epicId}.K under epic ${epicId}`)
      if (ids.has(id)) fail(file, r.line, `task ID ${id} appears twice`)
      ids.add(id)
      consumed.add(r.line)
      let st: Task['status']
      if (retired) st = 'retired'
      else if (r.cells[cStatus] === '✅') st = 'done'
      else if (r.cells[cStatus] === '☐') st = 'open'
      else fail(file, r.line, `status of ${id} is "${r.cells[cStatus]}"; only ✅ or ☐ (or a retired row)`)
      const strip = (s: string) => (retired ? s.replace(/~~/g, '') : s)
      const size = cSize >= 0 ? strip(r.cells[cSize]) : ''
      // A retired row's size is not checked: it is in no count.
      if (cSize >= 0 && !retired && !(SIZES as string[]).includes(size))
        fail(file, r.line, `size of ${id} is "${size}"; only S, M or L`)
      tasks.push({
        id,
        size,
        status: st,
        text: segments(strip(r.cells[cTask]), file, r.line),
      })
    }
    epics.push({ id: epicId, title: em[3], anchor: em[4], label, open: false, tasks, ...count(tasks, n !== 0) })
  }
  if (epics.length === 0) fail(file, null, 'no epic ("### N.M Title") on the page')

  // Any line outside code fences whose first cell (optional leading pipe, "~~" stripped) is a task ID but that was
  // not read as a task: a row after a non-task table, a row cut off from its table by a blank line, or a row that
  // lost its leading pipe (a table ends at the first line that does not start with "|").
  let fence = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      fence = !fence
      continue
    }
    if (fence || consumed.has(i + 1)) continue
    const first = splitRow(lines[i])[0]
    if (/^\d+\.\d+\.\d+$/.test(first.replace(/~~/g, '').trim()))
      fail(
        file,
        i + 1,
        `row "${first}" looks like a task but is not in an epic's task table (a table ends at a blank line or at a row without its leading "|")`,
      )
  }

  return epics
}

function parseStandaloneUI(phases: Phase[]): Track {
  const file = STANDALONE_UI_FILE
  const lines = readFile(file)
  lineRules(file, lines)
  const epics = parseEpics(file, 2, lines, blocks(lines))
  const sharedIds = new Set(phases.flatMap((p) => p.epics.map((e) => e.id)))
  const anchors = new Set<string>()
  for (const e of epics) {
    if (sharedIds.has(e.id)) fail(file, null, `epic ${e.id} already belongs to a shared milestone`)
    if (!e.anchor || anchors.has(e.anchor)) fail(file, null, `epic ${e.id} needs a unique batch anchor`)
    anchors.add(e.anchor)
  }
  const next = epics.find((e) => e.done < e.total)
  if (next) next.open = true
  return {
    slug: file.slice(0, -3),
    open: false,
    epics,
    ...count(epics.flatMap((e) => e.tasks), true),
  }
}

export default defineLoader({
  // Paths relative to this file; the dev server reloads when one changes. A missing file is caught in load().
  watch: [INDEX_FILE, ...PHASE_FILES, STANDALONE_UI_FILE].map((f) => `./${f}`),
  load(): Data {
    for (const f of fs.readdirSync(here)) {
      if (/^phase-.*\.md$/.test(f) && !PHASE_FILES.includes(f))
        fail(f, null, 'unknown phase page; the roadmap tree knows only the seven listed in roadmap.data.mts')
    }
    for (const f of [INDEX_FILE, ...PHASE_FILES]) if (!fs.existsSync(path.join(here, f))) fail(f, null, 'file is missing')
    rules = null
    const milestones = parseIndex()
    const phases = PHASE_FILES.map((f) => parsePhase(f, milestones.get(f.slice(0, -3))!))
    const nums = phases.map((p) => p.n).join(',')
    if (phases.length !== 7 || nums !== '0,1,2,3,4,5,6') fail(INDEX_FILE, null, `phases found: ${nums}; expected 0 to 6`)
    // Open on load: the first epic, in phase order, with an unfinished task, and its phase. The progress page calls
    // that phase the "first unfinished phase".
    let firstUnfinished: number | null = null
    outer: for (const p of phases) {
      for (const e of p.epics) {
        if (e.tasks.some((t) => t.status === 'open')) {
          e.open = true
          p.open = true
          firstUnfinished = p.n
          break outer
        }
      }
    }
    const tasksOf = (ps: Phase[]) => ps.flatMap((p) => p.epics.flatMap((e) => e.tasks))
    const all = count(tasksOf(phases), false)
    return {
      phases,
      standaloneUI: parseStandaloneUI(phases),
      done: all.done,
      total: all.total,
      weights: { ...WEIGHTS },
      all,
      sizedPhases: count(
        tasksOf(phases.filter((p) => p.n !== 0)),
        true,
      ),
      firstUnfinished,
    }
  },
})

<script setup lang="ts">
// Roadmap progress (task 1.8.5). The data, the size weights and every percentage come from roadmap.data.mts at build
// time; every string is drawn by interpolation only (no v-html), so Vue escapes it and never compiles it. The page
// places each part under its own Markdown heading.
import { withBase } from 'vitepress'
import { data, type Count, type Epic } from './roadmap.data.mts'

defineProps<{ part: 'summary' | 'phases' | 'epics' | 'weights' | 'standalone' }>()

const sizes = Object.keys(data.weights) as (keyof typeof data.weights)[]
const weightsText = sizes.map((s) => `${s} = ${data.weights[s]}`).join(', ')
const first = data.phases.find((p) => p.n === data.firstUnfinished) ?? null

function tasksText(c: Count): string {
  return `${c.done} of ${c.total} (${c.pctText})`
}

function weightText(c: Count): string {
  return c.sized ? `${c.wDone} of ${c.wTotal} (${c.wPctText})` : 'no sizes'
}

// Open (not done, not retired) tasks by size: "3 S, 5 M, 1 L"; "none" when all are done.
function openText(c: Count): string {
  if (!c.sized) return 'no sizes'
  const parts = sizes.map((s) => [c.bySize[s].total - c.bySize[s].done, s] as const).filter(([k]) => k > 0)
  return parts.length ? parts.map(([k, s]) => `${k} ${s}`).join(', ') : 'none'
}

// Group epics under the same track or priority heading.
function groups(epics: Epic[]) {
  const out: { label: string; epics: Epic[] }[] = []
  for (const e of epics) {
    const last = out[out.length - 1]
    if (last && last.label === e.label) last.epics.push(e)
    else out.push({ label: e.label, epics: [e] })
  }
  return out
}
</script>

<template>
  <span v-if="part === 'weights'" class="rp-weights">{{ weightsText }}</span>

  <table v-else-if="part === 'summary'" class="rp rp-summary">
    <thead>
      <tr>
        <th scope="col">Measure</th>
        <th scope="col">Done</th>
        <th scope="col">%</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <th scope="row">Phases 0–6, by tasks</th>
        <td class="rp-num">{{ data.all.done }} of {{ data.all.total }}</td>
        <td class="rp-num">{{ data.all.pctText }}</td>
      </tr>
      <tr>
        <th scope="row">Phases 1–6, by tasks</th>
        <td class="rp-num">{{ data.sizedPhases.done }} of {{ data.sizedPhases.total }}</td>
        <td class="rp-num">{{ data.sizedPhases.pctText }}</td>
      </tr>
      <tr>
        <th scope="row">Phases 1–6, by weight</th>
        <td class="rp-num">{{ data.sizedPhases.wDone }} of {{ data.sizedPhases.wTotal }}</td>
        <td class="rp-num">{{ data.sizedPhases.wPctText }}</td>
      </tr>
      <template v-if="first">
        <tr>
          <th scope="row">First unfinished phase, phase {{ first.n }} ({{ first.title }}), by tasks</th>
          <td class="rp-num">{{ first.done }} of {{ first.total }}</td>
          <td class="rp-num">{{ first.pctText }}</td>
        </tr>
        <tr>
          <th scope="row">First unfinished phase, phase {{ first.n }} ({{ first.title }}), by weight</th>
          <template v-if="first.sized">
            <td class="rp-num">{{ first.wDone }} of {{ first.wTotal }}</td>
            <td class="rp-num">{{ first.wPctText }}</td>
          </template>
          <td v-else colspan="2">no sizes</td>
        </tr>
      </template>
      <tr v-else>
        <th scope="row">First unfinished phase</th>
        <td colspan="2">none: every task is done</td>
      </tr>
    </tbody>
  </table>

  <table v-else-if="part === 'phases'" class="rp rp-phases">
    <thead>
      <tr>
        <th scope="col">Phase and milestone</th>
        <th scope="col">Status</th>
        <th scope="col">Tasks done</th>
        <th scope="col">Weighted done</th>
        <th scope="col">Open tasks by size</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="p in data.phases" :key="p.slug">
        <th scope="row">
          <a class="rp-phase-link" :href="withBase(`/roadmap/${p.slug}`)">Phase {{ p.n }}</a>{{ ' ' }}<span class="rp-ms">{{ p.milestoneId }} {{ p.milestoneName }}</span>
        </th>
        <td>{{ p.status }}</td>
        <td class="rp-num">
          <span v-if="p.pct !== null" class="rp-bar" aria-hidden="true"><span :style="{ width: `${p.pct}%` }"></span></span>{{ tasksText(p) }}
        </td>
        <td class="rp-num">{{ weightText(p) }}</td>
        <td>{{ openText(p) }}</td>
      </tr>
    </tbody>
    <tbody class="rp-totals">
      <tr>
        <th scope="row" colspan="2">Phases 0–6</th>
        <td class="rp-num">
          <span v-if="data.all.pct !== null" class="rp-bar" aria-hidden="true"><span :style="{ width: `${data.all.pct}%` }"></span></span>{{ tasksText(data.all) }}
        </td>
        <td>see below</td>
        <td>see below</td>
      </tr>
      <tr>
        <th scope="row" colspan="2">Phases 1–6</th>
        <td class="rp-num">
          <span v-if="data.sizedPhases.pct !== null" class="rp-bar" aria-hidden="true"><span :style="{ width: `${data.sizedPhases.pct}%` }"></span></span>{{ tasksText(data.sizedPhases) }}
        </td>
        <td class="rp-num">{{ weightText(data.sizedPhases) }}</td>
        <td>{{ openText(data.sizedPhases) }}</td>
      </tr>
    </tbody>
  </table>

  <div v-else-if="part === 'epics' || part === 'standalone'" class="rp-epics">
    <template v-for="p in part === 'standalone' ? [data.standaloneUI] : data.phases" :key="p.slug">
      <h3 v-if="'n' in p && 'title' in p" :id="`epics-phase-${p.n}`">Phase {{ p.n }}: {{ p.title }}</h3>
      <table class="rp rp-epic-table">
        <thead>
          <tr>
            <th scope="col">Epic</th>
            <th scope="col">Tasks done</th>
            <th scope="col">Weighted done</th>
            <th scope="col">Open tasks by size</th>
          </tr>
        </thead>
        <tbody v-for="g in groups(p.epics)" :key="g.epics[0].id">
          <tr v-if="g.label" class="rp-label">
            <th scope="rowgroup" colspan="4">{{ g.label }}</th>
          </tr>
          <tr v-for="e in g.epics" :key="e.id">
            <th scope="row">
              <a v-if="e.anchor" :href="withBase(`/roadmap/${p.slug}#${e.anchor}`)">{{ e.id }} {{ e.title }}</a>
              <template v-else>{{ e.id }} {{ e.title }}</template>
            </th>
            <td class="rp-num">
              <span v-if="e.pct !== null" class="rp-bar" aria-hidden="true"><span :style="{ width: `${e.pct}%` }"></span></span>{{ tasksText(e) }}
            </td>
            <td class="rp-num">{{ weightText(e) }}</td>
            <td>{{ openText(e) }}</td>
          </tr>
        </tbody>
        <tbody v-if="part === 'standalone'" class="rp-totals">
          <tr>
            <th scope="row">Standalone UI</th>
            <td class="rp-num">{{ tasksText(p) }}</td>
            <td class="rp-num">{{ weightText(p) }}</td>
            <td>{{ openText(p) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
/* Light and dark come from VitePress's theme variables only. VitePress's own table style (.vp-doc table) makes each
   table scroll sideways inside its own box on a narrow screen. */
.rp th[scope='row'] {
  font-weight: 500;
  text-align: left;
  color: var(--vp-c-text-1);
}
.rp-phase-link {
  white-space: nowrap;
}
.rp-ms {
  display: block;
  font-weight: 400;
  color: var(--vp-c-text-2);
}
.rp-num {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.rp-totals th,
.rp-totals td {
  font-weight: 600;
}
.rp-label th {
  font-weight: 600;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
}
.rp-bar {
  display: inline-block;
  width: 3em;
  height: 0.55em;
  margin-right: 0.5em;
  vertical-align: middle;
  border-radius: 3px;
  background: var(--vp-c-default-soft);
  overflow: hidden;
}
.rp-bar > span {
  display: block;
  height: 100%;
  background: var(--vp-c-brand-1);
}
.rp-epics h3 {
  margin-top: 24px;
}
</style>

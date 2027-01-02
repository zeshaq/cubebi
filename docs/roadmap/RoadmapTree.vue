<script setup lang="ts">
// The roadmap as a tree (task 1.8.4). The data comes from roadmap.data.mts at build time; every string is drawn by
// interpolation only (no v-html), so Vue escapes it and never compiles it.
import { onMounted, reactive, ref } from 'vue'
import { withBase } from 'vitepress'
import { data, type Epic } from './roadmap.data.mts'

const sections = [
  ...data.phases.map((p) => ({
    ...p,
    name: `Phase ${p.n}: ${p.title}`,
    milestone: `${p.milestoneId} ${p.milestoneName}`,
    link: `Phase ${p.n} page: ${p.title}`,
  })),
  { ...data.standaloneUI, name: 'Standalone UI', milestone: '', status: '', link: 'Standalone UI roadmap' },
]

// One entry per <details>: a page slug or "e<N.M>" for an epic. Each element's own toggle event keeps its
// entry current, so a click is never undone by a bound value; the two buttons set every entry.
const open = reactive<Record<string, boolean>>({})
for (const p of sections) {
  open[p.slug] = p.open
  for (const e of p.epics) open[`e${e.id}`] = e.open
}

function onToggle(key: string, ev: Event) {
  open[key] = (ev.target as HTMLDetailsElement).open
}

function setAll(value: boolean) {
  for (const key of Object.keys(open)) open[key] = value
}

// The buttons need JavaScript, so they exist only after mount: a page read without it shows no dead buttons.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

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

const marks: Record<string, string> = { done: '✅', open: '☐', retired: '' }
const words: Record<string, string> = { done: 'done', open: 'not done', retired: 'retired' }
</script>

<template>
  <div class="rt">
    <p class="rt-total">
      {{ data.done }} of {{ data.total }} tasks complete across {{ data.phases.length }} shared phases.
      {{ data.standaloneUI.done }} of {{ data.standaloneUI.total }} tasks complete in the standalone UI plan.
    </p>
    <div v-if="mounted" class="rt-buttons">
      <button type="button" @click="setAll(true)">Expand all</button>
      <button type="button" @click="setAll(false)">Collapse all</button>
    </div>
    <details
      v-for="p in sections"
      :key="p.slug"
      class="rt-phase"
      :open="open[p.slug]"
      @toggle="onToggle(p.slug, $event)"
    >
      <summary>
        <template v-if="p.milestone">
          <span class="rt-ms">{{ p.milestone }}</span>
          <span class="rt-sep"> · </span>
        </template>
        <span class="rt-name">{{ p.name }}</span>
        <span class="rt-sep"> · </span>
        <span class="rt-count">{{ p.done }} of {{ p.total }} tasks done</span>
        <template v-if="p.status">
          <span class="rt-sep"> · </span>
          <span class="rt-status">{{ p.status }}</span>
        </template>
      </summary>
      <div class="rt-body">
        <p class="rt-link">
          <a :href="withBase(`/roadmap/${p.slug}`)">{{ p.link }}</a>
        </p>
        <div
          v-for="g in groups(p.epics)"
          :key="g.epics[0].id"
          :class="g.label ? 'rt-track' : 'rt-group'"
          :role="g.label ? 'group' : undefined"
          :aria-label="g.label || undefined"
        >
          <p v-if="g.label" class="rt-track-label">{{ g.label }}</p>
          <details
            v-for="e in g.epics"
            :key="e.id"
            class="rt-epic"
            :open="open[`e${e.id}`]"
            @toggle="onToggle(`e${e.id}`, $event)"
          >
            <summary>
              <span class="rt-name">{{ e.id }} {{ e.title }}</span>
              <span class="rt-sep"> · </span>
              <span class="rt-count">{{ e.done }} of {{ e.total }} done</span>
            </summary>
            <ul class="rt-tasks">
              <li v-for="t in e.tasks" :key="t.id" :class="['rt-task', `rt-${t.status}`]">
                <span class="rt-id">{{ t.id }}</span>
                <span v-if="t.size" class="rt-size"><span class="rt-sr">size </span>{{ t.size }}</span>
                <span class="rt-mark">
                  <span v-if="marks[t.status]" aria-hidden="true">{{ marks[t.status] }}</span>
                  <span :class="t.status === 'retired' ? 'rt-retired-word' : 'rt-sr'">{{ words[t.status] }}</span>
                </span>
                <span class="rt-text">
                  <template v-for="(s, i) in t.text" :key="i">
                    <code v-if="s.k === 'code'">{{ s.v }}</code>
                    <a v-else-if="s.k === 'link'" :href="withBase(s.href)">{{ s.v }}</a>
                    <template v-else>{{ s.v }}</template>
                  </template>
                </span>
              </li>
            </ul>
          </details>
        </div>
      </div>
    </details>
    <p class="rt-backlog"><a :href="withBase('/roadmap/backlog')">Post-1.0 backlog</a></p>
  </div>
</template>

<style scoped>
/* Light and dark come from VitePress's theme variables only. */
.rt-total {
  color: var(--vp-c-text-2);
}
.rt-buttons {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.rt-buttons button {
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  padding: 2px 12px;
  font-size: 14px;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
}
.rt-buttons button:hover {
  border-color: var(--vp-c-brand-1);
}
.rt-buttons button:focus-visible,
.rt summary:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.rt details {
  margin: 0;
}
.rt summary {
  cursor: pointer;
  margin: 0;
  padding: 6px 8px;
  border-radius: 6px;
  line-height: 1.5;
}
.rt summary:hover {
  background: var(--vp-c-bg-soft);
}
.rt-phase {
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  margin: 10px 0 !important;
  padding: 4px 8px;
}
.rt-phase > summary {
  font-weight: 600;
}
.rt-phase > summary .rt-status,
.rt-phase > summary .rt-count {
  font-weight: 400;
  color: var(--vp-c-text-2);
}
.rt-body {
  padding: 0 0 8px 20px;
}
.rt .rt-link {
  margin: 4px 0 8px;
  font-size: 14px;
}
.rt-track {
  margin: 8px 0;
  padding-left: 10px;
  border-left: 3px solid var(--vp-c-divider);
}
.rt .rt-track-label {
  margin: 8px 0 4px;
  font-size: 14px;
  font-weight: 600;
  color: var(--vp-c-text-2);
}
.rt-epic > summary .rt-count {
  color: var(--vp-c-text-2);
}
.rt .rt-tasks {
  list-style: none;
  margin: 4px 0 8px;
  padding-left: 24px;
}
.rt .rt-task {
  margin: 4px 0;
  overflow-wrap: anywhere;
}
.rt-id {
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-2);
  margin-right: 6px;
}
.rt-size {
  display: inline-block;
  min-width: 1.6em;
  margin-right: 6px;
  padding: 0 4px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  font-size: 12px;
  text-align: center;
  color: var(--vp-c-text-2);
}
.rt-mark {
  margin-right: 6px;
}
.rt-retired .rt-id,
.rt-retired .rt-text {
  text-decoration: line-through;
  color: var(--vp-c-text-3);
}
.rt-retired-word {
  font-size: 12px;
  color: var(--vp-c-text-2);
}
.rt-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.rt .rt-backlog {
  margin-top: 16px;
}
</style>

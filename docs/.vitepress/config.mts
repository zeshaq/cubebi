import { defineConfig } from 'vitepress'

const findings = [
  ['01-charts-dashboards', '01 · Charts & dashboards'],
  ['02-explore-analyze', '02 · Workbooks, chat, alerts, content'],
  ['03-data-modeling', '03 · Data modeling'],
  ['04-preaggs-recipes', '04 · Pre-aggregations & recipes'],
  ['05-connect-deploy', '05 · Data sources & deployment'],
  ['06-admin-ai-ops', '06 · Admin: AI, monitoring, users'],
  ['07-embedding-cloud-apis', '07 · Embedding & Cloud APIs'],
  ['08-core-apis-integrations', '08 · Core APIs & integrations'],
]

export default defineConfig({
  title: 'CubeBI',
  description: 'Self-hosted BI platform on Cube Core',
  lang: 'en-US',
  cleanUrls: true,
  lastUpdated: true,
  // Local copy of Cube's docs: reference only, never published.
  srcExclude: ['cloud-vs-core/source/**', 'README.md'],
  rewrites: { 'cloud-vs-core/README.md': 'cloud-vs-core/index.md' },
  markdown: {
    // Research pages quote templates like {{userId}}: render them as plain text, not Vue.
    config(md) {
      md.core.ruler.push('raw_research_pages', (state) => {
        if (!String(state.env?.relativePath ?? '').startsWith('cloud-vs-core/')) return
        // Placeholders such as <name> are prose, not HTML: show them as text.
        for (const t of state.tokens) {
          if (t.type === 'html_block') t.type = 'text'
          for (const c of t.children ?? []) if (c.type === 'html_inline') c.type = 'text'
        }
        const open = new state.Token('html_block', '', 0)
        open.content = '<div v-pre>\n'
        const close = new state.Token('html_block', '', 0)
        close.content = '</div>\n'
        state.tokens.unshift(open)
        state.tokens.push(close)
      })
    },
  },
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Design', link: '/design/platform' },
      { text: 'Cloud vs Core', link: '/cloud-vs-core/' },
      { text: 'GitHub', link: 'https://github.com/zeshaq/cubebi' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Architecture', link: '/guide/architecture' },
          { text: 'Semantic model', link: '/guide/semantic-model' },
          { text: 'Repository layout', link: '/guide/repository' },
        ],
      },
      {
        text: 'Design',
        items: [{ text: 'Platform design (accepted)', link: '/design/platform' }],
      },
      {
        text: 'Research: Cloud vs Core',
        items: [
          { text: 'Overview & build plan', link: '/cloud-vs-core/' },
          ...findings.map(([f, t]) => ({ text: t, link: `/cloud-vs-core/findings/${f}` })),
        ],
      },
    ],
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    editLink: { pattern: 'https://github.com/zeshaq/cubebi/edit/main/docs/:path' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/zeshaq/cubebi' }],
  },
})

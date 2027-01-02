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

const phases = [
  ['phase-0-foundations', 'Phase 0 · Foundations ✅'],
  ['phase-1-identity-content', 'Phase 1 · Identity and content'],
  ['phase-2-dashboards', 'Phase 2 · Dashboards'],
  ['phase-3-ai-agent', 'Phase 3 · AI agent'],
  ['phase-4-scheduling-alerts', 'Phase 4 · Scheduling and alerts'],
  ['phase-5-ops-modeling-lakes', 'Phase 5 · Ops, modeling, data lakes'],
  ['phase-6-hardening-packaging', 'Phase 6 · Hardening and packaging'],
]

const adrs = [
  ['0001-cube-core-as-engine', '0001 Cube Core as the engine'],
  ['0002-isolation-on-shared-host', '0002 Isolation on the shared host'],
  ['0003-one-postgres-two-databases', '0003 One Postgres, two databases'],
  ['0004-server-side-cube-proxy', '0004 Server-side Cube proxy'],
  ['0005-web-stack', '0005 Web stack'],
  ['0006-views-as-public-surface', '0006 Views as the public surface'],
  ['0007-monorepo-layout', '0007 Monorepo layout'],
  ['0008-docs-site-and-deploys', '0008 Docs site and deploys'],
  ['0009-compose-single-host-single-org', '0009 Compose, one host, one org'],
  ['0010-keycloak-identity', '0010 Keycloak for identity'],
  ['0011-claude-api-self-hosted-agent', '0011 Claude API, self-hosted agent'],
  ['0012-query-log-via-logger-hook', '0012 Query log via logger hook'],
  ['0013-refresh-worker-and-sql-api', '0013 Refresh worker and SQL API'],
  ['0014-reproducible-builds', '0014 Reproducible builds'],
  ['0015-research-method-and-cube-docs', '0015 Research method and Cube docs'],
  ['0016-independent-review-gates', '0016 Independent review gates'],
  ['0017-orchestrator-builder-reviewer', '0017 Orchestrator, builders, reviewer'],
  ['0018-platform-service', '0018 Separate platform service'],
  ['0019-typescript-for-new-code', '0019 TypeScript for new code'],
  ['0020-versioned-migrations', '0020 Versioned migrations'],
  ['0021-caddy-single-entry', '0021 Caddy as the single entry'],
  ['0022-keycloak-behind-the-proxy', '0022 Keycloak behind the proxy'],
  ['0023-realm-as-versioned-scripts', '0023 The realm as versioned scripts'],
  ['0024-cube-configuration-in-an-image', '0024 Cube configuration in an image'],
  ['0025-sign-in-and-sessions', '0025 Sign-in and sessions'],
  ['0026-kimi-second-builder', '0026 Retired second builder'],
  ['0027-parallel-builders', '0027 Parallel builders'],
  ['0028-per-user-cube-tokens', '0028 A Cube token per person'],
  ['0029-sql-protocol-closed', '0029 SQL protocol closed'],
  ['0030-access-policies', '0030 Access policies'],
  ['0031-roles-and-permissions', '0031 Roles and permissions'],
  ['0032-audit-log', '0032 The audit log'],
  ['0033-ui-components', '0033 Our own interface parts'],
  ['0034-api-scopes-per-role', '0034 API scopes per role inside Cube'],
  ['0035-identity-provider-settings', '0035 The identity provider as settings'],
  ['0036-view-as', '0036 "View as" for admins'],
  ['0037-browser-driver-in-a-container', '0037 The browser driver'],
  ['0038-ops-read-role', '0038 A read role for bi_app'],
  ['0039-report-object', '0039 The report object'],
  ['0040-folders', '0040 Folders'],
  ['0041-content-permissions', '0041 Content permissions'],
  ['0042-nine-slots-and-building-ahead', '0042 Nine slots and building ahead'],
  ['0043-admin-directory', '0043 Read-only directory'],
  ['0050-dashboard-document', '0050 The dashboard document'],
  ['0051-english-client', '0051 English client text'],
  ['0053-charts', '0053 Chart types and options'],
  ['0056-content-files', '0056 Portable dashboards'],
  ['0059-workbooks', '0059 Workbooks'],
  ['0072-worker-queue', '0072 Worker and queue'],
  ['0073-inbox', '0073 The inbox'],
  ['0074-query-metrics', '0074 Query metrics'],
  ['0075-dashboard-history', '0075 Dashboard history'],
  ['0076-provider-client-authentication', '0076 Provider client authentication'],
  ['0077-ai-provider', '0077 One AI provider per installation'],
  ['0078-daily-alerts', '0078 Private daily report alerts'],
  ['0079-dashboard-deliveries', '0079 Personal dashboard links'],
  ['0080-report-answers', '0080 Private report answers'],
  ['0081-prompt-conditions', '0081 Conditional report prompts'],
  ['0082-dashboard-reminders', '0082 Dashboard Inbox reminders'],
  ['0083-recurring-questions', '0083 Recurring questions'],
  ['0084-dashboard-summaries', '0084 Private dashboard summaries'],
  ['0085-dashboard-attachments', '0085 Dashboard attachments'],
  ['0086-dashboard-inbox-readers', '0086 Dashboard links for named Inbox recipients'],
  ['0087-openai-evaluations', '0087 OpenAI and standalone Chat acceptance'],
]

export default defineConfig({
  title: 'CubeBI',
  description: 'Self-hosted BI platform on Cube Core',
  lang: 'en-US',
  cleanUrls: true,
  lastUpdated: process.env.CUBEBI_OFFLINE_DOCS !== '1',
  // Local copy of Cube's docs: reference only, never published. Plans and filed review reports stay in git but
  // are not published: they can describe weaknesses before they are fixed (docs/design/operating-model.md).
  srcExclude: ['cloud-vs-core/source/**', 'README.md', 'plans/**', 'history/reviews/**'],
  rewrites: { 'cloud-vs-core/README.md': 'cloud-vs-core/index.md' },
  markdown: {
    // Research pages quote templates like {{userId}}, code and placeholders: render them as plain text, not Vue.
    config(md) {
      const rawPrefixes = ['cloud-vs-core/']
      md.core.ruler.push('raw_research_pages', (state) => {
        const page = String(state.env?.relativePath ?? '')
        if (!rawPrefixes.some((p) => page.startsWith(p))) return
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
      { text: 'Roadmap', link: '/roadmap/' },
      { text: 'Design', link: '/design/platform' },
      {
        text: 'Records',
        items: [
          { text: 'Decisions', link: '/decisions/' },
          { text: 'Build log', link: '/history/build-log' },
          { text: 'Runbooks', link: '/runbooks/rebuild' },
          { text: 'Reference', link: '/reference/versions' },
        ],
      },
      { text: 'Cloud vs Core', link: '/cloud-vs-core/' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Build a dashboard', link: '/guide/dashboards' },
          { text: 'Workbooks', link: '/guide/workbooks' },
          { text: 'Report alerts', link: '/guide/report-alerts' },
          { text: 'AI and your data', link: '/guide/ai-and-your-data' },
          { text: 'Chat and history', link: '/guide/chat-history' },
          { text: 'Conversation context', link: '/guide/chat-context' },
          { text: 'AI usage', link: '/guide/ai-usage' },
          { text: 'AI check', link: '/guide/ai-check' },
          { text: 'Agent tools', link: '/guide/agent-tools' },
          { text: 'Agent configuration', link: '/guide/agent-config' },
          { text: 'Agent safety and usage', link: '/guide/agent-safety' },
          { text: 'Download a dashboard or report', link: '/guide/downloads' },
          { text: 'Query history', link: '/guide/query-history' },
          { text: 'Query performance', link: '/guide/query-performance' },
          { text: 'Schedules and worker', link: '/guide/jobs' },
          { text: 'Inbox', link: '/guide/inbox' },
          { text: 'Architecture', link: '/guide/architecture' },
          { text: 'Security', link: '/guide/security' },
          { text: 'Network isolation', link: '/guide/network-isolation' },
          { text: 'Dependency scanning', link: '/guide/dependency-policy' },
          { text: 'Known limitations', link: '/guide/limitations' },
          { text: 'Semantic model', link: '/guide/semantic-model' },
          { text: 'Demo users', link: '/guide/demo-users' },
          { text: 'View as', link: '/guide/view-as' },
          { text: 'Audit log', link: '/guide/audit-log' },
          { text: 'Developer guide', link: '/guide/developer' },
          { text: 'Parallel development', link: '/guide/parallel-development' },
          { text: 'Image upgrades', link: '/guide/image-upgrades' },
          { text: 'Releases and upgrades', link: '/guide/releases' },
          { text: 'Repository layout', link: '/guide/repository' },
          { text: 'How we work', link: '/guide/workflow' },
        ],
      },
      {
        text: 'Roadmap',
        items: [
          { text: 'Overview and milestones', link: '/roadmap/' },
          { text: 'Roadmap as a tree', link: '/roadmap/tree' },
          { text: 'Standalone PostgreSQL', link: '/roadmap/standalone' },
          { text: 'Standalone UI roadmap', link: '/roadmap/standalone-ui' },
          { text: 'Roadmap progress', link: '/roadmap/progress' },
          ...phases.map(([f, t]) => ({ text: t, link: `/roadmap/${f}` })),
          { text: 'Post-1.0 backlog', link: '/roadmap/backlog' },
        ],
      },
      {
        text: 'Design',
        items: [
          { text: 'Platform design (accepted)', link: '/design/platform' },
          { text: 'Threat model', link: '/design/threat-model' },
          { text: 'Operating model (accepted)', link: '/design/operating-model' },
          { text: 'Interface patterns (accepted)', link: '/design/ui-patterns' },
        ],
      },
      {
        text: 'Decisions',
        collapsed: true,
        items: [
          { text: 'All decision records', link: '/decisions/' },
          ...adrs.map(([f, t]) => ({ text: t, link: `/decisions/${f}` })),
        ],
      },
      {
        text: 'History',
        items: [
          { text: 'Build log', link: '/history/build-log' },
        ],
      },
      {
        text: 'Runbooks',
        items: [
          { text: 'Rebuild from scratch', link: '/runbooks/rebuild' },
          { text: 'Standalone PostgreSQL', link: '/runbooks/standalone' },
          { text: 'Standalone v1.0 assessment', link: '/runbooks/standalone-v1-assessment' },
          { text: 'Previous standalone assessment', link: '/runbooks/standalone-acceptance' },
          { text: 'Monitoring', link: '/runbooks/monitoring' },
          { text: 'Sizing', link: '/runbooks/sizing' },
          { text: 'Backup and restore', link: '/runbooks/backup-restore' },
          { text: 'Offline installation', link: '/runbooks/offline-bundle' },
          { text: 'DataMesh release', link: '/runbooks/datamesh-release' },
          { text: 'Upgrade and load tests', link: '/runbooks/version-upgrade' },
          { text: 'Service status', link: '/runbooks/service-status' },
          { text: 'People and access', link: '/runbooks/people-and-access' },
          { text: 'Directory federation', link: '/runbooks/directory-federation' },
          { text: 'Secret rotation', link: '/runbooks/secret-rotation' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Bill of materials', link: '/reference/versions' },
          { text: 'Configuration', link: '/reference/configuration' },
          { text: 'Test and tooling', link: '/reference/testing' },
          { text: 'Agent commands', link: '/reference/agent-commands' },
          { text: 'HTTP API', link: '/reference/http-api' },
          { text: 'Dashboard format', link: '/reference/dashboard-format' },
          { text: 'Charts', link: '/reference/charts/' },
        ],
      },
      {
        text: 'Research: Cloud vs Core',
        items: [
          { text: 'Overview', link: '/cloud-vs-core/' },
          { text: 'How the research was done', link: '/cloud-vs-core/method/' },
          { text: 'The agent brief', link: '/cloud-vs-core/method/agent-brief' },
          ...findings.map(([f, t]) => ({ text: t, link: `/cloud-vs-core/findings/${f}` })),
        ],
      },
    ],
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    editLink: { pattern: 'https://github.com/zeshaq/cubebi/edit/main/docs/:path' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/zeshaq/cubebi' }],
    // VitePress shows the footer only on pages without a sidebar, so it appears on the home page.
    footer: { message: 'Released under the Apache-2.0 licence.' },
  },
})

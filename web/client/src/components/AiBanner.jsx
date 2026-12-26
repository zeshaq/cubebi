import { aiProviderName } from './aiProvider.js';

export default function AiBanner({ aiProvider, rowLimit = 100 }) {
  return (
    <aside aria-label="AI notice" className="ai-banner small">
      <details>
        <summary>
          <strong>AI is on.</strong>{' '}{aiProviderName(aiProvider)} can receive your question and up to {rowLimit}{' '}
          {rowLimit === 1 ? 'row' : 'rows'} per query. Tools can return up to {16 * rowLimit} rows per question.
        </summary>
        <p>Chat can send recent history, model metadata, instructions, example queries, SQL and tool results.
          A question can use up to four model calls. A result can be sent again in later calls.</p>
        <p>Sharing dashboard context also sends titles, visible field names and current control values.
          Check the preview before sharing. The administrator’s AI check sends a fixed prompt and visible metadata.</p>
      </details>
    </aside>
  );
}

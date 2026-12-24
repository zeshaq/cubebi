function size(bytes) {
  return bytes < 1024 ? bytes + ' B' : +(bytes / 1024).toFixed(1) + ' KiB';
}

export default function ContextMeter({ context }) {
  if (!context || !Number.isFinite(context.maxBytes) || context.maxBytes <= 0) return null;
  const { usedBytes, maxBytes, omitted } = context;
  if (!Number.isFinite(usedBytes)) return null;
  return <div className="chat-context small muted">
    <meter min="0" max={maxBytes} value={usedBytes} aria-label="Conversation history for the next question" />
    <span>History for next question · {size(usedBytes)} of {size(maxBytes)}</span>
    {omitted > 0 && <span>{omitted} earlier {omitted === 1 ? 'message' : 'messages'} shortened or omitted</span>}
  </div>;
}

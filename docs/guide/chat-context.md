# Chat context

When a chat history is long, CubeBI compacts the history sent with a question.

## How compaction works

- The compacted history fits within 48 KiB of serialized recent text turns.
- Excerpts of older questions may be added, but only within that same 48 KiB budget.
- Old tool rows are never included in the compacted history.
- Compaction makes no extra model calls.

## Context meter

The context meter reports the history size in bytes and how many items were compacted. It does not show provider token estimates.

## Stored history

Compaction does not delete or change your stored history. The original history remains available.

If earlier details matter, repeat them in your next question or start a fresh chat.

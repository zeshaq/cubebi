# Chat and history

With the [AI overlay](/guide/ai-check) enabled, open **Chat** or the chat panel on a dashboard. The panel does not automatically include tiles or filter values. Name the view, measure and time period in your question. For example, ask “Which sales measures are available?”

Before sending, check that your organization permits sharing the question and results with Anthropic. Requests may include a [compacted text history](/guide/chat-context) of up to 48 KiB, guidance, catalogue metadata, SQL and up to 100 rows per query. Click **Stop** to interrupt a run. Completed calls and interrupted requests can incur charges.

All roles can ask about visible views. Developers and administrators can also ask for queries and preview tables and charts. Check the displayed series and source rows before using a chart. The preview chooses numeric values automatically. Chat cannot save a report or modify the dashboard.

The platform processes questions in order within each conversation. It allows up to four model calls per question. A [budget limit](/guide/ai-usage) can stop a question before the next call. Start a new chat if your role, groups or country change. Old answers are unavailable under a different access context.

## Stored conversations

Chat history is private to you. You can see and delete only your own chats.

## Delete chats

- Delete one chat to remove that conversation.
- Delete all chats to remove every chat belonging to you.

Both actions ask for confirmation before anything is deleted.

## Automatic cleanup

Administrators control automatic cleanup with `CUBEBI_AI_CHAT_RETENTION_DAYS`:

- Leave it empty to disable automatic cleanup.
- Set it to a whole number from `1` to `3650` to keep chats for that many days.

The platform cleans up daily. A chat is removed when its last message is older than the retention period. A chat with no messages uses its creation date instead.

Deleting a chat, or automatic cleanup, does not delete model billing records.

## View as

Chat history is not available in view as. Stop viewing as before opening your chat history.

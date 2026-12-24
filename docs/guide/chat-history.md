# Chat history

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

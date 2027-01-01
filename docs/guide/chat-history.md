# Chat and history

With the [AI overlay](/guide/ai-check) enabled, open **Chat** or the chat panel on a dashboard. The panel lets you review and share dashboard context. Name the view, measure and time period in your question. For example, ask “Which sales measures are available?”

Before sending, check that your organization permits sharing the question and results with the selected provider. Requests may include a [compacted text history](/guide/chat-context) of up to 48 KiB, guidance, catalogue metadata, SQL and up to the [configured number of rows](/guide/ai-and-your-data#row-limits) per query (100 by default). Click **Stop** to interrupt a run. Completed calls and interrupted requests can incur charges.

All roles can ask about visible views. Developers and administrators can also ask for queries and preview tables and charts. Check the displayed series and source rows before using a chart. The preview chooses numeric values automatically. Saving a report or changing a dashboard draft requires a separate confirmation.

For a relative period, Chat gives the model the current UTC date and time. For a named time zone, Chat asks the model to use the local calendar first. For example, “last 12 months” means the 12 complete calendar months before this one. For a calendar half-year, the first half starts on 1 January and stops before 1 July. The second half starts on 1 July and stops before 1 January of the next year. Specify exact dates and a time zone when your reporting calendar differs. When **Show SQL** is available, check the date filter before relying on the answer.

Name the breakdown you want. For example, “Show total sales for the North and South regions by month” requests one total per month across both regions. To compare them, ask for sales by month and region. Check that the table has one row per requested group and that the dates cover the intended period. A 24-month window grouped by quarter can include nine quarter labels if the first and last quarters are partial.

Each successful query can add a result table, even when it finds no rows. Ask for a chart explicitly if you want one. Some tables use filters that the chart editor cannot represent without adding a breakdown. In that case, keep the table and check the grouping before requesting a different chart. When an answer contains several tables, check that the figures use the intended scope and period. An empty result or a masked value does not establish a zero total. If a second table shows other groups after an empty result, check its filters. Figures from those groups cannot answer the original question.

The platform processes questions in order within each conversation. It allows up to four model calls per question. The first three can use tools. The fourth is reserved for a text answer based on the results already available. If a chart or comparison is missing, ask for it in a follow-up. A [budget limit](/guide/ai-usage) can stop a question before the next call. Start a new chat if your role, groups or country change. Old answers are unavailable under a different access context.

## Ask about a dashboard

Choose **Ask AI** on a dashboard. Expand the preview to check the titles and control values. The option to share titles, visible fields and current controls with the selected provider starts unchecked. Enable it to send the dashboard title, up to 40 readable chart titles with up to eight public fields per chart and up to 20 current controls with each question in the panel. Long values are shortened to 120 characters. Switching conversations resets sharing.

A filter value can identify a person or customer. Only share values you are allowed to send. The snapshot excludes tile rows and saved queries. The agent can still query data according to your role. The snapshot itself is temporary, but an answer may quote it and will remain in your history.

With sharing on, choose **Summarize dashboard** or select a tile and choose **Explain tile** or **Why did this change?** Review the draft question and comparison dates before sending. Query access depends on your role. Check the analysis against the original tile because saved calculations and filters may differ.

For a suggested filter, time grain or cross-filter, review the proposal and choose **Apply to this view** to preview it. The preview stays out of the saved dashboard and its URL. Choose **Reset chat view** to restore the previous view and its [print and download controls](/guide/downloads). Reloading or leaving the dashboard also drops the preview.

## Start with a question or skill

Pick a suggestion from a visible view to fill the question box. Edit it before sending. For a repeatable workflow, choose **Skill** or type its slash command, for example `/compare-periods Compare revenue in May and June 2026`. The menu lists the skills available to your session. Skills provide instructions and leave your permissions unchanged.

## Work with a query result

Developers and administrators can use the following actions on results with Semantic SQL.

- **Show SQL** displays the Semantic SQL. Cube compiles generated SQL on demand using your current access and model. The plan can differ from the original execution. Some statements cannot be converted and show only Semantic SQL.
- **Open in Explore** starts an editable query or opens the SQL editor. The handoff stays in browser memory, so reloading the link cannot restore the draft.
- **Save as report** lets you name and review a private report. Opening it runs the query again.
- **Add to dashboard** puts the saved report in an editable dashboard draft. You can save a private report in the same dialog. Publishing the draft and granting report access are separate steps. If the draft update fails after saving the report, the report remains available.

## Ask on a schedule

With [scheduled AI](/guide/jobs#schedule-a-question) enabled, eligible users can choose **Schedule question** on the full Chat page. Enter the entire question in the separate form. CubeBI keeps the latest answer in your private Inbox for up to a day. Deleting chats leaves the schedule in place. To stop it, choose **Inbox → Schedule question → Remove schedule**.

## Rate an answer

Choose thumbs up or down and enter a reason of up to 500 characters. Save to record the rating locally for evaluation. A later rating replaces the previous one. The reason is excluded from model requests. Deleting the chat removes the ratings.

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

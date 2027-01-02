# AI usage

Administrators can open **AI usage** to review recorded model use, the [row cap](/guide/ai-and-your-data#row-limits) and chat retention. The page groups calls by UTC calendar date and by the caller's subject. It includes the last 30 UTC calendar days, 50 rows per page. It does not show prompts, answers, query data or authentication tokens.

## AI status

The status at the top reports whether AI is enabled and which provider is configured.
Opening this page reads local settings without contacting a provider. **Retry status** repeats that read
if the settings are unavailable. Historical usage remains visible even when AI is disabled.
For a separate connection test, see [AI check](/guide/ai-check) and review the data and cost before running it.

## Reading the figures

Each row covers one subject on one UTC date. The daily boundary is midnight UTC, and the monthly boundary is the first day of a UTC calendar month.

| Field | Meaning |
|---|---|
| Date | The UTC date on which the call was recorded |
| Subject | The signed-in user's stable subject ID |
| Calls | The number of recorded model calls for that subject on that date |
| Input tokens | Uncached input tokens |
| Output tokens | Output tokens |
| Cache read tokens | Input tokens read from the prompt cache |
| Cache write tokens | Input tokens written to the prompt cache |
| Cache read share | Cache read tokens divided by input, cache read and cache write tokens combined, shown as a percentage. A dash means there were no input-side tokens to share |
| Cost | The estimated cost in USD for the calls with a known cost |
| Unknown | Calls with no known cost, including pending calls and unpriced models |
| Reserved | USD held against spending limits for those calls |
| Daily, Monthly, Invalid settings | Requests blocked before a model call, by reason |

## Spending limits

Set these optional limits in the AI overlay and recreate the platform service. If scheduled AI is enabled, recreate the worker with the same limits and overlays too. Each service reads the settings at startup.

| Setting | Default USD | Scope |
|---|---:|---|
| `CUBEBI_AI_LIMIT_USER_DAY_USD` | 2 | Per user per UTC day |
| `CUBEBI_AI_LIMIT_MONTH_USD` | 25 | All users per UTC calendar month |

Use a nonnegative decimal with up to nine whole digits and six fractional digits. Empty settings use defaults.
Zero blocks all calls. Invalid settings also block calls and produce a configuration warning.

CubeBI reserves part of the budget before each model request, including the connection check. For Anthropic,
it allows two attempts at Opus list prices. For OpenAI, it allows one attempt at the GPT-5.4 mini rate. For DeepSeek, it allows one attempt at [peak rates](/guide/agent-safety#model-calls).
It estimates one input token per payload byte plus 80 KiB for context and framing. The output
allowance per attempt is 4,096 tokens for the check and 16,000 for chat. A single question can involve several
requests. A large prompt can exceed the limit even at the start of the day.

Known cost replaces the reservation. When usage or pricing is missing the reservation remains for the
applicable periods. Calls that predate the spending feature have no reservation. The limits use estimated
costs and cannot guarantee a ceiling on the provider invoice. Review provider billing separately.

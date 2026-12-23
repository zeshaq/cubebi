// Only this process's minted ids may be sent to Cube. Keep a per-session
// insertion index as well as the global one to bound both kinds of eviction.
type Poll = { id: string; at: number };
type Caller = {
  polls: Poll[];
  open: number;
  cancelled: boolean;
  session: string;
  id: string;
};

const TTL_MS = 600_000;
const MAX_PER_SESSION = 200;
const MAX_IDS = 100;
const MAX_TOTAL = 10_000;

export class RunningQueries {
  private readonly sessions = new Map<string, Map<string, Caller>>();
  private readonly all = new Set<Caller>();

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private remove(entry: Caller) {
    const session = this.sessions.get(entry.session);
    session?.delete(entry.id);
    if (!session?.size) this.sessions.delete(entry.session);
    this.all.delete(entry);
  }

  private active(entry: Caller) {
    const since = this.now() - TTL_MS;
    return entry.polls.filter((poll) => poll.at > since).map((poll) => poll.id);
  }

  begin(session: string, id: string, minted: string): () => string[] {
    const index = this.sessions.get(session) ?? new Map<string, Caller>();
    const entry: Caller = index.get(id) ?? { session, id, polls: [], open: 0, cancelled: false };
    if (!index.has(id)) {
      this.sessions.set(session, index);
      index.set(id, entry);
      this.all.add(entry);
      if (index.size > MAX_PER_SESSION) this.remove(index.values().next().value!);
      if (this.all.size > MAX_TOTAL) this.remove(this.all.values().next().value!);
    }
    const at = this.now();
    entry.polls = entry.polls.filter((poll) => at - poll.at < TTL_MS);
    entry.polls.push({ id: minted, at });
    if (entry.polls.length > MAX_IDS) entry.polls.shift();
    entry.open++;
    let done = false;
    return () => {
      if (done) return [];
      done = true;
      entry.open--;
      return entry.cancelled && entry.open === 0 ? this.active(entry) : [];
    };
  }

  cancel(session: string, id: string): string[] {
    const entry = this.sessions.get(session)?.get(id);
    if (!entry) return [];
    // A later query reusing this caller id belongs to a fresh generation.
    this.remove(entry);
    entry.cancelled = true;
    return this.active(entry);
  }
}

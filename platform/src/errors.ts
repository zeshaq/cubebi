// Errors that become HTTP answers, and the mapping from any error to the answer the client sees.
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** An error whose status and message are meant for the client (400, 404 and the like). */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** The answer to a request the person's access to the object does not allow (ADR 0041): it names nothing. */
export const CONTENT_REFUSAL = 'Not allowed for this content';

/** Refused by the content permissions; src/contentAccess.ts answers it and calls the refusal hook. */
export class ContentRefused extends HttpError {
  constructor() {
    super(403, CONTENT_REFUSAL);
    this.name = 'ContentRefused';
  }
}

export interface ErrorAnswer {
  status: number;
  body: { error: string };
  /** Whether the error is unexpected and should be written to the container log. */
  log: boolean;
}

/** Postgres SQLSTATE for a foreign-key violation. */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * The answer for an error thrown by a route handler:
 * - an HttpError keeps its status and message;
 * - a Postgres foreign-key violation means the referenced report, dashboard or folder does not exist: 404;
 * - anything else is a generic 500 that names nothing internal (no SQL, constraint or column names).
 */
export function errorAnswer(e: unknown): ErrorAnswer {
  if (e instanceof HttpError) return { status: e.status, body: { error: e.message }, log: false };
  if (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) {
    return { status: 404, body: { error: 'Referenced item not found' }, log: false };
  }
  return { status: 500, body: { error: 'Internal error' }, log: true };
}

type AsyncHandler = (req: Request, res: Response) => Promise<unknown>;

/** Wraps an async route handler so that every error it throws is answered by errorAnswer. */
export function wrap(fn: AsyncHandler): RequestHandler {
  return (req: Request, res: Response) => {
    fn(req, res).catch((e: unknown) => {
      const answer = errorAnswer(e);
      if (answer.log) console.error(e);
      res.status(answer.status).json(answer.body);
    });
  };
}

/**
 * The last error handler, for errors that did not come through wrap(): in practice the JSON body parser's (a
 * malformed body is 400, a body over the limit 413). It answers the error's own status, or 400, and its message.
 */
export function finalErrorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { status?: unknown; message?: unknown };
  const status = typeof e.status === 'number' && e.status ? e.status : 400;
  res.status(status).json({ error: e.message });
}

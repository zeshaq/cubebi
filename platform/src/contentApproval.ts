// An authenticated browser can authorize a single private import of one
// byte-for-byte file. There is no long-lived key or unattended login.
import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ContentProofs } from './contentProof.js';
import { PATHS } from './permissions.js';
import { NOT_SIGNED_IN, sessionOf, type SessionChecker } from './session.js';

export function contentApproval(checker: SessionChecker, now: () => number) {
  const proofs = new ContentProofs(now);
  const approved = new WeakMap<Request, string>();

  const issue: RequestHandler = (req, res) => {
    res.set('Cache-Control', 'no-store');
    const session = sessionOf(res);
    if (!session || session.viewAs != null) {
      res.status(409).json({ error: 'Stop viewing as another user before approving an import.' });
      return;
    }
    const { challenge } = req.body as { challenge?: unknown };
    if (typeof challenge !== 'string' || !/^[0-9a-f]{64}$/.test(challenge)) {
      res.status(400).json({ error: 'Invalid import challenge' });
      return;
    }
    res.json({ code: proofs.issue(session.idHash.toString('hex'), challenge) });
  };

  // Header-only, one exact operation. Never mix ambient cookies with CLI
  // credentials. Redeem before parsing an untrusted request body.
  const authenticate =
    (browser: RequestHandler): RequestHandler =>
    async (req, res, next) => {
      const header = req.headers.authorization;
      if (req.method !== 'POST' || req.path !== PATHS.contentApply || !header?.startsWith('Content ')) {
        browser(req, res, next);
        return;
      }
      res.set('Cache-Control', 'no-store');
      const match = /^Content ([a-f0-9]{32})\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(header);
      if (
        !match ||
        req.headers.cookie !== undefined ||
        req.headers.origin !== undefined ||
        req.url !== PATHS.contentApply + '?mode=copy'
      ) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      const digest = match[3]!;
      const hash = proofs.redeem(match[1]!, match[2]!, digest);
      if (!hash) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      const result = await checker.resolveHash(Buffer.from(hash, 'hex'));
      if (result.kind !== 'session' || result.row.viewAs != null) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      res.locals.session = result.row;
      approved.set(req, digest);
      next();
    };

  return {
    issue,
    authenticate,
    isCli: (req: Request) => approved.has(req),
    matches: (req: Request, bytes: Buffer) =>
      !approved.has(req) || approved.get(req) === createHash('sha256').update(bytes).digest('hex'),
  };
}

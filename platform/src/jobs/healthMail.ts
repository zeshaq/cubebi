import { identityFor } from '../viewAs.js';
import { mailConfigured, serviceNotice } from './mail.js';
import { jobDirectory, resolveOwner } from './owner.js';

// Invoked once by the host-side status collector, using only the configured
// standalone directory. A recipient cannot be supplied as a mailbox.
export async function notifyOperator(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(',') !== 'copy,failed,recovered,sub'
  )
    throw Error('Invalid status notice');
  const { sub, copy, failed, recovered } = input as Record<string, unknown>;
  if (typeof sub !== 'string' || typeof copy !== 'boolean') throw Error('Invalid status notice');
  const deliver = serviceNotice(failed, recovered);
  const env = process.env;
  if (
    env.CUBEBI_DELIVERIES !== 'true' ||
    env.CUBEBI_MAIL_ENABLED !== 'true' ||
    !mailConfigured() ||
    (copy &&
      (env.CUBEBI_SMTP_HOST !== 'mailpit' || env.CUBEBI_SMTP_PORT !== '1025' || env.CUBEBI_SMTP_PASSTHROUGH === 'true'))
  )
    throw Error('Status mail unavailable');
  const { send, directory } = jobDirectory(env);
  const signal = AbortSignal.timeout(45_000);
  const admin = await resolveOwner(directory, sub, signal, send);
  if (admin.userSub !== sub || !admin.email || identityFor(admin).role !== 'admin')
    throw Error('Recipient unavailable');
  await deliver(admin.email, signal);
}

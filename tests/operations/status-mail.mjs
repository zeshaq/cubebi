// Run from platform after building it. The child sees only synthetic settings.
// Both I/O boundaries are replaced before the command is imported.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const sub = 'acbca101-3142-4123-8123-123456789abc';
const settings = {
  CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18450',
  NODE_ENV: 'test',
  CUBEBI_DELIVERIES: 'true',
  CUBEBI_MAIL_ENABLED: 'true',
  CUBEBI_SMTP_HOST: 'mailpit',
  CUBEBI_SMTP_PORT: '1025',
  CUBEBI_SMTP_FROM: 'reports@cubebi.test',
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'fixture-only',
};
const fixture = `
  import nodemailer from 'nodemailer';
  let sent = 0;
  const replies = [{access_token:'fixture',expires_in:60},
    {id:'${sub}',enabled:true,emailVerified:true,email:'local-admin@example.test',username:'fixture'},[],[{name:'admin'}]];
  globalThis.fetch=async()=>Response.json(replies.shift());
  nodemailer.createTransport=()=>({close(){},async sendMail(message) {
    sent++;
    if (process.env.FAIL_SEND) throw Error('private SMTP reply');
    if (message.to!=='local-admin@example.test'||!message.text.includes('Failed · db')) throw Error('bad message');
  }});
  await import('./dist/status-mail-main.js');
  if (sent!==Number(process.env.EXPECTED)) process.exitCode=9;
`;
const report = JSON.stringify({ sub, failed: ['db'], recovered: [], copy: true });
function run(input, expected, status, env = {}) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', fixture], {
    env: { ...settings, EXPECTED: String(expected), ...env },
    input,
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(result.status, status);
  assert.equal(result.stdout, status === 0 ? 'accepted\n' : '');
  assert.equal(result.stderr, status === 0 ? '' : 'Status delivery could not be confirmed.\n');
}
run(report, 1, 0);
run(report, 1, 1, { FAIL_SEND: 'yes' });
run(report, 0, 1, { CUBEBI_SMTP_HOST: 'smtp.example.test', CUBEBI_SMTP_PORT: '587' });
run('not a report', 0, 1);
run(report + ' '.repeat(4096), 0, 1);
run(Buffer.from([255]), 0, 1);
console.log(
  'Status mail command accepted one synthetic delivery and refused failed, external-copy and invalid requests.',
);

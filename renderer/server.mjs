// Only the supervisor accepts jobs. A job gets a new process and browser.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { rmSync, statSync, mkdtempSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

if (Object.keys(networkInterfaces()).some((key) => key !== 'lo')) throw Error('Network isolation required');
const socket = '/run/cubebi-renderer/renderer.sock';
rmSync(socket, { force: true });
let busy = false;
let inode;

async function render(job) {
  const folder = mkdtempSync('/tmp/job-');
  const child = spawn(process.execPath, ['browser.mjs'], {
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, TMPDIR: folder, HOME: folder },
  });
  // Exit the whole container on a stuck browser, including any detached processes.
  const timer = setTimeout(() => process.exit(1), 60000);
  try {
    const chunks = [];
    let bytes = 0;
    child.stdout.on('data', (data) => {
      bytes += data.length;
      if (bytes > 10 * 1024 * 1024) process.exit(1);
      else chunks.push(data);
    });
    child.stdin.on('error', () => process.exit(1));
    const status = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    child.stdin.end(JSON.stringify(job));
    const code = await status;
    if (code === null) process.exit(1);
    if (code !== 0 || !bytes || bytes > 10 * 1024 * 1024) throw Error();
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
    try {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
      rmSync(folder, { recursive: true });
      if (statSync(socket).ino !== inode) throw Error();
    } catch {
      process.exit(1);
    }
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/render') return res.writeHead(404).end();
  if (busy) return res.writeHead(503).end();
  busy = true;
  try {
    req.setEncoding('utf8');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 65536) throw Error();
    }
    const job = JSON.parse(raw);
    if (
      !['png', 'pdf'].includes(job.format) ||
      !['dashboard', 'report'].includes(job.kind) ||
      !Number.isSafeInteger(job.id) ||
      job.id < 1 ||
      !/^[a-f0-9]{64}$/.test(job.ticket) ||
      (job.tile !== undefined && (!Number.isSafeInteger(job.tile) || job.tile < 1)) ||
      (job.search !== undefined && (typeof job.search !== 'string' || /[#\s]/.test(job.search)))
    )
      throw Error();
    const file = await render(job);
    res.writeHead(200, { 'content-type': job.format === 'png' ? 'image/png' : 'application/pdf' }).end(file);
  } catch {
    res.writeHead(503).end();
  } finally {
    busy = false;
  }
});
server.requestTimeout = 10000;
server.listen(socket, () => {
  inode = statSync(socket).ino;
});

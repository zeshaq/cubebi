import { once } from 'node:events';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { afterEach, expect, it } from 'vitest';
import { createPassthrough, isRelayHost } from '../src/passthrough.js';

const loopback = '127.0.0.1';
const env = { CUBEBI_SMTP_PEER: loopback, CUBEBI_SMTP_HOST: 'mail-2.example.test', CUBEBI_SMTP_PORT: '587' };
const cleanup: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});

async function listen(server: Server) {
  server.listen(0, loopback);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  return address.port;
}

function client(port: number) {
  const socket = createConnection(port, loopback);
  cleanup.push(() => {
    socket.destroy();
  });
  return socket;
}

it('accepts DNS labels up to the label and hostname limits', () => {
  const label = 'a'.repeat(63);
  expect(isRelayHost('MX-1.Example.test')).toBe(true);
  expect(isRelayHost([label, label, label, 'b'.repeat(61)].join('.'))).toBe(true);
});

it('rejects invalid SMTP names before listening', () => {
  for (const host of [
    '',
    'localhost',
    '127.0.0.1',
    '127.1',
    '0x7f.0x1',
    '::1',
    '[::1]',
    'example.123',
    '.example.test',
    'mx..test',
    'mx.test.',
    '-mx.test',
    'mx-.test',
    'm_x.test',
    ' mx.test',
    'mx.test\n',
    'smtp://mx.test',
    'mx.test:465',
    'user@mx.test',
    'a'.repeat(64) + '.test',
    Array(4).fill('b'.repeat(63)).join('.'),
  ]) {
    expect(isRelayHost(host)).toBe(false);
    for (const mode of ['smtp', 'directory-smtp']) {
      expect(() => createPassthrough([mode], { ...env, CUBEBI_SMTP_HOST: host })).toThrow();
    }
  }
});

it('requires one known mode and an explicit SMTP host and exact port', () => {
  for (const args of [[], ['http'], ['https', 'smtp'], ['smtp', '--host=mx.test']]) {
    expect(() => createPassthrough(args, env)).toThrow();
  }
  expect(() => createPassthrough(['smtp'], { CUBEBI_SMTP_PORT: '465' })).toThrow();
  for (const port of [undefined, '', '25', '0465', '587 ', '465.0']) {
    for (const mode of ['smtp', 'directory-smtp']) {
      expect(() => createPassthrough([mode], { ...env, CUBEBI_SMTP_PORT: port })).toThrow();
    }
  }
});

for (const [mode, port, listenPort] of [
  ['https', 8443, 8443],
  ['smtp', 465, 2525],
  ['smtp', 587, 2525],
  ['directory-smtp', 465, 465],
  ['directory-smtp', 587, 587],
] as const) {
  it(`passes opaque bytes to fixed ${mode} port ${port} and drains a reply after FIN`, async () => {
    const peer = createServer({ allowHalfOpen: true }, (socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (chunk) => chunks.push(chunk));
      socket.on('end', () => socket.end(Buffer.concat(chunks)));
    });
    const peerPort = await listen(peer);
    cleanup.push(() => {
      peer.close();
    });
    const targets: unknown[] = [];
    const relay = createPassthrough(
      [mode],
      { ...env, CUBEBI_SMTP_PORT: String(port) },
      {
        connect(socket, target) {
          targets.push(target);
          socket.connect(peerPort, loopback);
        },
      },
    );
    cleanup.push(relay.close);
    expect(relay.listenPort).toBe(listenPort);
    const relayPort = await listen(relay.server);
    const accepted = once(relay.server, 'connection');
    const socket = client(relayPort);
    await accepted;
    const stopping = relay.close();
    const bytes = Buffer.concat([Buffer.from('CONNECT elsewhere.test:25\r\n'), Buffer.alloc(131072, 0xff)]);
    const response = buffer(socket);
    socket.end(bytes);
    expect((await response).equals(bytes)).toBe(true);
    await stopping;
    expect(targets).toEqual([{ host: mode === 'https' ? 'proxy' : env.CUBEBI_SMTP_HOST, port }]);
  });
}

it('expires an idle tunnel after the upstream connects', async () => {
  const peer = createServer((socket) => socket.resume());
  const peerPort = await listen(peer);
  cleanup.push(() => {
    peer.close();
  });
  const relay = createPassthrough(
    ['https'],
    {},
    {
      connect: (socket) => socket.connect(peerPort, loopback),
      idleMs: 50,
    },
  );
  cleanup.push(relay.close);
  const connected = once(peer, 'connection');
  const socket = client(await listen(relay.server));
  socket.resume();
  await Promise.all([connected, once(socket, 'close')]);
});

it('closes both ends on a stalled or failed connection', async () => {
  for (const fail of [false, true]) {
    const attempts: Socket[] = [];
    const relay = createPassthrough(
      ['https'],
      {},
      {
        connectMs: 30,
        connect(socket) {
          attempts.push(socket);
          if (fail) socket.destroy(new Error('synthetic failure'));
        },
      },
    );
    cleanup.push(relay.close);
    const socket = client(await listen(relay.server));
    socket.resume();
    await once(socket, 'close');
    expect(attempts[0]?.destroyed).toBe(true);
  }
});

it('caps clients and bounds shutdown with a pending connection', async () => {
  const attempts: Socket[] = [];
  const relay = createPassthrough(
    ['https'],
    {},
    {
      connect: (socket) => {
        attempts.push(socket);
      },
      maxClients: 1,
      drainMs: 30,
    },
  );
  cleanup.push(relay.close);
  const port = await listen(relay.server);
  const accepted = once(relay.server, 'connection');
  const first = client(port);
  first.resume();
  await accepted;
  const dropped = once(relay.server, 'drop');
  const second = client(port);
  second.on('error', () => second.destroy());
  await dropped;
  expect(attempts).toHaveLength(1);
  const closed = once(first, 'close');
  const stopping = relay.close();
  expect(relay.close()).toBe(stopping);
  await Promise.all([closed, stopping]);
  expect(attempts[0]?.destroyed).toBe(true);
});

it.each(['smtp', 'directory-smtp'])('checks the peer before connecting in %s mode', async (mode) => {
  for (const peer of [undefined, '', 'worker', '::1']) {
    expect(() => createPassthrough([mode], { ...env, CUBEBI_SMTP_PEER: peer })).toThrow();
  }
  let connected = false;
  const relay = createPassthrough(
    [mode],
    { ...env, CUBEBI_SMTP_PEER: '192.0.2.1' },
    {
      connect() {
        connected = true;
      },
    },
  );
  cleanup.push(relay.close);
  const socket = client(await listen(relay.server));
  socket.resume();
  await once(socket, 'close');
  expect(connected).toBe(false);
});

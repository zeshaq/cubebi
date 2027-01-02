import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { createRelay } from '../../egress/relay.mjs';

const local = '127.0.0.1';
const tunnel = (target = 'api.anthropic.com:443', host = 'api.anthropic.com') =>
  `CONNECT ${target} HTTP/1.1\r\nHost: ${host}\r\n\r\n`;

async function setup(t, options = {}) {
  const targets = [];
  const upstream = net.createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.pipe(socket);
  });
  upstream.listen(0, local);
  await once(upstream, 'listening');
  const relay = createRelay({
    connect(target) {
      targets.push(target);
      return net.createConnection(upstream.address().port, local);
    },
    ...options,
  });
  relay.server.listen(0, local);
  await once(relay.server, 'listening');
  t.after(async () => {
    await relay.close();
    await new Promise(resolve => upstream.close(resolve));
  });
  async function request(message) {
    const client = net.createConnection(relay.server.address().port, local);
    await once(client, 'connect');
    client.write(message);
    return client;
  }
  return { request, relay, targets };
}

test('reject foreign domains, ports, malformed authorities, Host mismatch and ordinary HTTP before dialing', async t => {
  const { request, targets } = await setup(t);
  for (const input of [
    tunnel('example.org:443'), tunnel('api.anthropic.com:80'), tunnel('api.anthropic.com:443@example.org:443'),
    tunnel('api.openai.com:443', 'api.openai.com'),
    tunnel(undefined, 'example.org'), 'GET / HTTP/1.1\r\nHost: api.anthropic.com\r\n\r\n',
  ]) {
    const client = await request(input);
    let response = '';
    for await (const chunk of client) response += chunk;
    assert.match(response, /^HTTP\/1.1 40[03] /);
  }
  assert.deepEqual(targets, []);
});

test('only the exact authority opens a tunnel, including any bytes after the headers', async t => {
  const { request, targets, relay } = await setup(t);
  const client = await request(tunnel() + 'first');
  let response = '';
  client.on('data', chunk => { response += chunk; });
  while (!response.endsWith('first')) await once(client, 'data');
  assert.equal(response, 'HTTP/1.1 200 Connection Established\r\n\r\nfirst');
  client.write('second');
  while (!response.endsWith('second')) await once(client, 'data');
  assert.deepEqual(targets, [{ host: 'api.anthropic.com', port: 443 }]);
  const closed = once(client, 'close');
  await Promise.all([relay.close(), relay.close(), closed]);
});

test('idle connections close and release their slots', async t => {
  const { request } = await setup(t, { idleTimeout: 50, maxConnections: 1 });
  for (let i = 0; i < 2; i++) {
    const client = await request(tunnel());
    const [reply] = await once(client, 'data');
    assert.match(reply.toString(), /^HTTP\/1.1 200 /);
    await once(client, 'close');
  }
});

test('relay startup refuses unknown providers', () => {
  for (const provider of ['', 'DeepSeek', 'OpenAI', 'openai ', 'toString', '__proto__', 'api.deepseek.com', 'api.openai.com']) {
    assert.throws(() => createRelay({ provider }), /Invalid CUBEBI_AI_PROVIDER/);
  }
});

const providers = {
  deepseek: 'api.deepseek.com',
  anthropic: 'api.anthropic.com',
  openai: 'api.openai.com',
};

for (const [provider, host] of Object.entries(providers)) {
  test(provider + ' relay only dials the selected provider over 443', async t => {
    const { request, targets } = await setup(t, { provider });
    const others = Object.values(providers).filter(other => other !== host);
    for (const input of [
      tunnel(host + ':80', host), tunnel(host + ':443', host + ':80'),
      ...others.flatMap(other => [
        tunnel(other + ':443', other), tunnel(host + ':443', other), tunnel(other + ':443', host),
      ]),
    ]) {
      const client = await request(input);
      let response = '';
      for await (const chunk of client) response += chunk;
      assert.match(response, /^HTTP\/1.1 403 /);
    }
    assert.deepEqual(targets, []);
    for (const header of [host, host + ':443']) {
      const client = await request(tunnel(host + ':443', header));
      const [reply] = await once(client, 'data');
      assert.match(reply.toString(), /^HTTP\/1.1 200 /);
      client.destroy();
    }
    assert.deepEqual(targets, [{ host, port: 443 }, { host, port: 443 }]);
  });
}

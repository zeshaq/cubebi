import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const base = read('docker-compose.yml');
const overlay = read('docker-compose.ai.yml');

const block = (text, indent, name) => {
  const lines = text.split('\n');
  const start = lines.findIndex(line => line === ' '.repeat(indent) + name + ':');
  assert.notEqual(start, -1, `missing ${name} block`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      body.push(line);
      continue;
    }
    if (line.match(/^ */)[0].length <= indent) break;
    body.push(line);
  }
  return body.join('\n');
};

const portMappings = text => {
  const mappings = [];
  let inPorts = false;
  let portsIndent = -1;
  for (const line of text.split('\n')) {
    const match = line.match(/^(\s*)ports:\s*$/);
    if (match) {
      inPorts = true;
      portsIndent = match[1].length;
      continue;
    }
    if (!inPorts || line.trim() === '') continue;
    if (line.match(/^ */)[0].length <= portsIndent) {
      inPorts = false;
      continue;
    }
    if (line.trimStart().startsWith('- ')) mappings.push(line.trimStart().slice(2).trim().replace(/^["']|["']$/g, ''));
  }
  return mappings;
};

const serviceNames = text => [...block(text, 0, 'services').matchAll(/^  ([A-Za-z0-9_-]+):/gm)].map(match => match[1]);

const serviceNetworks = (text, name) => {
  const lines = block(text, 2, name).split('\n');
  const index = lines.findIndex(line => /^    networks:\s*(.*)$/.test(line));
  assert.notEqual(index, -1, `${name} has no networks`);
  const inline = lines[index].match(/^    networks:\s*\[(.*)\]\s*$/)?.[1];
  if (inline !== undefined) return inline.split(',').map(item => item.trim()).filter(Boolean);
  const networks = [];
  for (const line of lines.slice(index + 1)) {
    if (line.trim() === '') continue;
    if (line.match(/^ */)[0].length <= 4) break;
    const item = line.match(/^\s*-\s*([^:\s]+)/)?.[1] ?? line.match(/^\s*([A-Za-z0-9_-]+):/)?.[1];
    if (item) networks.push(item);
  }
  return networks;
};

test('the base cubebi-net network keeps its name and subnet and is not internal yet', () => {
  const network = block(base, 2, 'cubebi-net');
  // Docker 29.3.1 accepts an internal network's port binding and then does not serve it.
  // A throwaway container on cubebi-inttest-net published 127.0.0.1:18559 and curl failed.
  assert.doesNotMatch(network, /^    internal: true$/m);
  assert.match(network, /^    name: cubebi-net$/m);
  assert.match(network, /subnet: 10\.246\.10\.0\/24/);
});

test('the base stack publishes host ports only on loopback', () => {
  const mappings = portMappings(base);
  assert.ok(mappings.length > 0, 'expected host port mappings');
  for (const mapping of mappings) {
    assert.ok(mapping.includes('127.0.0.1:'), mapping);
    assert.ok(!mapping.includes('0.0.0.0'), mapping);
  }
});

test('the AI overlay keeps agent networks internal and uplink external', () => {
  for (const name of ['agent-local', 'agent-link']) {
    assert.match(block(overlay, 2, name), /^    internal: true$/m, name);
  }
  assert.doesNotMatch(block(overlay, 2, 'uplink'), /^    internal: true$/m);
});

test('only egress uses uplink, and egress is not on cubebi-net', () => {
  const names = serviceNames(overlay);
  assert.ok(names.includes('agent'), 'agent service is missing');
  assert.ok(names.includes('egress'), 'egress service is missing');
  for (const name of names) {
    assert.equal(serviceNetworks(overlay, name).includes('uplink'), name === 'egress', name);
  }
  assert.ok(!serviceNetworks(overlay, 'agent').includes('uplink'));
  assert.ok(!serviceNetworks(overlay, 'egress').includes('cubebi-net'));
});

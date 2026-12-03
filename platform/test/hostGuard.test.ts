import { describe, expect, it } from 'vitest';
import { allowedHosts, BUILT_IN_HOSTS, hostName, isHostAllowed } from '../src/hostGuard.js';

const builtIn = allowedHosts([]);

describe('the host guard', () => {
  it('knows the built-in names, and platform is the service name inside the network', () => {
    expect([...BUILT_IN_HOSTS]).toEqual(['localhost', '127.0.0.1', '[::1]', 'platform']);
  });

  it.each([
    'localhost',
    'localhost:18450',
    'LOCALHOST',
    '127.0.0.1',
    '127.0.0.1:1',
    '[::1]',
    '[::1]:8080',
    'platform:8080',
  ])('accepts %j', (host) => {
    expect(isHostAllowed(host, builtIn)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'attacker.example',
    'attacker.example:18450',
    'localhost.attacker.example',
    '127.0.0.1.nip.io',
    'platform.attacker.example',
    'web',
    'web:8080',
    'xlocalhost',
    'localhost:',
    'localhost:abc',
    ' localhost',
  ])('refuses %j', (host) => {
    expect(isHostAllowed(host, builtIn)).toBe(false);
  });

  it('accepts the extra names from CUBEBI_ALLOWED_HOSTS and nothing near them', () => {
    const allowed = allowedHosts(['bi.example.com']);
    expect(isHostAllowed('BI.example.com:443', allowed)).toBe(true);
    expect(isHostAllowed('bi.example.com.attacker.example', allowed)).toBe(false);
    expect(isHostAllowed('x.bi.example.com', allowed)).toBe(false);
    expect(isHostAllowed('localhost', allowed)).toBe(true);
  });

  it('takes the name from a Host header: lower case, without the port', () => {
    expect(hostName('Example.COM:8080')).toBe('example.com');
    expect(hostName('[::1]:8080')).toBe('[::1]');
    expect(hostName(undefined)).toBe('');
  });
});

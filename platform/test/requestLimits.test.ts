import { describe, expect, it } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { requestLimits } from '../src/requestLimits.js';

function service(suggestPacing = false) {
  let clock = 0;
  const limits = requestLimits(() => clock, suggestPacing);
  function ask(path: string, peer = '192.0.2.1', forwarded = '', method = 'GET') {
    const headers: Record<string, string> = {};
    let status = 0;
    const response = {
      locals: {} as { dashboardPressure?: boolean },
      set(key: string, value: string) {
        headers[key] = value;
        return this;
      },
      status(code: number) {
        status = code;
        return this;
      },
      json(body: unknown) {
        expect(body).toEqual({ error: 'Too many requests' });
      },
    };
    const request = {
      method,
      path,
      socket: { remoteAddress: '127.0.0.1' },
      get(name: string) {
        return name.toLowerCase() === 'x-cubebi-client-ip' ? peer : forwarded;
      },
    };
    const next: NextFunction = () => {
      status = 200;
    };
    limits(request as unknown as Request, response as unknown as Response, next);
    return { status, headers, ...response.locals };
  }
  return {
    ask,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('HTTPS request budgets', () => {
  it('shares the sign-in limit across the code flow without blocking other addresses or normal API calls', () => {
    const { ask, advance } = service();
    for (let i = 0; i < 30; i++) expect(ask('/api/auth/login').status).toBe(200);
    expect(ask('/api/auth/callback')).toEqual({
      status: 429,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' },
    });
    expect(ask('/api/auth/login', '2001:db8::2').status).toBe(200);
    expect(ask('/api/me').status).toBe(200);
    advance(1000);
    expect(ask('/api/auth/login').headers['Retry-After']).toBe('1');
    advance(1000);
    expect(ask('/api/auth/callback').status).toBe(200);
    expect(ask('/api/auth/login').status).toBe(429);
  });

  it('suggests pacing only on admitted GETs under pressure without changing the shared budget', () => {
    const { ask, advance } = service(true);
    const path = '/api/dashboards';
    for (let i = 0; i < 100; i++) expect(ask(path).dashboardPressure).toBeUndefined();
    expect(ask(path)).toEqual({ status: 200, headers: {}, dashboardPressure: true });
    expect(ask(path, undefined, '', 'POST').dashboardPressure).toBeUndefined();
    expect(ask('/api/auth/login').dashboardPressure).toBeUndefined();
    expect(ask(path, '192.0.2.2').dashboardPressure).toBeUndefined();
    for (let i = 102; i < 300; i++) expect(ask('/cubejs-api/v1/load').status).toBe(200);
    expect(ask(path)).toEqual({ status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '1' } });
    advance(50);
    expect(ask(path).dashboardPressure).toBe(true);
    expect(ask(path).status).toBe(429);
    advance(15000);
    expect(ask(path)).toEqual({ status: 200, headers: {} });

    const quiet = service();
    for (let i = 0; i < 130; i++) expect(quiet.ask(path).dashboardPressure).toBeUndefined();
  });

  it('shares the API budget across dashboard and Cube routes, ignoring arbitrary forwarded identities', () => {
    const { ask, advance } = service();
    for (let i = 0; i < 300; i++) expect(ask('/api/dashboards', 'invalid', String(i)).status).toBe(200);
    expect(ask('/cubejs-api/v1/load', '').status).toBe(429);
    expect(ask('/internal/query-log', '').status).toBe(200);
    advance(50);
    expect(ask('/cubejs-api/v1/load', '').status).toBe(200);
  });

  it('shares a budget within an IPv6 /64 and normalizes mapped IPv4 peers', () => {
    const { ask } = service();
    const path = '/api/auth/login';
    for (let i = 0; i < 30; i++) {
      expect(ask(path, '2001:db8:0:1::' + i.toString(16)).status).toBe(200);
      expect(ask(path, '192.0.2.1').status).toBe(200);
    }
    expect(ask(path, '2001:0DB8:0:1::ff').status).toBe(429);
    expect(ask(path, '2001:db8:0:2::1').status).toBe(200);
    expect(ask(path, '::ffff:192.0.2.1').status).toBe(429);
    expect(ask(path, '::ffff:c000:201').status).toBe(429);
    expect(ask(path, '192.0.2.2').status).toBe(200);
    for (const prefix of ['64:ff9b::', '::']) {
      for (let i = 0; i < 30; i++) expect(ask(path, prefix + '192.0.2.1').status).toBe(200);
      expect(ask(path, prefix + 'c000:201').status).toBe(429);
    }
  });

  it('bounds tracking, shares overflow and reclaims idle addresses without evicting active ones', () => {
    const { ask, advance } = service();
    const path = '/api/auth/login';
    for (let i = 0; i < 4096; i++) expect(ask(path, '2001:db8:' + i.toString(16) + '::1').status).toBe(200);
    for (let i = 0; i < 30; i++) expect(ask(path, '192.0.2.3').status).toBe(200);
    expect(ask(path, '192.0.2.4').status).toBe(429);
    expect(ask(path, '2001:db8::1').status).toBe(200);
    advance(60000);
    for (let i = 0; i < 30; i++) expect(ask(path, '192.0.2.3').status).toBe(200);
    expect(ask(path, '192.0.2.4').status).toBe(200);
  });
});

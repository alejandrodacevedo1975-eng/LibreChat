const { createBrowserOriginGuard, parseOrigins, securityHeaders } = require('./browserGuard');
const allowed = 'https://www.highlander-ai.com,https://highlander-ai.com';
function call(guard, method, origin) {
  let code = 200, continued = false;
  const headers = {};
  if (origin !== undefined) headers.origin = origin;
  const res = { status(n) { code = n; return this; }, json() { return this; } };
  guard({ method, headers }, res, () => { continued = true; });
  return { code, continued };
}
describe('GUARD browser boundary', () => {
  test.each([
    ['POST', 'https://www.highlander-ai.com', true],
    ['POST', 'https://highlander-ai.com', true],
    ['POST', 'https://untrusted.example', false],
    ['DELETE', 'null', false],
    ['PATCH', 'https://www.highlander-ai.com.untrusted.example', false],
    ['POST', undefined, true],
    ['GET', 'https://untrusted.example', true],
    ['OPTIONS', 'https://untrusted.example', true],
  ])('%s origin %s', (method, origin, permitted) => {
    const guard = createBrowserOriginGuard({ enabled: true, origins: allowed });
    expect(call(guard, method, origin)).toEqual({ code: permitted ? 200 : 403, continued: permitted });
  });
  test.each(['', '*', 'http://example.com', 'https://example.com/path'])('rejects invalid origin config %s', (value) => {
    expect(() => parseOrigins(value)).toThrow();
  });
  test('disabled flag preserves existing behavior', () => {
    const guard = createBrowserOriginGuard({ enabled: false });
    expect(call(guard, 'POST', 'null').continued).toBe(true);
  });
  test('denial emits minimal metadata, never headers or body', () => {
    const onDeny = jest.fn();
    const guard = createBrowserOriginGuard({ enabled: true, origins: allowed, onDeny });
    call(guard, 'POST', 'https://untrusted.example');
    expect(onDeny).toHaveBeenCalledWith({ event: 'browser_origin_denied', method: 'POST' });
  });
  test('sets conservative headers', () => {
    const headers = {};
    const next = jest.fn();
    securityHeaders({}, { setHeader(k, v) { headers[k] = v; } }, next);
    expect(headers).toEqual({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    expect(next).toHaveBeenCalledTimes(1);
  });
});

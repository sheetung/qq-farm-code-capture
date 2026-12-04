import { captureCode } from './lib/capture.js';

export const name = 'qq-farm-code-capture';
export const inject = ['tools', 'webServer'];

let captureInFlight = false;

const parameters = {
  type: 'object',
  properties: {
    timeoutSec: {
      type: 'number',
      description: 'How long to wait for the gateway handshake, in seconds (default 120, range 10-300).',
    },
    port: {
      type: 'number',
      description: 'Preferred local proxy port (default 18000); the next free port is used if it is occupied.',
    },
  },
};

const outputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: { type: 'string' },
    ver: { type: 'string' },
    openID: { type: 'string' },
    gatewayUrl: { type: 'string' },
    elapsedMs: { type: 'integer' },
    port: { type: 'integer' },
  },
  required: ['code', 'elapsedMs'],
};

const description =
  'Capture a fresh QQ Farm (QQ农场) login Code from desktop QQ on this Windows machine. '
  + 'It temporarily installs a local MITM proxy on a free local port (starting at 18000) and points the Windows system proxy at it, '
  + 'waits for the game gateway handshake to gate-obt.nqf.qq.com, returns the code, then restores '
  + 'the previous system-proxy settings and removes its certificate. '
  + 'The Code appears only during a fresh mini-program launch, so before calling this tool tell the '
  + 'user to fully close and reopen QQ农场 in desktop QQ (restarting QQ is safest) and to keep Reqable '
  + 'or other capturing proxies closed. The call blocks until the code is captured or timeoutSec elapses. '
  + 'Windows + desktop QQ only.';

function captureRouteHandler(req, res) {
  const send = (statusCode, body) => {
    res.statusCode = statusCode;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify(body));
  };
  (async () => {
    if (req.method !== 'POST' && req.method !== 'GET') {
      send(405, { ok: false, error: 'Method Not Allowed' });
      return;
    }
    if (captureInFlight) {
      send(409, { ok: false, error: '已有一次抓取正在进行，请稍候。' });
      return;
    }
    captureInFlight = true;
    try {
      const record = await captureCode({ port: 18000, timeoutSec: 120 });
      send(200, {
        ok: true,
        code: record.code,
        ver: record.ver || '',
        openID: record.openID || '',
        gatewayUrl: record.gatewayUrl || '',
        port: record.port || null,
      });
    } catch (error) {
      send(500, { ok: false, error: String((error && error.message) || error) });
    } finally {
      captureInFlight = false;
    }
  })();
}

export function apply(ctx) {
  ctx.tools.register({
    name: 'qq_farm_capture_code',
    description,
    parameters,
    output: {
      schema: outputSchema,
      render: (_args, value) => [{
        type: 'text',
        text: `Captured QQ Farm Code: ${value.code}\nversion: ${value.ver || 'unknown'}\n`
          + `gateway: ${value.gatewayUrl || 'n/a'}\n`
          + 'Paste the code (or the whole gateway URL) into the account dialog under manual code login, '
          + 'platform QQ mini-program.',
      }],
    },
    async execute(args, exec) {
      const input = args || {};
      const started = Date.now();
      const timeoutSec = Math.min(300, Math.max(10, Number(input.timeoutSec) || 120));
      const port = Math.max(1024, Number(input.port) || 18000);
      let record;
      try {
        record = await captureCode({ port, timeoutSec, signal: exec.signal });
      } catch (error) {
        const message = String((error && error.message) || error);
        if (message === 'TIMEOUT') {
          throw new Error(
            'Timed out before capturing a Code. Check that Reqable/other capturing proxies are closed, '
            + 'then fully close and reopen QQ农场 in desktop QQ (restart QQ is safest) and try again.',
          );
        }
        if (message === 'ABORTED') throw new Error('Capture was cancelled.');
        throw new Error(`Capture failed: ${message}`);
      }
      return {
        code: record.code,
        ver: record.ver || '',
        openID: record.openID || '',
        gatewayUrl: record.gatewayUrl || '',
        elapsedMs: Date.now() - started,
        port: record.port || port,
      };
    },
  });

  // Browser bridge for the sidebar page: one click runs the same capture.
  ctx.effect(() => {
    try {
      const dispose = ctx.webServer.register({
        kind: 'exact',
        path: '/api/qq-farm-code-capture/run',
        handler: captureRouteHandler,
      });
      return () => { try { if (typeof dispose === 'function') dispose(); } catch (e) { /* ignore */ } };
    } catch (error) {
      // A route left by a previous activation cannot be unregistered from here;
      // tolerate it so the plugin still loads. A DSH restart gives a clean table.
      if (String((error && error.message) || error).includes('duplicate')) return () => {};
      throw error;
    }
  }, 'qq-farm-code-capture: web route');
}

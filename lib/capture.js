import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';

const execFileP = promisify(execFile);

// Certificates are generated per-machine on first capture and never shipped.
// Override the data directory with QQFARM_CAPTURE_CERT_DIR when needed.
const DATA_DIR = process.env.QQFARM_CAPTURE_CERT_DIR
  || path.join(os.homedir(), '.qq-farm-code-capture');
const CERT_DIR = path.join(DATA_DIR, 'certs');
const CA_CER = path.join(CERT_DIR, 'ca.cer');
const LEAF_PFX = path.join(CERT_DIR, 'leaf.pfx');
const LEAF_PFX_PASS = 'qq-farm-code-capture';

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

const REFRESH_PS = [
  "$sig='using System;using System.Runtime.InteropServices;public class DshProxyRefresh{[DllImport(\"wininet.dll\",SetLastError=true)]public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l);}'",
  'Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue | Out-Null',
  '[DshProxyRefresh]::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0) | Out-Null',
  '[DshProxyRefresh]::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0) | Out-Null',
].join('; ');

let secureContextCache = null;

function loadSecureContext() {
  if (!secureContextCache) {
    secureContextCache = tls.createSecureContext({
      pfx: fs.readFileSync(LEAF_PFX),
      passphrase: LEAF_PFX_PASS,
    });
  }
  return secureContextCache;
}

export function caThumbprint() {
  return new X509Certificate(fs.readFileSync(CA_CER)).fingerprint.replace(/:/g, '');
}

export function isTargetHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'nqf.qq.com' || h.endsWith('.nqf.qq.com');
}

function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

function buildCertScript() {
  return [
    '$ErrorActionPreference = "Stop"',
    `$dir = ${psQuote(CERT_DIR)}`,
    `$pw = ConvertTo-SecureString -String ${psQuote(LEAF_PFX_PASS)} -AsPlainText -Force`,
    'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    "Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Subject -like '*QQFarmCodeCapture*' } | Remove-Item -Force -ErrorAction SilentlyContinue",
    "$root = New-SelfSignedCertificate -Subject 'CN=QQFarmCodeCapture Root CA' -KeyExportPolicy Exportable -KeyLength 2048 -KeyUsage CertSign,CRLSign,DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddYears(10) -TextExtension @('2.5.29.19={critical}{text}cA=true')",
    "$leaf = New-SelfSignedCertificate -Subject 'CN=gate-obt.nqf.qq.com' -DnsName 'gate-obt.nqf.qq.com','*.nqf.qq.com','nqf.qq.com' -Signer $root -KeyUsage DigitalSignature,KeyEncipherment -CertStoreLocation Cert:\\CurrentUser\\My -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(2) -TextExtension @('2.5.29.19={text}cA=false','2.5.29.37={text}1.3.6.1.5.5.7.3.1')",
    "Export-Certificate -Cert $root -FilePath (Join-Path $dir 'ca.cer') -Type CERT | Out-Null",
    "Export-PfxCertificate -Cert $leaf -FilePath (Join-Path $dir 'leaf.pfx') -Password $pw -ChainOption EndEntityCertOnly | Out-Null",
    "Remove-Item ('Cert:\\CurrentUser\\My\\' + $root.Thumbprint) -Force -ErrorAction SilentlyContinue",
    "Remove-Item ('Cert:\\CurrentUser\\My\\' + $leaf.Thumbprint) -Force -ErrorAction SilentlyContinue",
  ].join('; ');
}

export async function ensureCerts() {
  if (fs.existsSync(CA_CER) && fs.existsSync(LEAF_PFX)) return;
  if (process.platform !== 'win32') throw new Error('Certificate generation is Windows-only.');
  fs.mkdirSync(CERT_DIR, { recursive: true });
  try {
    await execFileP('powershell', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', buildCertScript(),
    ], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  } catch (error) {
    const detail = String((error && (error.stderr || error.message)) || error);
    throw new Error('自动生成证书失败（需要 PowerShell 的 New-SelfSignedCertificate）：' + detail);
  }
  if (!fs.existsSync(CA_CER) || !fs.existsSync(LEAF_PFX)) {
    throw new Error('自动生成证书失败：未生成 ca.cer / leaf.pfx');
  }
}

function parseHead(buf) {
  const text = buf.toString('latin1');
  const first = (text.split('\r\n')[0] || '');
  const parts = first.split(' ');
  return { method: parts[0] || '', target: parts[1] || '' };
}

function splitTarget(target) {
  const qi = target.indexOf('?');
  const pathname = qi >= 0 ? target.slice(0, qi) : target;
  const query = qi >= 0 ? target.slice(qi + 1) : '';
  const params = {};
  for (const kv of query.split('&')) {
    if (!kv) continue;
    const i = kv.indexOf('=');
    if (i <= 0) continue;
    const key = kv.slice(0, i);
    let value = kv.slice(i + 1);
    try { value = decodeURIComponent(value); } catch (e) { /* keep raw */ }
    if (!(key in params)) params[key] = value;
  }
  return { pathname, params };
}

export function createProxy(port) {
  const secureContext = loadSecureContext();
  const sockets = new Set();
  let resolveCode = null;
  let captured = null;
  const codePromise = new Promise((resolve) => { resolveCode = resolve; });

  function emitCode(record) {
    if (captured) return;
    captured = record;
    if (resolveCode) resolveCode(record);
  }

  function doTunnel(socket, host, targetPort, rest) {
    const upstream = net.connect({ host, port: targetPort }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (rest && rest.length) upstream.write(rest);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
  }

  function doPlain(socket, host, targetPort, head, rest) {
    const upstream = net.connect({ host, port: targetPort }, () => {
      upstream.write(head);
      if (rest && rest.length) upstream.write(rest);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  }

  function doMitm(clientSocket, host, targetPort) {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    const tlsSocket = new tls.TLSSocket(clientSocket, {
      isServer: true,
      secureContext,
      ALPNProtocols: ['http/1.1'],
    });
    let ibuf = Buffer.alloc(0);
    let done = false;
    let upstream = null;
    let upstreamReady = false;
    const pending = [];

    function flush() {
      if (!upstreamReady) return;
      for (const chunk of pending) upstream.write(chunk);
      pending.length = 0;
    }

    function startUpstream(head, rest) {
      upstream = tls.connect({ host, port: targetPort, servername: host, rejectUnauthorized: false }, () => {
        upstreamReady = true;
        upstream.write(head);
        if (rest && rest.length) upstream.write(rest);
        flush();
        upstream.pipe(tlsSocket);
      });
      upstream.on('error', () => { try { tlsSocket.destroy(); } catch (e) { /* ignore */ } });
    }

    tlsSocket.on('error', () => { if (upstream) upstream.destroy(); });
    tlsSocket.on('data', (chunk) => {
      if (done) {
        if (upstreamReady) upstream.write(chunk);
        else pending.push(chunk);
        return;
      }
      ibuf = Buffer.concat([ibuf, chunk]);
      const idx = ibuf.indexOf('\r\n\r\n');
      if (idx < 0) {
        if (ibuf.length > 65536) tlsSocket.destroy();
        return;
      }
      done = true;
      const head = ibuf.subarray(0, idx + 4);
      const rest = ibuf.subarray(idx + 4);
      const { method, target } = parseHead(head);
      const { pathname, params } = splitTarget(target);
      const code = params.code || '';
      if (code) {
        emitCode({
          code,
          openID: params.openID || params.openid || '',
          ver: params.ver || '',
          method,
          pathname,
          host,
          gatewayUrl: 'wss://' + host + target,
        });
      }
      startUpstream(head, rest);
    });
  }

  function handle(socket) {
    let buf = Buffer.alloc(0);
    let settled = false;
    const onData = (chunk) => {
      if (settled) return;
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) {
        if (buf.length > 65536) socket.destroy();
        return;
      }
      settled = true;
      socket.removeListener('data', onData);
      const head = buf.subarray(0, idx + 4);
      const rest = buf.subarray(idx + 4);
      const { method, target } = parseHead(head);
      if (method.toUpperCase() === 'CONNECT') {
        const ci = target.lastIndexOf(':');
        const host = ci > 0 ? target.slice(0, ci) : target;
        const targetPort = ci > 0 ? parseInt(target.slice(ci + 1), 10) : 443;
        if (isTargetHost(host)) {
          if (rest && rest.length) socket.unshift(rest);
          doMitm(socket, host, targetPort);
        } else {
          doTunnel(socket, host, targetPort, rest);
        }
      } else {
        try {
          const url = new URL(target);
          doPlain(socket, url.hostname, url.port ? parseInt(url.port, 10) : 80, head, rest);
        } catch (e) {
          socket.destroy();
        }
      }
    };
    socket.on('data', onData);
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => { /* ignore */ });
    handle(socket);
  });

  return {
    codePromise,
    get captured() { return captured; },
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
    },
    close() {
      try { server.close(); } catch (e) { /* ignore */ }
    },
    destroyAll() {
      for (const s of sockets) { try { s.destroy(); } catch (e) { /* ignore */ } }
    },
  };
}

async function regGet(name) {
  try {
    const { stdout } = await execFileP('reg', ['query', REG_KEY, '/v', name], { windowsHide: true });
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^\\s*' + escaped + '\\s+(\\S+)\\s+(.*)$');
    for (const line of String(stdout).split(/\r?\n/)) {
      const m = line.match(re);
      if (m) return { exists: true, type: m[1], value: m[2].trim() };
    }
    return { exists: false };
  } catch (e) {
    return { exists: false };
  }
}

async function regSet(name, type, value) {
  await execFileP('reg', ['add', REG_KEY, '/v', name, '/t', type, '/d', String(value), '/f'], { windowsHide: true });
}

async function regDel(name) {
  try { await execFileP('reg', ['delete', REG_KEY, '/v', name, '/f'], { windowsHide: true }); } catch (e) { /* ignore */ }
}

async function refreshProxy() {
  try {
    await execFileP('powershell', ['-NoProfile', '-NonInteractive', '-Command', REFRESH_PS], { windowsHide: true });
  } catch (e) { /* ignore */ }
}

async function caPresent() {
  try {
    await execFileP('certutil', ['-user', '-verifystore', 'Root', caThumbprint()], { windowsHide: true });
    return true;
  } catch (e) {
    return false;
  }
}

async function installCa() {
  await execFileP('certutil', ['-addstore', '-user', 'Root', CA_CER], { windowsHide: true });
}

async function removeCa() {
  try {
    await execFileP('certutil', ['-delstore', '-user', 'Root', caThumbprint()], { windowsHide: true });
  } catch (e) { /* ignore */ }
}

function waitForCode(proxy, timeoutSec, signal) {
  return new Promise((resolve, reject) => {
    let done = false;
    let timer = null;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(arg);
    };
    const onAbort = () => finish(reject, new Error('ABORTED'));
    timer = setTimeout(() => finish(reject, new Error('TIMEOUT')), Math.max(5, timeoutSec) * 1000);
    if (signal) {
      if (signal.aborted) { finish(reject, new Error('ABORTED')); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    proxy.codePromise.then((rec) => finish(resolve, rec), (err) => finish(reject, err));
  });
}

function tryBind(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

async function findFreePort(start) {
  for (let p = start; p < start + 100; p += 1) {
    // eslint-disable-next-line no-await-in-loop
    if (await tryBind(p)) return p;
  }
  throw new Error('no free proxy port near ' + start);
}

async function restoreRegistry(previous) {
  const apply = async (name, entry) => {
    if (entry && entry.exists) await regSet(name, entry.type, entry.value);
    else await regDel(name);
  };
  await apply('ProxyEnable', previous.enable);
  await apply('ProxyServer', previous.server);
  await apply('ProxyOverride', previous.override);
}

export async function captureCode({ port = 18000, timeoutSec = 120, signal } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('QQ farm code capture only supports Windows.');
  }
  await ensureCerts();
  let addedCa = false;
  if (!(await caPresent())) {
    await installCa();
    addedCa = true;
  }
  const previous = {
    enable: await regGet('ProxyEnable'),
    server: await regGet('ProxyServer'),
    override: await regGet('ProxyOverride'),
  };
  const actualPort = await findFreePort(port);
  const proxy = createProxy(actualPort);
  let capturedOk = false;
  try {
    await proxy.listen();
    await regSet('ProxyEnable', 'REG_DWORD', '1');
    await regSet('ProxyServer', 'REG_SZ', '127.0.0.1:' + actualPort);
    await regSet('ProxyOverride', 'REG_SZ', 'localhost;127.0.0.1');
    await refreshProxy();
    const record = await waitForCode(proxy, timeoutSec, signal);
    record.port = actualPort;
    capturedOk = true;
    return record;
  } finally {
    proxy.close();
    if (!capturedOk) proxy.destroyAll();
    await restoreRegistry(previous);
    await refreshProxy();
    if (addedCa) await removeCa();
  }
}

export async function proxyPortStatus(port) {
  return new Promise((resolve) => {
    const tester = net.connect({ host: '127.0.0.1', port });
    tester.once('connect', () => { tester.destroy(); resolve(true); });
    tester.once('error', () => resolve(false));
  });
}

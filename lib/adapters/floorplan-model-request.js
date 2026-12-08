const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');

const fail = (code) => Object.assign(new Error('模型连接暂不可用'), { code });
const abortError = () => Object.assign(new Error('模型请求已取消'), { name: 'AbortError', code: 'ABORT_ERR' });
const fakeIPv4 = address => /^198\.(18|19)\./.test(address);

/** Endpoint-scoped connection selection. Only the winning verified connection
 * receives HTTP headers/body; competing sockets never dispatch another POST. */
function createFloorplanModelRequest({
  lookup = dns.lookup,
  connectTLS = options => tls.connect(options),
  connectTCP = options => net.connect(options),
  httpRequest = http.request,
  httpsRequest = https.request,
  later = setTimeout,
  clear = clearTimeout,
  connectTimeoutMs = 15000,
  attemptDelayMs = 250,
  timeoutMs = 120000,
  maxResponseBytes = 2 * 1024 * 1024,
} = {}) {
  function connectEndpoint(url, signal, callback) {
    const host = url.hostname.replace(/^\[|\]$/g, ''), secure = url.protocol === 'https:';
    const port = Number(url.port) || (secure ? 443 : 80);
    let complete = false, addresses = [], next = 0, active = 0, nextTimer;
    const sockets = new Set();
    const remove = () => { clear(deadline); clear(nextTimer); signal?.removeEventListener('abort', onAbort); };
    const finish = (error, winner) => {
      if (complete) { winner?.destroy(); return; }
      complete = true; remove();
      for (const socket of sockets) if (socket !== winner) socket.destroy();
      callback(error, winner);
    };
    const onAbort = () => finish(abortError());
    const deadline = later(() => finish(fail('MODEL_CONNECT_TIMEOUT')), connectTimeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    function attempt() {
      if (complete || next >= addresses.length) return;
      const row = addresses[next++]; active++;
      let socket;
      try {
        const options = { host: row.address, port, family: row.family };
        socket = secure ? connectTLS({ ...options, servername: net.isIP(host) ? undefined : host,
          rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] }) : connectTCP(options);
      } catch { active--; failed(); return; }
      sockets.add(socket);
      socket.once(secure ? 'secureConnect' : 'connect', () => finish(null, socket));
      socket.once('error', () => { sockets.delete(socket); active--; failed(); });
      if (next < addresses.length) nextTimer = later(attempt, attemptDelayMs);
    }
    function failed() {
      if (complete) return;
      clear(nextTimer);
      if (next < addresses.length) attempt();
      else if (!active) finish(fail('MODEL_CONNECT_FAILED'));
    }
    function resolved(error, rows) {
      if (complete) return;
      if (error || !Array.isArray(rows)) { finish(fail('MODEL_DNS_FAILED')); return; }
      const seen = new Set();
      addresses = rows.filter(row => row && [4, 6].includes(row.family) && net.isIP(row.address) === row.family &&
        !seen.has(row.address) && seen.add(row.address)).slice(0, 8);
      // TUN fake IPv4 mappings can accept TCP but stall TLS. Prefer an offered
      // IPv6 route in that case, without global DNS or operating-system changes.
      if (addresses.some(row => row.family === 4 && fakeIPv4(row.address)))
        addresses.sort((a, b) => Number(a.family !== 6) - Number(b.family !== 6));
      if (!addresses.length) { finish(fail('MODEL_DNS_FAILED')); return; }
      attempt();
    }
    if (net.isIP(host)) resolved(null, [{ address: host, family: net.isIP(host) }]);
    else try { lookup(host, { all: true, verbatim: true }, resolved); } catch { resolved(fail('MODEL_DNS_FAILED')); }
  }

  return function floorplanModelRequest(endpoint, options = {}) {
    return new Promise((resolve, reject) => {
      let url;
      try { url = new URL(endpoint); } catch { reject(fail('MODEL_ENDPOINT_INVALID')); return; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        reject(fail('MODEL_ENDPOINT_INVALID')); return;
      }
      const body = options.body ?? '';
      if (!(typeof body === 'string' || Buffer.isBuffer(body)) || Buffer.byteLength(body) > 12 * 1024 * 1024) {
        reject(fail('MODEL_BODY_INVALID')); return;
      }
      const signal = options.signal;
      if (signal?.aborted) { reject(abortError()); return; }
      const secure = url.protocol === 'https:', agent = secure
        ? new https.Agent({ keepAlive: false, maxSockets: 1 })
        : new http.Agent({ keepAlive: false, maxSockets: 1 });
      const connectionController = new AbortController();
      agent.createConnection = (_options, callback) => { connectEndpoint(url, connectionController.signal, callback); };
      let request, response, delivered = false, completed = false;
      const cleanup = () => {
        if (completed) return;
        completed = true; clear(deadline); signal?.removeEventListener('abort', onAbort); connectionController.abort(); agent.destroy();
      };
      const stop = (error) => {
        response?.destroy(error); request?.destroy(error); cleanup();
        if (!delivered) reject(error);
      };
      const onAbort = () => stop(abortError());
      const deadline = later(() => stop(fail('MODEL_REQUEST_TIMEOUT')), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      const headers = { ...options.headers, 'Accept-Encoding': 'identity', 'Content-Length': Buffer.byteLength(body) };
      try {
        request = (secure ? httpsRequest : httpRequest)(url, { method: options.method || 'POST', headers, agent }, incoming => {
          response = incoming;
          try {
          const status = incoming.statusCode || 502;
          if (!Number.isInteger(status) || status < 200 || status > 599) {
            stop(fail('MODEL_STATUS_UNSUPPORTED')); return;
          }
          // Native HTTP does not decompress automatically. Never accidentally
          // parse compressed or unbounded bytes as a valid JSON model response.
          const encoding = String(incoming.headers['content-encoding'] || 'identity').toLowerCase();
          if (encoding !== 'identity') { stop(fail('MODEL_ENCODING_UNSUPPORTED')); return; }
          const iterator = incoming[Symbol.asyncIterator](); let bytes = 0;
          const stream = new ReadableStream({
            async pull(controller) {
              try {
                const chunk = await iterator.next();
                if (chunk.done) { controller.close(); cleanup(); return; }
                bytes += chunk.value.length;
                if (bytes > maxResponseBytes) throw fail('MODEL_RESPONSE_TOO_LARGE');
                controller.enqueue(new Uint8Array(chunk.value));
              } catch (error) { controller.error(error); stop(error); }
            },
            cancel() { stop(abortError()); },
          });
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined)
            responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value));
          const result = new Response([204,205,304].includes(status) ? null : stream, { status, headers: responseHeaders });
          delivered = true;
          resolve(result);
          if ([204,205,304].includes(status)) { incoming.resume(); cleanup(); }
          } catch { stop(fail('MODEL_RESPONSE_INVALID')); }
        });
        request.once('error', error => { if (!delivered) reject(error); cleanup(); });
        request.end(body);
      } catch (error) { stop(error); }
    });
  };
}
module.exports = { createFloorplanModelRequest };

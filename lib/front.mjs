// The emcee as the front door: every request is passed whole to the upstream that
// serves the sites (nginx on a publisher host), streamed both ways.
//
//   app.use(emcee.observe());                                 // who asked — after the response
//   app.use(emcee.front({ upstream: 'http://127.0.0.1:8080' })); // what serves them
//
// A protocol upgrade (WebSocket) never reaches middleware; the same door's
// .upgrade(req, socket, head) carries it, wired from the server's 'upgrade' event.
//
// Mount it ahead of any body parser, CORS or site router: it owns the request from
// here on and never calls next(). Nothing is buffered or rewritten. The Host header
// is kept, so the upstream picks the site as before.
//
// The emcee is the edge: an NLB in front passes TCP through, so this socket is the
// visitor and this process terminated TLS. Whatever X-Forwarded-* a visitor sends is
// theirs to claim and is replaced: X-Forwarded-For is the socket's address and
// X-Forwarded-Proto is whether this hop was https (WordPress reads it to know).
//
// The upstream must trust this hop — on nginx, `set_real_ip_from 127.0.0.1;` with
// `real_ip_header X-Forwarded-For;` — or every visitor reaches it as 127.0.0.1.

import http from 'node:http';

// RFC 9110 §7.6.1 connection-specific headers: they describe one hop, not the request.
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

const strip = (headers) => {
  const named = String(headers.connection || '').toLowerCase().split(',').map((h) => h.trim()).filter(Boolean);
  const out = {};
  for (const [k, v] of Object.entries(headers)) if (!HOP.has(k) && !named.includes(k)) out[k] = v;
  return out;
};

export default function front({ upstream, timeoutMs = 60000 } = {}) {
  if (!upstream) throw new Error('emcee front: no upstream');
  const target = new URL(upstream);
  const agent = new http.Agent({ keepAlive: true });

  // What every forwarded request says about this hop, whatever the visitor claimed.
  const forwarded = (req, headers) => {
    headers['x-forwarded-for'] = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    headers['x-forwarded-proto'] = req.socket.encrypted ? 'https' : 'http';
    return headers;
  };

  const handler = (req, res) => {
    const headers = forwarded(req, strip(req.headers));

    const up = http.request({
      agent, host: target.hostname, port: target.port || 80,
      method: req.method, path: req.originalUrl || req.url, headers,
    });
    up.setTimeout(timeoutMs, () => up.destroy(new Error(`no answer in ${timeoutMs / 1000}s`)));

    up.on('response', (answer) => {
      res.writeHead(answer.statusCode, answer.statusMessage, strip(answer.headers));
      answer.pipe(res);
    });
    up.on('error', (e) => {
      console.error(`[emcee] upstream ${target.host}: ${e.message}`);
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }).end('Bad Gateway');
      else res.destroy();
    });
    // a visitor who leaves mid-response takes the upstream request with them
    res.on('close', () => { if (!res.writableFinished) up.destroy(); });
    req.pipe(up);
  };

  // The same door for a protocol upgrade (WebSocket). Node hands an upgrade to the
  // server's 'upgrade' event, never to middleware, so the host wires this one there:
  //
  //   const door = emcee.front({ upstream });
  //   app.use(door);
  //   server.on('upgrade', (req, socket, head) => door.upgrade(req, socket, head));
  //
  // Connection and Upgrade are kept — on this request they are the request. The
  // upstream's 101 and its headers go back to the visitor as sent, then the two
  // sockets are joined both ways. A refusal is passed back and the socket closed.
  handler.upgrade = (req, socket, head) => {
    const headers = forwarded(req, { ...req.headers });
    const up = http.request({
      agent: false,                             // an upgraded connection is never pooled
      host: target.hostname, port: target.port || 80,
      method: req.method, path: req.url, headers,
    });
    const fail = (e) => {
      if (e) console.error(`[emcee] upgrade upstream ${target.host}: ${e.message}`);
      socket.destroy();
    };
    up.setTimeout(timeoutMs, () => up.destroy(new Error(`no answer in ${timeoutMs / 1000}s`)));

    up.on('upgrade', (answer, upSocket, upHead) => {
      up.setTimeout(0);
      const lines = [`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}`];
      for (let i = 0; i < answer.rawHeaders.length; i += 2) lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      if (upHead?.length) socket.write(upHead);
      if (head?.length) upSocket.write(head);
      upSocket.on('error', () => socket.destroy());
      socket.on('error', () => upSocket.destroy());
      upSocket.on('close', () => socket.destroy());
      socket.on('close', () => upSocket.destroy());
      upSocket.pipe(socket);
      socket.pipe(upSocket);
    });
    up.on('response', (answer) => {           // the upstream declined the upgrade
      socket.end(`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      answer.resume();
    });
    up.on('error', fail);
    socket.on('error', () => up.destroy());
    up.end();
  };

  return handler;
}

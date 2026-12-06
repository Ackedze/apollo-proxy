'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { fetch, readBytes } = require('../src/http-fetch');
const ARCHIVE_LIMIT = 512 * 1024 * 1024;
const RANGE_BYTES = 4 * 1024 * 1024;

function releaseURL(value, repository) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password || url.hash ||
      !url.pathname.startsWith(repository + '/releases/')) throw Error('APP_UPDATE_ORIGIN_INVALID');
  return url;
}

async function openRelease(url, repository, request, options) {
  for (let redirects = 0; redirects <= 6; redirects++) {
    const response = await request(url, { ...options, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    const next = new URL(response.headers.get('location'), url);
    await response.body?.cancel();
    if (redirects === 6 || next.protocol !== 'https:' || next.username || next.password || next.port ||
        !(next.hostname === 'github.com' && next.pathname.startsWith(repository + '/releases/') ||
          ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(next.hostname))) throw Error('APP_UPDATE_REDIRECT_INVALID');
    url = next;
  }
}

async function forwardArchive(first, open, res, headers, abort, progress) {
  const signal = abort.signal;
  const response = first.response;
  if (response.status !== 206) {
    const length = response.headers.has('content-encoding') ? null : response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > ARCHIVE_LIMIT)) {
      await response.body.cancel();
      throw Error('APP_UPDATE_ARCHIVE_SIZE_INVALID');
    }
    if (length !== null) headers['Content-Length'] = length;
    res.writeHead(200, headers);
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > ARCHIVE_LIMIT) throw Error('HTTP_BODY_TOO_LARGE');
      if (chunk.length) progress();
      // Drain upstream continuously; pausing Undici on FIN can crash it (#5360).
      res.write(chunk);
    }
    if (length !== null && size !== Number(length)) throw Error('APP_UPDATE_ARCHIVE_SIZE_INVALID');
    res.end();
    return;
  }
  const match = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
  const total = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(total) || total < 1 || total > ARCHIVE_LIMIT ||
      Number(match[1]) !== Math.min(RANGE_BYTES, total) - 1) throw Error('APP_UPDATE_RANGE_INVALID');
  const tag = response.headers.get('etag');
  const etag = tag && !tag.startsWith('W/') ? tag : null;
  async function rangeBytes(part, start, end) {
    if (part.status !== 206 || part.headers.get('content-range') !== `bytes ${start}-${end}/${total}` ||
        (etag && part.headers.get('etag') !== etag) ||
        (part.headers.has('content-encoding') && part.headers.get('content-encoding') !== 'identity')) throw Error('APP_UPDATE_RANGE_INVALID');
    const chunks = []; let size = 0;
    for await (const chunk of part.body) {
      size += chunk.length;
      if (size > end - start + 1) throw Error('APP_UPDATE_ARCHIVE_SIZE_INVALID');
      if (chunk.length) progress();
      chunks.push(chunk);
    }
    if (size !== end - start + 1) throw Error('APP_UPDATE_ARCHIVE_SIZE_INVALID');
    signal.throwIfAborted();
    return Buffer.concat(chunks, size);
  }
  const firstBytes = await rangeBytes(response, 0, Math.min(RANGE_BYTES, total) - 1);
  const count = Math.ceil(total / RANGE_BYTES), pending = new Map();
  const schedule = index => {
    if (index >= count) return;
    const start = index * RANGE_BYTES, end = Math.min(start + RANGE_BYTES, total) - 1;
    const job = open(first.url, { Range: `bytes=${start}-${end}`, ...(etag ? { 'If-Range': etag } : {}) })
      .then(({ response }) => rangeBytes(response, start, end))
      .then(bytes => ({ bytes }), error => { abort.abort(error); return { error }; });
    pending.set(index, job);
  };
  for (let i = 1; i < Math.min(count, 5); i++) schedule(i);
  res.writeHead(200, { ...headers, 'Content-Length': total });
  // Only four complete chunks can wait for Sparkle; each upstream is fully drained.
  const write = async bytes => { if (!res.write(bytes)) await once(res, 'drain', { signal }); };
  await write(firstBytes);
  for (let i = 1; i < count; i++) {
    const result = await pending.get(i);
    if (result.error) throw result.error;
    pending.delete(i);
    await write(result.bytes);
    schedule(i + 4);
  }
  res.end();
}

async function startTransport({ feedURL, request = fetch, timeoutMs = 180_000 }) {
  const feed = new URL(feedURL);
  const parts = feed.pathname.split('/');
  const repository = '/' + parts[1] + '/' + parts[2];
  releaseURL(feedURL, repository);
  if (!/^\/[\w.-]+\/[\w.-]+\/releases\/(latest\/download|download\/[^/]+)\/appcast\.xml$/.test(feed.pathname) || feed.search) throw Error('APP_UPDATE_FEED_INVALID');
  const nonce = crypto.randomBytes(24).toString('hex');
  const pending = new Set();
  const server = http.createServer(async (req, res) => {
    const local = new URL(req.url, 'http://127.0.0.1');
    if (req.method !== 'GET' || !['/' + nonce + '/feed', '/' + nonce + '/archive'].includes(local.pathname)) { res.writeHead(404).end(); return; }
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), timeoutMs);
    pending.add(abort);
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      const isFeed = local.pathname.endsWith('/feed');
      const url = isFeed ? new URL(feed) : releaseURL(local.searchParams.get('url'), repository);
      const filename = isFeed ? null : url.pathname.split('/').pop();
      if (!isFeed && !/^[A-Za-z0-9._+-]+\.zip$/.test(filename)) throw Error('APP_UPDATE_ARCHIVE_NAME_INVALID');
      const open = (target, extra = {}) => openRelease(target, repository, request, { signal: abort.signal,
        headers: { 'User-Agent': 'ApolloProxyControl', 'Cache-Control': 'no-cache', ...(!isFeed ? { 'Accept-Encoding': 'identity' } : {}), ...extra } });
      const first = await open(url, isFeed ? {} : { Range: `bytes=0-${RANGE_BYTES - 1}`, 'Accept-Encoding': 'identity' });
      const { response } = first;
      if (!response.ok || !response.body) { await response.body?.cancel(); res.writeHead(response.status).end(); return; }
      const headers = { 'Content-Type': isFeed ? 'application/xml' : 'application/zip', 'Cache-Control': 'no-store' };
      // Sparkle chooses its unarchiver from the downloaded filename, not the appcast URL.
      if (filename) headers['Content-Disposition'] = 'attachment; filename="' + filename + '"';
      if (isFeed) {
        const body = await readBytes(response, 4 * 1024 * 1024);
        res.writeHead(200, { ...headers, 'Content-Length': body.length });
        res.end(body);
      } else await forwardArchive(first, open, res, headers, abort, () => timeout.refresh());
    } catch (error) {
      abort.abort(error);
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }).end(error.cause?.code || 'APP_UPDATE_TRANSPORT_FAILED');
      else res.destroy();
    } finally { clearTimeout(timeout); pending.delete(abort); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { baseURL: 'http://127.0.0.1:' + server.address().port + '/' + nonce,
    close() { for (const abort of pending) abort.abort(); server.closeAllConnections(); server.close(); } };
}

if (require.main === module) {
  startTransport({ feedURL: process.argv[2] }).then(transport => {
    process.stdout.write(JSON.stringify({ baseURL: transport.baseURL }) + '\n');
    const stop = () => { transport.close(); process.exit(0); };
    process.stdin.resume(); process.stdin.once('end', stop); process.once('SIGTERM', stop);
  }).catch(() => { console.error('APP_UPDATE_TRANSPORT_START_FAILED'); process.exitCode = 1; });
}
module.exports = { startTransport, releaseURL };

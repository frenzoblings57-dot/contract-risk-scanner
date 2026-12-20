import http from 'node:http';
import { readFileSync } from 'node:fs';
import { scanContract, supportedChains } from './scanner.js';

const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = 32 * 1024;
const VERSION = '1.3.1';
const OPENAPI = readFileSync(new URL('../openapi.json', import.meta.url), 'utf8');

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'cache-control': 'no-store' });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/v1/health')) return send(res, 200, { ok: true, service: 'contract-risk-scanner', version: VERSION });
  if (req.method === 'GET' && req.url === '/v1/version') return send(res, 200, { service: 'contract-risk-scanner', version: VERSION, supportedChains: supportedChains() });
  if (req.method === 'GET' && req.url === '/openapi.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' });
    return res.end(OPENAPI);
  }
  if (req.method !== 'POST' || req.url !== '/v1/scan') return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Use POST /v1/scan.' } });
  try {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return send(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: 'Request body exceeds 32 KiB.' } }); }
    const body = JSON.parse(raw || '{}');
    const result = await scanContract({ chainId: String(body.chainId ?? body.network ?? ''), address: body.contractAddress ?? body.address ?? body.programAddress });
    return send(res, result.ok === false && result.error?.code === 'UNSUPPORTED_CHAIN' ? 400 : 200, result);
  } catch (error) {
    console.error(error);
    return send(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The scan could not be completed.' } });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`contract-risk-scanner listening on ${PORT}`));

export { server };

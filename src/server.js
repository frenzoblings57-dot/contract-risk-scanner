import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanContract, supportedChains } from './scanner.js';
import { pretradeScan } from './pretrade.js';

const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = 32 * 1024;
const VERSION = '1.5.1';
const OPENAPI = readFileSync(new URL('../openapi.json', import.meta.url), 'utf8');

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'cache-control': 'no-store' });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/v1/health')) return send(res, 200, { ok: true, service: 'contract-risk-scanner', version: VERSION });
  if (req.method === 'GET' && req.url === '/v1/version') return send(res, 200, { service: 'contract-risk-scanner', version: VERSION, supportedChains: supportedChains() });
  if (req.method === 'GET' && req.url === '/v1/health/scan-probe') {
    const result = await scanContract({ chainId: '__health_probe__', address: '' });
    if (result.error?.code === 'UNSUPPORTED_CHAIN') return send(res, 200, { ok: true, validation: result.error.code });
    return send(res, 503, { ok: false, error: { code: 'HEALTH_PROBE_FAILED', message: 'Scanner validation probe did not return the expected result.' } });
  }
  if (req.method === 'GET' && req.url === '/openapi.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' });
    return res.end(OPENAPI);
  }
  const isPretrade = req.method === 'POST' && req.url === '/v1/pretrade';
  const isScan = req.method === 'POST' && req.url === '/v1/scan';
  if (!isPretrade && !isScan) return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Use POST /v1/scan or POST /v1/pretrade.' } });
  try {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return send(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: 'Request body exceeds 32 KiB.' } }); }
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { ok: false, error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { ok: false, error: { code: 'INVALID_BODY', message: 'Request body must be a JSON object.' } });
    const chainId = body.chainId ?? body.network;
    if (typeof chainId !== 'string' || !chainId.trim()) return send(res, 400, { ok: false, error: { code: 'INVALID_CHAIN_ID', message: 'chainId is required and must be a string.' } });
    const scanArgs = { chainId: chainId.trim(), address: body.contractAddress ?? body.address ?? body.programAddress };
    const result = isPretrade ? await pretradeScan(scanArgs) : await scanContract(scanArgs);
    return send(res, result.ok === false && ['UNSUPPORTED_CHAIN', 'INVALID_ADDRESS', 'INVALID_CHAIN_ID'].includes(result.error?.code) ? 400 : 200, result);
  } catch (error) {
    console.error(error);
    return send(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The scan could not be completed.' } });
  }
});

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '0.0.0.0', () => console.log(`contract-risk-scanner listening on ${PORT}`));
}

export { server };

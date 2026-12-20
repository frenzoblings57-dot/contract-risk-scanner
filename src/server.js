import http from 'node:http';
import { scanContract } from './scanner.js';

const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = 32 * 1024;

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'cache-control': 'no-store' });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/v1/health')) return send(res, 200, { ok: true, service: 'contract-risk-scanner', version: '1.0.0' });
  if (req.method !== 'POST' || req.url !== '/v1/scan') return send(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Use POST /v1/scan.' } });
  try {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return send(res, 413, { ok: false, error: { code: 'BODY_TOO_LARGE', message: 'Request body exceeds 32 KiB.' } }); }
    const body = JSON.parse(raw || '{}');
    const result = await scanContract({ chainId: String(body.chainId ?? ''), address: body.contractAddress ?? body.address });
    return send(res, result.ok === false && result.error?.code === 'UNSUPPORTED_CHAIN' ? 400 : 200, result);
  } catch (error) {
    console.error(error);
    return send(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The scan could not be completed.' } });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`contract-risk-scanner listening on ${PORT}`));

export { server };

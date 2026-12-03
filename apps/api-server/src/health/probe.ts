import { readFileSync } from 'node:fs';
import { get } from 'node:https';

const caFile = process.env.FNB_API_TLS_CA;
if (!caFile) throw new Error('Internal API CA is missing');
const request = get({
  host: '127.0.0.1',
  port: Number(process.env.FNB_PORT ?? process.env.PORT ?? '3000'),
  path: '/api/v1/health',
  servername: 'api-server',
  ca: readFileSync(caFile),
  timeout: 3000,
}, (response) => {
  let body = '';
  response.setEncoding('utf8');
  response.on('data', (chunk) => { body += chunk; });
  response.on('error', () => { process.exitCode = 1; });
  response.on('end', () => {
    try {
      if (response.statusCode !== 200 || JSON.parse(body)?.database !== 'connected') process.exitCode = 1;
    } catch { process.exitCode = 1; }
  });
});
request.on('timeout', () => request.destroy(new Error('API health timeout')));
request.on('error', () => { process.exitCode = 1; });

#!/usr/bin/env bash
set -euo pipefail

exec docker compose exec -T api-server node --input-type=commonjs - "${1:-0}" <<'JS'
const { readFileSync } = require('node:fs');
const { get } = require('node:https');

const fail = () => { process.exitCode = 1; };
const caFile = process.env.FNB_API_TLS_CA;
if (!caFile) process.exit(1);

const request = get({
  host: '127.0.0.1',
  port: Number(process.env.FNB_PORT ?? process.env.PORT ?? '3000'),
  path: process.argv[2] === '1' ? '/internal/metrics?reset=1' : '/internal/metrics',
  servername: 'api-server',
  ca: readFileSync(caFile),
  rejectUnauthorized: true,
  timeout: 3000,
}, (response) => {
  let body = '';
  response.setEncoding('utf8');
  response.on('data', (chunk) => { body += chunk; });
  response.on('error', fail);
  response.on('end', () => {
    try {
      if (response.statusCode !== 200 || JSON.parse(body)?.status !== 'ok') return fail();
      process.stdout.write(body);
    } catch {
      fail();
    }
  });
});
request.on('timeout', () => request.destroy());
request.on('error', fail);
JS

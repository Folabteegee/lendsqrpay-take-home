/**
 * Runs the whole product on one host without Docker: 2 API instances, 2 workers and the dashboard, behind one port.
 *
 *   /_api/*   goes to the API instances in turn, with the prefix removed (health checks, webhooks, API clients)
 *   the rest  goes to the dashboard, which calls the API through the same balancer
 *
 * A child that dies is restarted on its own. Build both packages first: see render.yaml.
 */
import { spawn } from 'node:child_process';
import { cpSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8080);
const API_PORTS = [4001, 4002];
const WEB_PORT = 3100;
const PREFIX = '/_api';
const children = new Map();
let stopping = false;

function run(name, cwd, args, env = {}) {
  const startedAt = Date.now();
  const child = spawn(process.execPath, args, { cwd: path.join(root, cwd), env: { ...process.env, ...env }, stdio: 'inherit' });
  children.set(name, child);
  child.on('exit', (code, signal) => {
    children.delete(name);
    if (stopping) return;
    console.error(`${name} exited (${signal ?? code}), restarting`);
    setTimeout(() => !stopping && run(name, cwd, args, env), Date.now() - startedAt < 10_000 ? 5_000 : 500);
  });
}

function runOnce(cwd, args) {
  return new Promise((resolve, reject) => {
    spawn(process.execPath, args, { cwd: path.join(root, cwd), env: process.env, stdio: 'inherit' }).on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${args.join(' ')} exited with ${code}`)),
    );
  });
}

let turn = 0;
function forward(req, res, ports, target) {
  const port = ports[turn++ % ports.length];
  const headers = { ...req.headers, 'x-forwarded-for': req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '' };
  const upstream = http.request({ host: '127.0.0.1', port, path: target, method: req.method, headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    // Not retried on the other instance: a repayment may already have gone through.
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end('{"error":{"code":"UPSTREAM_UNAVAILABLE","message":"Please try again in a moment"}}');
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/** Healthy only when the dashboard and every API instance answer, so a host never switches to a half-working release. */
async function health(res) {
  const urls = [`http://127.0.0.1:${WEB_PORT}/login`, ...API_PORTS.map((port) => `http://127.0.0.1:${port}/health/ready`)];
  const up = await Promise.all(urls.map((url) => fetch(url, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false)));
  res.writeHead(up.every(Boolean) ? 200 : 503, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ web: up[0], api: up.slice(1) }));
}

const balancer = http.createServer((req, res) => {
  const url = req.url ?? '/';
  if (url === '/_health') {
    void health(res);
  } else if (url === PREFIX || url.startsWith(`${PREFIX}/`)) {
    forward(req, res, API_PORTS, url.slice(PREFIX.length) || '/');
  } else {
    forward(req, res, [WEB_PORT], url);
  }
});

const small = '--max-old-space-size=96';
await runOnce('api', ['dist/db/migrate.js', 'latest']);
if (process.env.SEED_IF_EMPTY === 'true') {
  await runOnce('api', ['dist/db/seeds/run.js', '--if-empty']);
}
API_PORTS.forEach((port, i) => run(`api-${i + 1}`, 'api', [small, 'dist/server.js'], { PORT: String(port) }));
for (const i of [1, 2]) run(`worker-${i}`, 'api', [small, 'dist/worker.js']);
// The standalone build leaves static files for the host to copy, as web/Dockerfile does.
cpSync(path.join(root, 'web/.next/static'), path.join(root, 'web/.next/standalone/.next/static'), { recursive: true });
run('web', 'web/.next/standalone', ['--max-old-space-size=160', 'server.js'], {
  PORT: String(WEB_PORT),
  HOSTNAME: '127.0.0.1',
  API_URL: `http://127.0.0.1:${PORT}${PREFIX}`,
});
if (process.env.ADJUTOR_MOCK === 'true') {
  run('adjutor-mock', 'tools/adjutor-mock', [small, 'server.mjs'], { PORT: '4010' });
}
balancer.listen(PORT, () => console.log(`listening on ${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopping = true;
    balancer.close();
    for (const child of children.values()) child.kill(signal); // each finishes what it is doing first
    const timer = setInterval(() => children.size === 0 && (clearInterval(timer), process.exit(0)), 200);
  });
}

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function createStaticServer(rootDir = ROOT_DIR) {
  const resolvedRoot = path.resolve(rootDir);

  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname === '/') {
        pathname = '/index.html';
      }

      const targetPath = path.resolve(resolvedRoot, `.${pathname}`);
      if (!targetPath.startsWith(resolvedRoot + path.sep) && targetPath !== resolvedRoot) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      const stat = await fs.stat(targetPath);
      if (!stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = await fs.readFile(targetPath);

      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      }
    }
  });
}

const BROWSER_UNSAFE_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697,
  10080,
]);

function nextSafePort(candidate) {
  let port = candidate;
  while (BROWSER_UNSAFE_PORTS.has(port)) {
    port += 1;
  }
  return port;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const DEFAULT_PORT = 3000;
  const parsedPort = Number.parseInt(process.env.PORT || String(DEFAULT_PORT), 10);
  let currentPort =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : DEFAULT_PORT;

  if (BROWSER_UNSAFE_PORTS.has(currentPort)) {
    process.stderr.write(
      `[warn] Port ${currentPort} is blocked by browsers (ERR_UNSAFE_PORT). Switching to ${DEFAULT_PORT}...\n`
    );
    currentPort = DEFAULT_PORT;
  }

  const host = process.env.HOST || '127.0.0.1';
  const server = createStaticServer(ROOT_DIR);
  let retries = 0;

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && retries < 20) {
      const nextPort = nextSafePort(currentPort + 1);
      retries += 1;
      process.stderr.write(
        `[warn] Port ${currentPort} is already in use, switching to ${nextPort}...\n`
      );
      currentPort = nextPort;
      server.listen(currentPort, host);
      return;
    }
    throw err;
  });

  server.on('listening', () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : currentPort;
    process.stdout.write(`Tank Battle server running at http://${host}:${actualPort}\n`);
  });

  server.listen(currentPort, host);
}

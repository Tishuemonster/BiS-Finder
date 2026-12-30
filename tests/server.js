/* Shows the website to the browser tests, with the same security settings as the real one (site/_headers). */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function readHeaders(site) {
  const lines = fs.readFileSync(path.join(site, '_headers'), 'utf8').split('\n');
  return Object.fromEntries(
    lines
      .filter((line) => line.startsWith('  '))
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]),
  );
}

/* Gives { address, close }. */
async function serve(site) {
  const headers = readHeaders(site);
  const files = new Set(fs.readdirSync(site, { recursive: true }).map((name) => name.replaceAll('\\', '/')));
  const server = http.createServer((request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!files.has(name)) return response.writeHead(404).end();
    const type = TYPES[path.extname(name)] || 'application/octet-stream';
    response.writeHead(200, { ...headers, 'Content-Type': type });
    response.end(fs.readFileSync(path.join(site, name)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

module.exports = { serve, readHeaders };

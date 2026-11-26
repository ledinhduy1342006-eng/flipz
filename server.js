const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PORT = parseInt(process.env.PORT || '8787', 10);
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BOOKS_DIR = path.join(DATA_DIR, 'books');
const TMP_DIR = path.join(DATA_DIR, 'tmp');

fs.mkdirSync(BOOKS_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf'
};

function sanitizeId(input) {
  return String(input || '')
    .replace(/[^a-zA-Z0-9\-_]/g, '')
    .slice(0, 48);
}

function getLanIPv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    const lower = name.toLowerCase();
    if (lower.includes('virtual') || lower.includes('vmware') || lower.includes('vethernet') || lower.includes('wsl')) {
      continue;
    }
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        ips.push(info.address);
      }
    }
  }
  return Array.from(new Set(ips));
}

function findLibreOfficeBin() {
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
        'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
      ]
    : ['soffice', 'libreoffice', '/usr/bin/soffice', '/usr/bin/libreoffice'];

  for (const c of candidates) {
    if (c.includes(path.sep) || c.includes('/')) {
      if (fs.existsSync(c)) return c;
    } else {
      return c;
    }
  }
  return null;
}

function isPublicHost(req) {
  if (process.env.RENDER || process.env.PUBLIC_URL) return true;
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1') return false;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
  return true;
}

function readRequestBody(req, maxBytes = 200 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendResponse(res, statusCode, contentType, body, extraHeaders = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''), 'utf8');
  const headers = {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-File-Name',
    ...extraHeaders
  };
  res.writeHead(statusCode, headers);
  res.end(buf);
}

function sendJson(res, statusCode, data) {
  sendResponse(res, statusCode, 'application/json; charset=utf-8', JSON.stringify(data));
}

function handleOfficeConvert(req, res, bodyBuffer) {
  if (!bodyBuffer || bodyBuffer.length === 0) {
    sendJson(res, 400, { error: 'File rỗng hoặc không hợp lệ.' });
    return;
  }

  const rawName = req.headers['x-file-name']
    ? decodeURIComponent(String(req.headers['x-file-name']))
    : 'document.docx';
  const ext = path.extname(rawName).toLowerCase();
  const allowed = ['.docx', '.doc', '.rtf', '.odt', '.pptx', '.ppt', '.ppsx', '.odp'];
  if (!allowed.includes(ext)) {
    sendJson(res, 400, { error: 'Định dạng file không được hỗ trợ. Hãy chọn PDF, Word hoặc PowerPoint.' });
    return;
  }

  const soffice = findLibreOfficeBin();
  if (!soffice) {
    sendJson(res, 500, { error: 'Server chưa cài LibreOffice để chuyển đổi file Word/PowerPoint.' });
    return;
  }

  const jobDir = path.join(TMP_DIR, crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(jobDir, { recursive: true });
  const inPath = path.join(jobDir, 'input' + ext);
  const outPdf = path.join(jobDir, 'input.pdf');
  const profileDir = path.join(jobDir, 'lo_profile');

  try {
    fs.writeFileSync(inPath, bodyBuffer);
  } catch (err) {
    fs.rmSync(jobDir, { recursive: true, force: true });
    sendJson(res, 500, { error: err.message });
    return;
  }

  const args = [
    `--headless`,
    `--norestore`,
    `--invisible`,
    `-env:UserInstallation=file://${profileDir.replace(/\\/g, '/')}`,
    '--convert-to',
    'pdf',
    '--outdir',
    jobDir,
    inPath
  ];

  execFile(soffice, args, { timeout: 120000 }, (err) => {
    try {
      if (err || !fs.existsSync(outPdf)) {
        const msg = err ? err.message : 'Không thể chuyển đổi file sang PDF.';
        sendJson(res, 500, { error: msg });
        return;
      }
      const pdfBytes = fs.readFileSync(outPdf);
      sendResponse(res, 200, 'application/pdf', pdfBytes, {
        'X-FlipZ-Engine': 'libreoffice',
        'Access-Control-Expose-Headers': 'X-FlipZ-Engine'
      });
    } finally {
      try {
        fs.rmSync(jobDir, { recursive: true, force: true });
      } catch (_) {}
    }
  });
}

const server = http.createServer(async (req, res) => {
  const method = (req.method || 'GET').toUpperCase();
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (method === 'OPTIONS') {
    sendResponse(res, 204, 'text/plain', '');
    return;
  }

  if (method === 'GET' && reqPath === '/api/info') {
    const publicMode = isPublicHost(req);
    const ips = publicMode ? [] : getLanIPv4Addresses();
    const primaryIp = ips[0] || '127.0.0.1';
    const proto = req.headers['x-forwarded-proto'] || (publicMode ? 'https' : 'http');
    const hostHeader = req.headers.host || `${primaryIp}:${PORT}`;
    const publicUrl = process.env.PUBLIC_URL || `${proto}://${hostHeader}`;

    sendJson(res, 200, {
      status: 'ok',
      mode: publicMode ? 'public' : 'lan',
      port: PORT,
      lanIp: primaryIp,
      lanUrl: publicMode ? publicUrl : `http://${primaryIp}:${PORT}`,
      localUrl: `http://localhost:${PORT}`,
      publicUrl: publicUrl,
      allIps: ips,
      converters: {
        word: Boolean(findLibreOfficeBin()),
        powerpoint: Boolean(findLibreOfficeBin()),
        libreoffice: Boolean(findLibreOfficeBin())
      }
    });
    return;
  }

  if (method === 'GET' && reqPath === '/api/books') {
    const list = [];
    try {
      for (const entry of fs.readdirSync(BOOKS_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const metaFile = path.join(BOOKS_DIR, entry.name, 'meta.json');
        if (!fs.existsSync(metaFile)) continue;
        try {
          list.push(JSON.parse(fs.readFileSync(metaFile, 'utf8')));
        } catch (_) {}
      }
    } catch (_) {}

    list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    sendJson(res, 200, { books: list });
    return;
  }

  if (method === 'POST' && reqPath === '/api/books') {
    try {
      const body = await readRequestBody(req);
      const payload = JSON.parse(body.toString('utf8'));
      if (!payload || !payload.html) {
        sendJson(res, 400, { error: 'Missing book HTML payload' });
        return;
      }

      let safeId = sanitizeId(payload.id);
      if (!safeId) safeId = crypto.randomBytes(5).toString('hex');

      const title = String(payload.title || 'Untitled Flipbook').trim() || 'Untitled Flipbook';
      const pageCount = parseInt(payload.pageCount || '0', 10) || 0;
      const coverDataUrl = String(payload.coverDataUrl || '');
      const html = String(payload.html);

      const bookDir = path.join(BOOKS_DIR, safeId);
      fs.mkdirSync(bookDir, { recursive: true });
      const htmlPath = path.join(bookDir, 'index.html');
      fs.writeFileSync(htmlPath, html, 'utf8');
      const sizeBytes = fs.statSync(htmlPath).size;

      const meta = {
        id: safeId,
        title,
        pageCount,
        sizeBytes,
        createdAt: new Date().toISOString(),
        coverDataUrl,
        bookPath: `/book/${safeId}`,
        downloadPath: `/book/${safeId}/download`
      };
      fs.writeFileSync(path.join(bookDir, 'meta.json'), JSON.stringify(meta), 'utf8');
      sendJson(res, 200, { ok: true, book: meta });
    } catch (err) {
      const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500;
      sendJson(res, status, { error: err.message });
    }
    return;
  }

  if (method === 'POST' && reqPath === '/api/convert') {
    try {
      const body = await readRequestBody(req);
      handleOfficeConvert(req, res, body);
    } catch (err) {
      const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500;
      sendJson(res, status, { error: err.message });
    }
    return;
  }

  if (method === 'DELETE' && reqPath.startsWith('/api/books/')) {
    const id = sanitizeId(reqPath.slice('/api/books/'.length).replace(/\/+$/, ''));
    if (!id) {
      sendJson(res, 400, { error: 'Invalid book id' });
      return;
    }
    const bookDir = path.join(BOOKS_DIR, id);
    if (fs.existsSync(bookDir)) {
      fs.rmSync(bookDir, { recursive: true, force: true });
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'GET' && reqPath.startsWith('/book/')) {
    const parts = reqPath.slice('/book/'.length).replace(/^\/+|\/+$/g, '').split('/');
    const id = sanitizeId(parts[0]);
    const isDownload = parts[1] && parts[1].toLowerCase() === 'download';
    if (id) {
      const bookDir = path.join(BOOKS_DIR, id);
      const htmlPath = path.join(bookDir, 'index.html');
      if (fs.existsSync(htmlPath)) {
        const data = fs.readFileSync(htmlPath);
        const extra = {};
        if (isDownload) {
          let dlName = `flipz-${id}.html`;
          try {
            const meta = JSON.parse(fs.readFileSync(path.join(bookDir, 'meta.json'), 'utf8'));
            if (meta && meta.title) {
              const slug = String(meta.title).replace(/[^a-zA-Z0-9\-_]+/g, '-').replace(/^-+|-+$/g, '');
              if (slug) dlName = `${slug}-flipz.html`;
            }
          } catch (_) {}
          extra['Content-Disposition'] = `attachment; filename="${dlName}"`;
        }
        sendResponse(res, 200, 'text/html; charset=utf-8', data, extra);
        return;
      }
    }
    sendResponse(res, 404, 'text/plain; charset=utf-8', 'Flipbook not found');
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    let relPath = reqPath.replace(/^\/+/, '');
    if (!relPath) relPath = 'index.html';
    const fullPath = path.resolve(PUBLIC_DIR, relPath);
    if (!fullPath.startsWith(PUBLIC_DIR)) {
      sendResponse(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      return;
    }
    let target = fullPath;
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      target = path.join(target, 'index.html');
    }
    if (!fs.existsSync(target)) {
      sendResponse(res, 404, 'text/plain; charset=utf-8', 'Not Found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const data = method === 'HEAD' ? Buffer.alloc(0) : fs.readFileSync(target);
    const extra = {};
    if (relPath.toLowerCase() === 'sw.js') {
      extra['Service-Worker-Allowed'] = '/';
      extra['Cache-Control'] = 'no-cache';
    } else if (relPath.toLowerCase().startsWith('vendor/')) {
      extra['Cache-Control'] = 'public, max-age=86400';
    }
    sendResponse(res, 200, mime, data, extra);
    return;
  }

  sendResponse(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`FlipZ server listening on http://0.0.0.0:${PORT}`);
});

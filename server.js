'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'projects.json');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 1024 * 1024;
const STATUSES = ['构思', '进行中', '已完成'];
const OPTIONAL_TEXT = ['cover', 'stack', 'completedAt', 'notes'];
const TEXT_LIMIT = 4000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function sendJson(res, code, data) {
  if (code === 204) {
    res.writeHead(204);
    return res.end();
  }
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readProjects() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

async function writeProjects(projects) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(projects, null, 2) + '\n', 'utf8');
  await fs.rename(tmp, DATA_FILE);
}

function cleanText(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > max ? null : trimmed;
}

function validateProject(input, base = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;

  const name = cleanText(input.name, 120);
  const status = input.status;
  const summary = cleanText(input.summary, 500);
  if (!name || !STATUSES.includes(status) || !summary) return null;

  const project = {
    ...base,
    id: base.id || crypto.randomUUID(),
    name,
    status,
    summary,
    public: typeof input.public === 'boolean' ? input.public : (base.public ?? false)
  };

  for (const key of OPTIONAL_TEXT) {
    if (input[key] !== undefined) {
      const val = cleanText(input[key], TEXT_LIMIT);
      if (val === null) return null;
      project[key] = val;
    } else if (base[key] !== undefined) {
      project[key] = base[key];
    }
  }

  if (input.links !== undefined) {
    if (!Array.isArray(input.links)) return null;
    const links = [];
    for (const item of input.links) {
      const url = cleanText(item, 1000);
      if (url === null) return null;
      if (url) {
        try {
          const parsed = new URL(url);
          if (!['http:', 'https:'].includes(parsed.protocol)) return null;
        } catch {
          return null;
        }
        links.push(url);
      }
    }
    project.links = links;
  } else if (base.links !== undefined) {
    project.links = base.links;
  }

  return project;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('无效的 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: '禁止访问' });
  }
  try {
    const data = await fs.readFile(full);
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length
    });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') {
      return sendJson(res, 404, { error: '未找到' });
    }
    throw err;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/projects') {
      if (req.method === 'GET') {
        const projects = await readProjects();
        projects.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
        return sendJson(res, 200, { projects });
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        const project = validateProject(body);
        if (!project) return sendJson(res, 400, { error: '项目名、状态、一句话简介为必填，且状态须为 构思/进行中/已完成' });
        const now = new Date().toISOString();
        project.createdAt = now;
        project.updatedAt = now;
        const projects = await readProjects();
        projects.push(project);
        await writeProjects(projects);
        return sendJson(res, 201, { project });
      }
    }

    const match = /^\/api\/projects\/([^/]+)$/.exec(pathname);
    if (match) {
      const id = match[1];
      const projects = await readProjects();
      const index = projects.findIndex((p) => p.id === id);
      if (index === -1) return sendJson(res, 404, { error: '项目不存在' });

      if (req.method === 'PUT') {
        const body = await readBody(req);
        const project = validateProject(body, projects[index]);
        if (!project) return sendJson(res, 400, { error: '字段校验失败' });
        project.createdAt = projects[index].createdAt;
        project.updatedAt = new Date().toISOString();
        projects[index] = project;
        await writeProjects(projects);
        return sendJson(res, 200, { project });
      }
      if (req.method === 'DELETE') {
        projects.splice(index, 1);
        await writeProjects(projects);
        return sendJson(res, 204, {});
      }
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(req, res, pathname);
    }
    return sendJson(res, 405, { error: '不支持的方法' });
  } catch (err) {
    const code = err.status || 500;
    if (code >= 500) console.error(err);
    return sendJson(res, code, { error: code >= 500 ? '服务器内部错误' : err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`AI_learning 后台已启动：http://127.0.0.1:${PORT}`);
});

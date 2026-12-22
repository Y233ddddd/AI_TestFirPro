'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { exportStaticSite } = require('./export');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.AI_LEARNING_DATA_DIR
  ? path.resolve(process.env.AI_LEARNING_DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'projects.json');
const UPLOAD_DIR = process.env.AI_LEARNING_UPLOAD_DIR
  ? path.resolve(process.env.AI_LEARNING_UPLOAD_DIR) : path.join(ROOT, 'uploads');
const EXPORT_DIR = process.env.AI_LEARNING_EXPORT_DIR
  ? path.resolve(process.env.AI_LEARNING_EXPORT_DIR) : path.join(ROOT, 'dist');
const PORT = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
const MAX_BODY = 5 * 1024 * 1024;
const MAX_IMAGE = 5 * 1024 * 1024;
const STATUSES = ['构思', '进行中', '已完成'];
const OPTIONAL_TEXT = ['stack', 'completedAt', 'notes'];
const TEXT_LIMIT = 4000;
const COVER_RE = /^\/uploads\/[a-f0-9-]+\.(png|jpg|webp)$/;
const UPLOAD_FILE_RE = /^[a-f0-9-]+\.(png|jpg|webp)$/;
const IMAGE_TYPES = {
  'image/png': { ext: 'png', magic: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { ext: 'jpg', magic: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': { ext: 'webp', magic: (b) => b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' }
};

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

  if (input.cover !== undefined) {
    const cover = cleanText(input.cover, 120);
    if (cover === null || (cover && !COVER_RE.test(cover))) return null;
    project.cover = cover;
  } else if (base.cover !== undefined) {
    project.cover = base.cover;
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

function validateBackup(input) {
  if (!Array.isArray(input)) return null;
  const now = new Date().toISOString();
  const seen = new Set();
  const result = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || id.length > 120 || seen.has(id)) return null;
    seen.add(id);
    const validTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
    const base = {
      id,
      createdAt: validTime(raw.createdAt) ? raw.createdAt : now,
      updatedAt: validTime(raw.updatedAt) ? raw.updatedAt : now
    };
    const project = validateProject(raw, base);
    if (!project) return null;
    result.push(project);
  }
  return result;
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

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('文件过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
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

    if (req.method === 'GET' && pathname === '/api/backup') {
      const projects = await readProjects();
      const body = JSON.stringify(projects, null, 2) + '\n';
      const date = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="ai-learning-backup-${date}.json"`,
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
      });
      return res.end(body);
    }

    if (req.method === 'POST' && pathname === '/api/restore') {
      const body = await readBody(req);
      const projects = validateBackup(body);
      if (!projects) return sendJson(res, 400, { error: '备份文件格式无效，未改动现有数据' });
      await writeProjects(projects);
      return sendJson(res, 200, { count: projects.length });
    }

    if (req.method === 'POST' && pathname === '/api/export') {
      const projects = await readProjects();
      const result = await exportStaticSite({
        projects,
        exportDir: EXPORT_DIR,
        uploadDir: UPLOAD_DIR,
        rootDir: ROOT
      });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/uploads') {
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const spec = IMAGE_TYPES[type];
      if (!spec) return sendJson(res, 400, { error: '仅支持 PNG / JPEG / WebP 图片' });
      const buf = await readRaw(req, MAX_IMAGE);
      if (!buf.length || !spec.magic(buf)) return sendJson(res, 400, { error: '图片内容无效' });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      const filename = `${crypto.randomUUID()}.${spec.ext}`;
      await fs.writeFile(path.join(UPLOAD_DIR, filename), buf);
      return sendJson(res, 201, { url: `/uploads/${filename}` });
    }

    const uploadMatch = /^\/uploads\/([^/]+)$/.exec(pathname);
    if (uploadMatch && (req.method === 'GET' || req.method === 'HEAD')) {
      const filename = uploadMatch[1];
      if (!UPLOAD_FILE_RE.test(filename)) return sendJson(res, 403, { error: '禁止访问' });
      try {
        const data = await fs.readFile(path.join(UPLOAD_DIR, filename));
        const ext = path.extname(filename).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext],
          'Content-Length': data.length,
          'Cache-Control': 'public, max-age=31536000, immutable'
        });
        return res.end(data);
      } catch (err) {
        if (err.code === 'ENOENT') return sendJson(res, 404, { error: '未找到' });
        throw err;
      }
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
  console.log(`AI_learning 后台已启动：http://127.0.0.1:${server.address().port}`);
});

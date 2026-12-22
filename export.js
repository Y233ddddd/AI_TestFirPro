'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const TEMPLATE_DIR = path.join(__dirname, 'export-template');
const COVER_RE = /^\/uploads\/([a-f0-9-]+\.(png|jpg|webp))$/;

function serializeForHtml(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function isSafeUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function toPublicProject(p) {
  const out = {
    id: String(p.id || ''),
    name: String(p.name || ''),
    status: String(p.status || ''),
    summary: String(p.summary || '')
  };
  for (const key of ['stack', 'completedAt', 'notes']) {
    if (typeof p[key] === 'string') out[key] = p[key];
  }
  if (Array.isArray(p.links)) out.links = p.links.filter(isSafeUrl);
  return out;
}

async function exportStaticSite({ projects, exportDir, uploadDir, rootDir = __dirname }) {
  const list = projects
    .filter((p) => p && p.public === true)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  // 全量重建导出目录，避免已取消公开的项目或其封面残留
  await fs.rm(exportDir, { recursive: true, force: true });
  await fs.mkdir(path.join(exportDir, 'covers'), { recursive: true });

  const covers = new Set();
  const payload = [];

  for (const p of list) {
    const item = toPublicProject(p);
    const match = typeof p.cover === 'string' ? COVER_RE.exec(p.cover) : null;
    if (match) {
      const filename = match[1];
      try {
        await fs.copyFile(
          path.join(uploadDir, filename),
          path.join(exportDir, 'covers', filename)
        );
        item.cover = `covers/${filename}`;
        covers.add(filename);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    payload.push(item);
  }

  const html = await fs.readFile(path.join(TEMPLATE_DIR, 'index.html'), 'utf8');
  if (!html.includes('__PROJECT_DATA__')) {
    throw new Error('导出模板缺少数据占位符');
  }
  await Promise.all([
    fs.writeFile(path.join(exportDir, 'index.html'), html.replace('__PROJECT_DATA__', serializeForHtml(payload)), 'utf8'),
    fs.copyFile(path.join(TEMPLATE_DIR, 'styles.css'), path.join(exportDir, 'styles.css')),
    fs.copyFile(path.join(TEMPLATE_DIR, 'app.js'), path.join(exportDir, 'app.js'))
  ]);

  return {
    count: payload.length,
    covers: covers.size,
    dir: path.relative(rootDir, exportDir).replace(/\\/g, '/') || '.'
  };
}

module.exports = { exportStaticSite };

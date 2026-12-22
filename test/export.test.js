'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOo6Pn/HwAGhgMDy+d46QAAAABJRU5ErkJggg==',
  'base64'
);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(env) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const base = `http://127.0.0.1:${port}`;

  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { child, base, stderr: () => stderr };
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  child.kill();
  throw new Error(`服务器启动失败：${stderr}`);
}

async function stopServer(child) {
  child.kill();
  await new Promise((resolve) => child.once('exit', resolve));
}

async function req(base, pathname, options = {}) {
  const res = await fetch(base + pathname, options);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

test('一键导出：只含公开项目、打包封面、noindex、无后台入口、无残留', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-learning-export-'));
  const env = {
    AI_LEARNING_DATA_DIR: path.join(tmp, 'data'),
    AI_LEARNING_UPLOAD_DIR: path.join(tmp, 'uploads'),
    AI_LEARNING_EXPORT_DIR: path.join(tmp, 'dist')
  };
  const { child, base, stderr } = await startServer(env);
  t.after(async () => {
    await stopServer(child);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const upload = async () => {
    const res = await req(base, '/api/uploads', {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: PNG_1X1
    });
    assert.equal(res.status, 201);
    return res.body.url;
  };
  const create = async (payload) => {
    const res = await req(base, '/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(res.status, 201);
    return res.body.project;
  };

  const publicCover = await upload();
  const privateCover = await upload();
  const publicName = '本地 RAG 问答助手 <script>alert(1)</script>';
  await create({
    name: publicName,
    status: '已完成',
    summary: '把文档塞进向量库做问答',
    cover: publicCover,
    stack: 'Python · FAISS',
    links: ['https://github.com/example/rag'],
    completedAt: '2026-12-20',
    notes: '行内代码\n换行复盘',
    public: true
  });
  await create({
    name: '公开但无封面项目',
    status: '构思',
    summary: '只写一句话简介',
    public: true
  });
  await create({
    name: '私密草稿项目',
    status: '进行中',
    summary: '不应对外泄漏',
    cover: privateCover,
    public: false
  });

  const exported = await req(base, '/api/export', { method: 'POST' });
  assert.equal(exported.status, 200);
  assert.equal(exported.body.count, 2);
  assert.equal(exported.body.covers, 1);

  const html = await fs.readFile(path.join(env.AI_LEARNING_EXPORT_DIR, 'index.html'), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(html, /私密草稿项目/);
  assert.doesNotMatch(html, /\/api\//);
  assert.doesNotMatch(html, /\/uploads\//);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /\\u003cscript\\u003ealert\(1\)/);

  const dataMatch = /<script id="project-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(dataMatch, '导出页应内嵌项目数据');
  const data = JSON.parse(dataMatch[1]);
  assert.equal(data.length, 2);
  const rag = data.find((p) => p.name.startsWith('本地 RAG'));
  assert.ok(rag);
  assert.equal(rag.cover, `covers/${path.basename(publicCover)}`);
  assert.deepEqual(rag.links, ['https://github.com/example/rag']);
  assert.ok(!('public' in rag));

  const coverFiles = await fs.readdir(path.join(env.AI_LEARNING_EXPORT_DIR, 'covers'));
  assert.deepEqual(coverFiles, [path.basename(publicCover)]);
  assert.deepEqual(
    await fs.readFile(path.join(env.AI_LEARNING_EXPORT_DIR, 'covers', path.basename(publicCover))),
    PNG_1X1
  );
  for (const name of ['styles.css', 'app.js']) {
    const content = await fs.readFile(path.join(env.AI_LEARNING_EXPORT_DIR, name), 'utf8');
    assert.doesNotMatch(content, /\/api\/|导出静态公开页/);
  }

  // 取消公开后重新导出：旧封面与旧项目不得残留
  const all = await req(base, '/api/projects');
  const ragProject = all.body.projects.find((p) => p.name === publicName);
  const upd = await req(base, `/api/projects/${encodeURIComponent(ragProject.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...ragProject, public: false })
  });
  assert.equal(upd.status, 200);
  const again = await req(base, '/api/export', { method: 'POST' });
  assert.equal(again.body.count, 1);
  assert.equal(again.body.covers, 0);
  assert.deepEqual(await fs.readdir(path.join(env.AI_LEARNING_EXPORT_DIR, 'covers')), []);
  const html2 = await fs.readFile(path.join(env.AI_LEARNING_EXPORT_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html2, /本地 RAG/);
  assert.equal(stderr(), '');
});

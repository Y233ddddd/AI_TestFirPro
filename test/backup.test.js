'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { PNG_1X1, startServer, stopServer, req, tempEnv } = require('./helper');

test('JSON 备份/恢复：含私密项目、可完整还原、非法备份不覆盖', async (t) => {
  const { tmp, env } = await tempEnv();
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
  const jsonPost = (pathname, body) => req(base, pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const cover = await upload();
  const a = await create({
    name: '公开项目 A', status: '已完成', summary: '简介 A', cover,
    stack: 'Node.js · SQLite', links: ['https://example.com/a'],
    completedAt: '2026-12-01', notes: '复盘 A', public: true
  });
  await create({ name: '私密项目 B', status: '构思', summary: '简介 B', public: false });

  const backupRes = await fetch(`${base}/api/backup`);
  assert.equal(backupRes.status, 200);
  assert.match(backupRes.headers.get('content-disposition') || '', /attachment; filename="ai-learning-backup-\d{4}-\d{2}-\d{2}\.json"/);
  const backup = await backupRes.json();
  assert.equal(backup.length, 2);
  assert.ok(backup.some((p) => p.name === '私密项目 B' && p.public === false));
  assert.equal(backup.find((p) => p.id === a.id).cover, cover);

  // 清空后从备份恢复
  assert.equal((await jsonPost('/api/restore', [])).status, 200);
  assert.deepEqual((await req(base, '/api/projects')).body.projects, []);
  const restored = await jsonPost('/api/restore', backup);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.count, 2);
  const list = (await req(base, '/api/projects')).body.projects;
  assert.equal(list.length, 2);
  const restoredA = list.find((p) => p.id === a.id);
  assert.equal(restoredA.name, '公开项目 A');
  assert.equal(restoredA.cover, cover);
  assert.equal(restoredA.createdAt, a.createdAt);
  assert.equal(restoredA.updatedAt, a.updatedAt);
  assert.deepEqual(restoredA.links, ['https://example.com/a']);
  assert.equal(restoredA.public, true);

  // 恢复后导出仍正常
  const exported = await req(base, '/api/export', { method: 'POST' });
  assert.equal(exported.body.count, 1);
  assert.equal(exported.body.covers, 1);

  // 非法备份：非数组、缺必填字段、重复 id，均拒绝且不清空现有数据
  for (const bad of [
    { projects: backup },
    [{ name: '缺字段', status: '构思' }],
    [a, a]
  ]) {
    const res = await jsonPost('/api/restore', bad);
    assert.equal(res.status, 400);
    assert.equal((await req(base, '/api/projects')).body.projects.length, 2);
  }
  assert.equal(stderr(), '');
});

'use strict';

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
  return { status: res.status, body, headers: res.headers };
}

async function tempEnv() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-learning-'));
  return {
    tmp,
    env: {
      AI_LEARNING_DATA_DIR: path.join(tmp, 'data'),
      AI_LEARNING_UPLOAD_DIR: path.join(tmp, 'uploads'),
      AI_LEARNING_EXPORT_DIR: path.join(tmp, 'dist')
    }
  };
}

module.exports = { ROOT, PNG_1X1, startServer, stopServer, req, tempEnv };

'use strict';

const form = document.getElementById('project-form');
const listEl = document.getElementById('project-list');
const countEl = document.getElementById('count');
const msgEl = document.getElementById('form-msg');
const titleEl = document.getElementById('form-title');
const submitBtn = document.getElementById('submit-btn');
const cancelBtn = document.getElementById('cancel-btn');
const coverPreview = document.getElementById('cover-preview');
const coverImg = document.getElementById('cover-img');
const coverClear = document.getElementById('cover-clear');
const coverFile = document.getElementById('f-cover-file');
const exportBtn = document.getElementById('export-btn');
const topMsg = document.getElementById('top-msg');
const backupBtn = document.getElementById('backup-btn');
const restoreBtn = document.getElementById('restore-btn');
const restoreFile = document.getElementById('restore-file');
const fields = {
  name: document.getElementById('f-name'),
  status: document.getElementById('f-status'),
  summary: document.getElementById('f-summary'),
  stack: document.getElementById('f-stack'),
  links: document.getElementById('f-links'),
  completedAt: document.getElementById('f-completedAt'),
  notes: document.getElementById('f-notes'),
  public: document.getElementById('f-public')
};

let projects = [];
let editingId = null;
let coverUrl = '';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

function setMsg(text, isError = false) {
  msgEl.textContent = text;
  msgEl.classList.toggle('error', isError);
}

function setCover(url) {
  coverUrl = url || '';
  if (coverUrl) {
    coverImg.src = coverUrl;
    coverPreview.classList.remove('hidden');
  } else {
    coverImg.removeAttribute('src');
    coverPreview.classList.add('hidden');
  }
}

function resetForm() {
  editingId = null;
  form.reset();
  setCover('');
  titleEl.textContent = '新增项目';
  submitBtn.textContent = '保存项目';
  cancelBtn.classList.add('hidden');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    ...options
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function render() {
  countEl.textContent = String(projects.length);
  if (!projects.length) {
    listEl.innerHTML = '<div class="empty">还没有项目，先记下第一个 AI 练手作品吧。</div>';
    return;
  }
  listEl.innerHTML = projects.map((p) => {
    const links = Array.isArray(p.links) ? p.links : [];
    const stack = (p.stack || '').split(/[·,，、]/).map((s) => s.trim()).filter(Boolean);
    return `
      <article class="card" data-id="${escapeHtml(p.id)}">
        ${p.cover ? `<img class="card-cover" src="${escapeHtml(p.cover)}" alt="${escapeHtml(p.name)} 封面">` : ''}
        <div class="card-top">
          <span class="card-title">${escapeHtml(p.name)}</span>
          <span class="badges">
            <span class="badge status">${escapeHtml(p.status)}</span>
            ${p.public ? '<span class="badge public">公开展示</span>' : ''}
          </span>
        </div>
        <p class="card-summary">${escapeHtml(p.summary)}</p>
        ${stack.length ? `<div class="badges">${stack.map((s) => `<span class="badge">${escapeHtml(s)}</span>`).join('')}</div>` : ''}
        ${links.length ? `<div class="card-links">${links.map((u) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(u)}</a>`).join('')}</div>` : ''}
        ${p.completedAt ? `<div class="card-meta">完成于 ${escapeHtml(p.completedAt)}</div>` : ''}
        ${p.notes ? `<p class="card-notes">${escapeHtml(p.notes)}</p>` : ''}
        <div class="card-actions">
          <button type="button" class="ghost btn-edit">编辑</button>
          <button type="button" class="btn-del btn-remove">删除</button>
        </div>
      </article>
    `;
  }).join('');
}

async function load() {
  try {
    const data = await api('/api/projects');
    projects = data.projects || [];
    render();
  } catch (err) {
    setMsg(err.message, true);
  }
}

coverFile.addEventListener('change', async () => {
  const file = coverFile.files && coverFile.files[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    coverFile.value = '';
    return setMsg('图片不能超过 5MB', true);
  }
  try {
    setMsg('正在上传封面…');
    const res = await fetch('/api/uploads', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '上传失败');
    setCover(data.url);
    setMsg('封面已上传');
  } catch (err) {
    coverFile.value = '';
    setMsg(err.message, true);
  }
});

coverClear.addEventListener('click', () => {
  coverFile.value = '';
  setCover('');
  setMsg('');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const links = fields.links.value.split('\n').map((s) => s.trim()).filter(Boolean);
  const payload = {
    name: fields.name.value.trim(),
    status: fields.status.value,
    summary: fields.summary.value.trim(),
    cover: coverUrl,
    stack: fields.stack.value.trim(),
    links,
    completedAt: fields.completedAt.value,
    notes: fields.notes.value.trim(),
    public: fields.public.checked
  };
  if (!payload.name || !payload.summary) {
    return setMsg('项目名和一句话简介不能为空', true);
  }
  try {
    if (editingId) {
      await api(`/api/projects/${encodeURIComponent(editingId)}`, {
        method: 'PUT', body: JSON.stringify(payload)
      });
      setMsg('已更新');
    } else {
      await api('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
      setMsg('已保存');
    }
    resetForm();
    await load();
  } catch (err) {
    setMsg(err.message, true);
  }
});

cancelBtn.addEventListener('click', () => {
  resetForm();
  setMsg('');
});

function setTopMsg(text, isError = false) {
  topMsg.textContent = text;
  topMsg.classList.toggle('error', isError);
}

backupBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/backup');
    if (!res.ok) throw new Error('下载备份失败');
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'ai-learning-backup.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTopMsg('备份已下载');
  } catch (err) {
    setTopMsg(err.message, true);
  }
});

restoreBtn.addEventListener('click', () => restoreFile.click());

restoreFile.addEventListener('change', async () => {
  const file = restoreFile.files && restoreFile.files[0];
  restoreFile.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return setTopMsg('备份文件不能超过 5MB', true);
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return setTopMsg('不是有效的 JSON 文件', true);
  }
  const count = Array.isArray(data) ? data.length : 0;
  if (!window.confirm(`将用备份中的 ${count} 个项目替换现有全部数据，确定恢复？`)) return;
  try {
    await api('/api/restore', { method: 'POST', body: JSON.stringify(data) });
    setTopMsg(`已恢复 ${count} 个项目`);
    if (editingId) resetForm();
    await load();
  } catch (err) {
    setTopMsg(err.message, true);
  }
});

exportBtn.addEventListener('click', async () => {
  exportBtn.disabled = true;
  setTopMsg('正在导出…');
  try {
    const data = await api('/api/export', { method: 'POST' });
    setTopMsg(`已导出 ${data.count} 个公开项目、${data.covers} 张封面到 ${data.dir}/`);
  } catch (err) {
    setTopMsg(err.message, true);
  } finally {
    exportBtn.disabled = false;
  }
});

listEl.addEventListener('click', async (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  const project = projects.find((p) => p.id === id);
  if (!project) return;

  if (e.target.closest('.btn-edit')) {
    editingId = id;
    fields.name.value = project.name || '';
    fields.status.value = project.status || '构思';
    fields.summary.value = project.summary || '';
    fields.stack.value = project.stack || '';
    fields.links.value = Array.isArray(project.links) ? project.links.join('\n') : '';
    fields.completedAt.value = project.completedAt || '';
    fields.notes.value = project.notes || '';
    fields.public.checked = Boolean(project.public);
    setCover(project.cover || '');
    titleEl.textContent = '编辑项目';
    submitBtn.textContent = '保存修改';
    cancelBtn.classList.remove('hidden');
    setMsg('');
    fields.name.focus();
    return;
  }

  if (e.target.closest('.btn-remove')) {
    if (!window.confirm(`确定删除「${project.name}」？`)) return;
    try {
      await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (editingId === id) resetForm();
      setMsg('已删除');
      await load();
    } catch (err) {
      setMsg(err.message, true);
    }
  }
});

load();

'use strict';

const form = document.getElementById('project-form');
const listEl = document.getElementById('project-list');
const countEl = document.getElementById('count');
const msgEl = document.getElementById('form-msg');
const titleEl = document.getElementById('form-title');
const submitBtn = document.getElementById('submit-btn');
const cancelBtn = document.getElementById('cancel-btn');
const fields = {
  name: document.getElementById('f-name'),
  status: document.getElementById('f-status'),
  summary: document.getElementById('f-summary'),
  public: document.getElementById('f-public')
};

let projects = [];
let editingId = null;

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

function setMsg(text, isError = false) {
  msgEl.textContent = text;
  msgEl.classList.toggle('error', isError);
}

function resetForm() {
  editingId = null;
  form.reset();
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
  listEl.innerHTML = projects.map((p) => `
    <article class="card" data-id="${escapeHtml(p.id)}">
      <div class="card-top">
        <span class="card-title">${escapeHtml(p.name)}</span>
        <span class="badges">
          <span class="badge status">${escapeHtml(p.status)}</span>
          ${p.public ? '<span class="badge public">公开展示</span>' : ''}
        </span>
      </div>
      <p class="card-summary">${escapeHtml(p.summary)}</p>
      <div class="card-actions">
        <button type="button" class="ghost btn-edit">编辑</button>
        <button type="button" class="btn-del btn-remove">删除</button>
      </div>
    </article>
  `).join('');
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

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    name: fields.name.value.trim(),
    status: fields.status.value,
    summary: fields.summary.value.trim(),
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
    fields.public.checked = Boolean(project.public);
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

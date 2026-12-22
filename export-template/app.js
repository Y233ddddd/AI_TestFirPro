'use strict';

const STATUSES = ['构思', '进行中', '已完成'];
const wall = document.getElementById('wall');
const filtersEl = document.getElementById('filters');
const emptyEl = document.getElementById('empty');
const countEl = document.getElementById('count');
const dialog = document.getElementById('detail');
const detailStatus = document.getElementById('detail-status');
const detailBody = document.getElementById('detail-body');
const closeBtn = document.getElementById('detail-close');

let projects = [];
let activeFilter = '全部';
let lastTrigger = null;

try {
  const parsed = JSON.parse(document.getElementById('project-data').textContent);
  projects = Array.isArray(parsed) ? parsed : [];
} catch {
  projects = [];
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function splitStack(value) {
  return String(value || '').split(/[·,，、]/).map((s) => s.trim()).filter(Boolean);
}

function isSafeUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function renderFilters() {
  filtersEl.replaceChildren();
  for (const label of ['全部', ...STATUSES]) {
    const btn = el('button', 'filter', label);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(label === activeFilter));
    btn.addEventListener('click', () => {
      activeFilter = label;
      renderFilters();
      renderWall();
    });
    filtersEl.append(btn);
  }
}

function renderWall() {
  const list = activeFilter === '全部'
    ? projects
    : projects.filter((p) => p.status === activeFilter);

  wall.replaceChildren();
  emptyEl.classList.toggle('hidden', list.length > 0);
  if (!list.length) return;

  for (const p of list) {
    const card = el('button', 'card');
    card.type = 'button';
    if (p.cover) {
      const img = el('img', 'card-cover');
      img.src = p.cover;
      img.alt = `${p.name} 封面`;
      img.loading = 'lazy';
      card.append(img);
    } else {
      card.append(el('div', 'card-cover placeholder'));
    }
    const body = el('div', 'card-body');
    body.append(el('span', 'status', p.status));
    body.append(el('h2', 'card-title', p.name));
    body.append(el('p', 'card-summary', p.summary));
    const stack = splitStack(p.stack);
    if (stack.length) body.append(el('p', 'card-stack', stack.join(' · ')));
    body.append(el('span', 'card-hint', '查看详情 →'));
    card.append(body);
    card.addEventListener('click', () => openDetail(p, card));
    wall.append(card);
  }
}

function openDetail(p, trigger) {
  lastTrigger = trigger;
  detailStatus.textContent = p.status;
  detailBody.replaceChildren();

  if (p.cover) {
    const img = el('img', 'detail-cover');
    img.src = p.cover;
    img.alt = `${p.name} 封面`;
    detailBody.append(img);
  }
  detailBody.append(el('h2', '', p.name));
  detailBody.append(el('p', 'detail-summary', p.summary));

  const stack = splitStack(p.stack);
  if (stack.length) detailBody.append(el('p', 'detail-row', `技术栈 · 模型：${stack.join(' · ')}`));
  if (p.completedAt) detailBody.append(el('p', 'detail-row', `完成于 ${p.completedAt}`));

  const links = Array.isArray(p.links) ? p.links.filter(isSafeUrl) : [];
  for (const url of links) {
    const row = el('p', 'detail-row');
    const a = el('a', '', url);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    row.append(a);
    detailBody.append(row);
  }
  if (p.notes) detailBody.append(el('p', 'detail-notes', p.notes));

  if (!dialog.open) dialog.showModal();
  closeBtn.focus();
}

function closeDetail() {
  if (!dialog.open) return;
  dialog.close();
  if (lastTrigger) lastTrigger.focus();
}

closeBtn.addEventListener('click', closeDetail);
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) closeDetail();
});
dialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeDetail();
});

countEl.textContent = `${projects.length} 个项目`;
renderFilters();
renderWall();

import { showEntryDate } from './entry-date.js';
import { api, isAdmin } from './site.js';
import { preferredMotion, storage } from './site-preferences.js';

const collage = document.querySelector('.collection-eve-collage');
if (collage) {
  const puppetMotionKey = 'yorunote-puppets-paused';
  const siteMotionKey = 'yorunote-motion-v3';
  const syncMotion = () => {
    const wasEnabled = storage.read(puppetMotionKey) === false;
    const paused = storage.read(siteMotionKey) === true || (preferredMotion.matches && !wasEnabled);
    collage.dataset.motion = paused ? 'paused' : 'playing';
  };
  syncMotion();
  preferredMotion.addEventListener('change', syncMotion);
  addEventListener('pageshow', syncMotion);
  addEventListener('storage', event => {
    if (event.key === puppetMotionKey || event.key === siteMotionKey || event.key === null) syncMotion();
  });
}

const $ = id => document.getElementById(id);
const collection = $('collection');
const search = $('search');
const filters = [...document.querySelectorAll('.filter')];
const cardTemplate = $('card-template');
const cards = $('cards');
const pages = $('entry-pages');
const previous = $('previous-page');
const next = $('next-page');
const pageSize = Number(collection.dataset.pageSize);
const onHome = location.pathname === '/';
let category = '';
let currentPage = 1;
let entries = null;
let loadError = '';
let loadVersion = 0;

if (cards.closest('.collection-paper-wall')) {
  function movePaper(event) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    const card = event.target.closest('.card');
    if (!card || (event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) return;
    card.toggleAttribute('data-peeled', event.type === 'pointerover');
  }
  cards.addEventListener('pointerover', movePaper);
  cards.addEventListener('pointerout', movePaper);
}

function syncFilters() {
  for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.category === category));
}

function restoreListState() {
  const query = new URLSearchParams(location.search);
  const requestedCategory = query.get('category') || '';
  category = filters.some(button => button.dataset.category === requestedCategory) ? requestedCategory : '';
  search.value = query.get('q') ?? '';
  const requestedPage = Number(query.get('page'));
  currentPage = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  syncFilters();
}

function listQuery() {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (search.value.trim()) params.set('q', search.value.trim());
  if (currentPage > 1) params.set('page', currentPage);
  return params;
}

function storeListState({ goToPage = false } = {}) {
  const url = new URL(location.href);
  const list = listQuery();
  for (const name of ['category', 'q', 'page']) {
    if (list.has(name)) url.searchParams.set(name, list.get(name));
    else url.searchParams.delete(name);
  }
  if (goToPage && onHome) url.hash = 'collection';
  if (url.href === location.href) return;
  if (goToPage) history.pushState(null, '', url);
  else history.replaceState(null, '', url);
}

function visibleEntries() {
  const term = search.value.trim().toLocaleLowerCase();
  return entries.filter(item => {
    const searchable = [item.title, item.work, item.note].join(' ').toLocaleLowerCase();
    return (!category || item.category === category) && searchable.includes(term);
  });
}

function render() {
  $('retry').hidden = !loadError;
  if (!entries) {
    $('collection-status').textContent = loadError || '正在读取碎碎念…';
    return;
  }
  const count = $('entry-count');
  if (count) count.textContent = entries.length;
  const items = visibleEntries();
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  if (currentPage > pageCount) {
    currentPage = pageCount;
    storeListState();
  }
  $('collection-status').textContent = loadError || (items.length
    ? '共 ' + items.length + ' 条'
    : entries.length ? '这个分区目前没有符合条件的内容。' : '还没有发布碎碎念。');
  pages.hidden = pageCount < 2;
  previous.disabled = currentPage === 1;
  next.disabled = currentPage === pageCount;
  $('page-number').textContent = '第 ' + currentPage + ' / ' + pageCount + ' 页';

  const first = (currentPage - 1) * pageSize;
  const origin = listQuery();
  origin.set('from', onHome ? 'home' : 'collection');
  cards.replaceChildren(...items.slice(first, first + pageSize).map(item => {
    const card = cardTemplate.content.cloneNode(true);
    const img = card.querySelector('img');
    img.src = item.image;
    img.alt = item.title;
    card.querySelector('.card-category').textContent = item.category;
    card.querySelector('.card-work').textContent = item.work;
    showEntryDate(card.querySelector('.card-date'), item.createdAt);
    card.querySelector('h3').textContent = item.title;
    card.querySelector('.card-copy p').textContent = item.note;
    card.querySelector('.card-hit').href = '/posts/' + encodeURIComponent(item.id) + '?' + origin;
    return card;
  }));
}

function changePage(step) {
  currentPage += step;
  storeListState({ goToPage: true });
  render();
  if (onHome) collection.scrollIntoView({ behavior: 'instant' });
  else window.scrollTo({ top: 0, behavior: 'instant' });
  const focusTarget = $('collection-title') ?? collection;
  focusTarget.focus({ preventScroll: true });
}

async function loadEntries() {
  const version = ++loadVersion;
  loadError = '';
  render();
  try {
    const fresh = [];
    let response;
    do {
      response = await api('entries?offset=' + fresh.length);
      fresh.push(...response.entries);
    } while (response.more && version === loadVersion);
    if (version === loadVersion) entries = fresh;
  } catch (error) {
    if (version === loadVersion) loadError = error.message;
  }
  if (version === loadVersion) render();
}

document.addEventListener('site-admin-change', () => {
  $('new-entry').hidden = !isAdmin();
});
for (const filter of filters) {
  filter.addEventListener('click', () => {
    category = filter.dataset.category;
    currentPage = 1;
    syncFilters();
    storeListState();
    render();
  });
}
search.addEventListener('input', () => {
  currentPage = 1;
  storeListState();
  render();
});
previous.addEventListener('click', () => changePage(-1));
next.addEventListener('click', () => changePage(1));
addEventListener('popstate', () => {
  restoreListState();
  render();
});
$('retry').addEventListener('click', loadEntries);
$('new-entry').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { openEntryEditor } = await import('./entry-editor.js');
    if (isAdmin()) openEntryEditor(null, () => {
      search.value = '';
      filters[0].click();
      loadEntries();
    });
  } catch (error) {
    console.error(error);
    $('collection-status').textContent = '编辑器加载失败，请重试。';
  } finally {
    button.disabled = false;
  }
});

restoreListState();
loadEntries();

import { showEntryDate } from './entry-date.js';
import { safeLink } from './body-links.js';
import { api, adminHeaders, isAdmin } from './site.js';
import { layoutItems, pictureSize } from './image-layout.js';
import { bindPointerDrag } from './pointer-drag.js';

const $ = id => document.getElementById(id);
const post = $('post-body');
const status = $('post-status');
const actions = $('post-actions');
const viewer = $('image-viewer');
const viewerImage = $('viewer-image');
const touchPointer = matchMedia('(pointer: coarse)');
const id = location.pathname.match(/^\/posts\/([\da-f-]{36})\/?$/)?.[1];
let entry;

function collectionUrl(category) {
  return '/collection?category=' + encodeURIComponent(category);
}

function backToCollection(category) {
  const params = new URLSearchParams(location.search);
  const source = params.get('from');
  if (source === 'screening') return '/screening?entry=' + entry.id;
  if (source !== 'home' && source !== 'collection') return collectionUrl(category);
  const state = new URLSearchParams();
  for (const name of ['category', 'q', 'page']) {
    if (params.has(name)) state.set(name, params.get(name));
  }
  const query = state.size ? '?' + state : '';
  return source === 'home' ? '/' + query + '#collection' : '/collection' + query;
}

function appendPostText(note, block) {
  let offset = 0;
  const parts = block.text.split(/(\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*)/);
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index];
    if (part.trim()) {
      const paragraph = document.createElement('p');
      const left = offset + part.length - part.trimStart().length;
      const right = offset + part.trimEnd().length;
      let cursor = left;
      for (const link of block.links ?? []) {
        const start = Math.max(left, link.start);
        const end = Math.min(right, link.end);
        const href = safeLink(link.href);
        if (!href || start < cursor || end <= start) continue;
        const anchor = document.createElement('a');
        anchor.href = href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = block.text.slice(start, end);
        paragraph.append(block.text.slice(cursor, start), anchor);
        cursor = end;
      }
      paragraph.append(block.text.slice(cursor, right));
      note.append(paragraph);
    }
    offset += part.length + (parts[index + 1]?.length ?? 0);
  }
}

function openPhoto(image) {
  if (viewer.open) return;
  viewerImage.src = image.currentSrc || image.src;
  viewerImage.alt = image.alt;
  viewer.showModal();
}

function bindPhotoZoom(button) {
  const image = button.querySelector('img');
  button.addEventListener('dblclick', () => openPhoto(image));
  button.addEventListener('click', event => {
    if (event.detail === 0 || touchPointer.matches) openPhoto(image);
  });
}

bindPhotoZoom($('post-cover-zoom'));

viewer.addEventListener('click', event => {
  if (event.target === viewer) viewer.close();
});
viewer.addEventListener('close', () => viewerImage.removeAttribute('src'));

const layoutToolbar = $('layout-toolbar');
const editLayout = $('edit-layout');
const layoutActions = $('layout-actions');
const layoutSave = $('save-layout');
const note = $('post-note');
let layoutDraft;
let layoutSaving = false;

function applyPictureLayout(figure, layout) {
  if (!layout) {
    delete figure.dataset.pictureAlign;
    delete figure.dataset.pictureWide;
    delete figure.dataset.pictureMobileWrap;
    figure.style.removeProperty('--picture-width');
    return;
  }
  figure.dataset.pictureAlign = layout.align;
  figure.dataset.pictureWide = String(layout.width > 75);
  figure.dataset.pictureMobileWrap = String(layout.width <= 55);
  figure.style.setProperty('--picture-width', layout.width + '%');
}

function currentPictureWidth(figure) {
  const style = getComputedStyle(figure);
  return Number.parseFloat(style.getPropertyValue('--picture-width') ||
    style.getPropertyValue('--gallery-default-width')) || 100;
}

function imageButton(label, className, icon) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = icon;
  button.setAttribute('aria-label', label);
  button.title = label;
  return button;
}

function setPictureLayout(block, width, align) {
  block.layout = { width: pictureSize(width), align };
  layoutSave.disabled = false;
}

function movePicture(block, boundary, align) {
  const index = layoutDraft.indexOf(block);
  const destination = boundary > index ? boundary - 1 : boundary;
  const alignmentChanged = align !== (block.layout?.align ?? 'center');
  if (destination === index && !alignmentChanged) return;
  const selector = '[data-layout-index="' + block.index + '"]';
  const width = currentPictureWidth(note.querySelector(selector));
  layoutDraft.splice(index, 1);
  layoutDraft.splice(destination, 0, block);
  if (alignmentChanged) setPictureLayout(block, align !== 'center' && width > 75 ? 55 : width, align);
  layoutSave.disabled = false;
  renderNote();
  const moved = note.querySelector(selector);
  moved.querySelector('.image-drag-handle').focus({ preventScroll: true });
  moved.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function dropSlot(event, figure, horizontal) {
  const hovered = document.elementsFromPoint(event.clientX, event.clientY)
    .map(element => element.closest('[data-layout-index]'))
    .find(block => block && block !== figure && note.contains(block));
  const sameGallery = hovered?.parentElement === figure.parentElement &&
    figure.parentElement.classList.contains('post-gallery');
  if (hovered && (!horizontal || sameGallery)) {
    const { left, top, bottom, width, height } = hovered.getBoundingClientRect();
    const origin = figure.getBoundingClientRect();
    const beside = sameGallery && origin.top < bottom && origin.bottom > top;
    const after = beside ? event.clientX >= left + width / 2 : event.clientY >= top + height / 2;
    return { target: hovered, after, beside };
  }
  if (horizontal) return;

  let slot;
  let nearest = Infinity;
  for (const target of note.querySelectorAll('[data-layout-index]')) {
    if (target === figure) continue;
    const { left, right, top, bottom } = target.getBoundingClientRect();
    const before = Math.abs(event.clientY - top);
    const after = Math.abs(event.clientY - bottom);
    const fromSide = Math.max(0, left - event.clientX, event.clientX - right);
    const distance = Math.hypot(Math.min(before, after), fromSide);
    if (distance >= nearest) continue;
    nearest = distance;
    slot = { target, after: after < before };
  }
  return slot;
}

function addLayoutControls(figure, block, picture) {
  const grip = imageButton('拖动图片调整位置，可用方向键', 'image-drag-handle layout-grip', '⠿');
  const resize = imageButton('拉动边角调整图片大小，可用左右方向键', 'layout-resize', '◢');
  const marker = $('layout-drop');
  let target, boundary, alignment, preview;
  const drag = {
    scrollArea: window,
    move(event, start) {
      if (!preview) {
        const image = picture.querySelector('img');
        preview = new Image();
        preview.src = image.currentSrc || image.src;
        preview.alt = '';
        preview.className = 'layout-drag-preview';
        document.body.append(preview);
        figure.setAttribute('data-layout-dragging', '');
      }
      preview.style.left = event.clientX + 'px';
      preview.style.top = event.clientY + 'px';

      const rect = note.getBoundingClientRect();
      const relative = (event.clientX - rect.left) / rect.width;
      const original = block.layout?.align ?? 'center';
      alignment = Math.abs(event.clientX - start.clientX) < 18 ? original :
        relative < .32 ? 'left' : relative > .68 ? 'right' : 'center';
      const index = layoutDraft.indexOf(block);
      const horizontal = Math.abs(event.clientY - start.clientY) < 14;
      const slot = dropSlot(event, figure, horizontal);
      if (slot?.beside) alignment = original;
      target?.removeAttribute('data-layout-target');
      target = slot?.target ?? figure;
      boundary = slot ? layoutDraft.findIndex(item => item.index === Number(target.dataset.layoutIndex)) + Number(slot.after) : index;
      target.dataset.layoutTarget = slot?.beside ? (slot.after ? 'right' : 'left') :
        slot ? (slot.after ? 'after' : 'before') : alignment;
      marker.textContent = { left: '靠左 · 文字绕排', center: '居中', right: '靠右 · 文字绕排' }[alignment];
    },
    finish(commit) {
      preview.remove();
      preview = undefined;
      figure.removeAttribute('data-layout-dragging');
      target?.removeAttribute('data-layout-target');
      target = undefined;
      marker.textContent = '';
      if (commit && !layoutSaving) movePicture(block, boundary, alignment);
    }
  };
  bindPointerDrag(picture, drag);
  bindPointerDrag(grip, drag);
  grip.addEventListener('keydown', event => {
    if (!event.key.startsWith('Arrow') || layoutSaving) return;
    event.preventDefault();
    const index = layoutDraft.indexOf(block);
    const align = block.layout?.align ?? 'center';
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const boundary = event.key === 'ArrowUp' ? Math.max(0, index - 1) : Math.min(layoutDraft.length, index + 2);
      movePicture(block, boundary, align);
    } else {
      const choices = ['left', 'center', 'right'];
      const step = event.key === 'ArrowLeft' ? -1 : 1;
      movePicture(block, index, choices[Math.max(0, Math.min(2, choices.indexOf(align) + step))]);
    }
  });

  let initialLayout;
  let initialWidth;
  let imageAspect;
  let draftWidth;
  bindPointerDrag(resize, {
    move(event, start) {
      if (initialWidth === undefined) {
        initialLayout = block.layout;
        const bounds = figure.getBoundingClientRect();
        initialWidth = currentPictureWidth(figure);
        imageAspect = bounds.width / Math.max(1, bounds.height);
      }
      const align = initialLayout?.align ?? 'center';
      const centeredSolo = align === 'center' && figure.parentElement === note;
      const direction = align === 'right' ? -1 : centeredSolo ? 2 : 1;
      const horizontal = direction * (event.clientX - start.clientX);
      const vertical = imageAspect * (event.clientY - start.clientY);
      const change = Math.abs(horizontal) >= Math.abs(vertical) ? horizontal : vertical;
      draftWidth = pictureSize(initialWidth + change * 100 / note.clientWidth);
      applyPictureLayout(figure, { width: draftWidth, align });
      marker.textContent = '图片宽度 ' + draftWidth + '%';
    },
    finish(commit) {
      const align = initialLayout?.align ?? 'center';
      if (commit && !layoutSaving) setPictureLayout(block, draftWidth, align);
      else applyPictureLayout(figure, initialLayout);
      initialWidth = undefined;
      marker.textContent = '';
    }
  });
  resize.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || layoutSaving) return;
    event.preventDefault();
    const width = currentPictureWidth(figure);
    setPictureLayout(block, width + (event.key === 'ArrowLeft' ? -5 : 5), block.layout?.align ?? 'center');
    applyPictureLayout(figure, block.layout);
    marker.textContent = '图片宽度 ' + block.layout.width + '%';
  });
  figure.append(grip, resize);
}

function renderNote() {
  note.replaceChildren();
  const blocks = entry.blocks ?? [{ text: entry.note }];
  const ordered = layoutDraft ?? (entry.bodyCoverId || !entry.coverLayout
    ? blocks : layoutItems(blocks, entry.coverLayout));
  const editing = Boolean(layoutDraft);
  $('post-cover').hidden = Boolean(entry.bodyCoverId || entry.coverLayout || editing);
  note.toggleAttribute('data-editing-layout', editing);
  note.toggleAttribute('data-custom-layout', editing || ordered.some(block => block.layout));
  let photos = [];
  function showPhotos() {
    if (photos.length === 1) note.append(photos[0]);
    if (photos.length > 1) {
      const gallery = document.createElement('div');
      gallery.className = 'post-gallery';
      gallery.append(...photos);
      note.append(gallery);
    }
    photos = [];
  }

  for (const block of ordered) {
    if (typeof block.text === 'string') {
      if (!block.text.trim()) continue;
      showPhotos();
      appendPostText(note, block);
      if (editing) note.lastElementChild.dataset.layoutIndex = block.index;
      continue;
    }
    const cover = block.id === 'cover';
    const figure = document.createElement('figure');
    figure.className = 'post-inline-image';
    figure.toggleAttribute('data-layout-cover', cover);
    const image = new Image();
    image.src = cover ? entry.image : block.image;
    image.alt = cover ? entry.title : '正文插图';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.draggable = false;
    const picture = editing ? document.createElement('div') :
      imageButton(cover ? '放大文章主图' : '放大正文插图', 'post-image-zoom', '');
    if (editing) {
      picture.className = 'layout-picture';
    } else {
      picture.title = '双击放大图片';
    }
    picture.append(image);
    if (!editing) bindPhotoZoom(picture);
    figure.append(picture);

    if (block.layout) applyPictureLayout(figure, block.layout);
    if (editing) {
      figure.dataset.layoutIndex = block.index;
      addLayoutControls(figure, block, picture);
    }
    photos.push(figure);
  }
  showPhotos();
  note.hidden = !note.childElementCount;
}

function showLayoutControls() {
  const visible = Boolean(entry && isAdmin());
  layoutToolbar.hidden = !visible;
  editLayout.hidden = Boolean(layoutDraft);
  layoutActions.hidden = !layoutDraft;
  $('edit-entry').disabled = Boolean(layoutDraft);
  $('delete-entry').disabled = Boolean(layoutDraft);
}

function closeLayout() {
  layoutDraft = undefined;
  layoutSave.disabled = true;
  $('layout-drop').textContent = '';
  $('layout-error').textContent = '';
  showLayoutControls();
}

editLayout.addEventListener('click', () => {
  const cover = entry.bodyCoverId ? null : entry.coverLayout ?? {};
  layoutDraft = layoutItems(entry.blocks ?? [{ text: entry.note }], cover)
    .map((block, index) => ({ ...block, index }));
  showLayoutControls();
  renderNote();
  note.querySelector('.image-drag-handle')?.focus({ preventScroll: true });
});
$('cancel-layout').addEventListener('click', () => {
  if (layoutSaving) return;
  closeLayout();
  renderNote();
  editLayout.focus();
});
layoutSave.addEventListener('click', async () => {
  if (layoutSave.disabled || layoutSaving) return;
  const body = new FormData();
  body.set('version', entry.layoutVersion ?? '');
  body.set('positions', JSON.stringify(layoutDraft.map(({ index, layout }) => ({ index, layout }))));
  layoutSave.disabled = layoutSaving = true;
  $('cancel-layout').disabled = true;
  note.inert = true;
  $('layout-error').textContent = '';
  try {
    const updated = await api('entries/' + entry.id, { method: 'PATCH', headers: adminHeaders(), body });
    closeLayout();
    renderPost(updated);
    editLayout.focus();
  } catch (error) {
    $('layout-error').textContent = error.message;
    layoutSave.disabled = false;
  } finally {
    layoutSaving = false;
    note.inert = false;
    $('cancel-layout').disabled = false;
  }
});

function renderPost(item) {
  entry = item;
  document.title = item.title + ' · オタクのひみつきち';
  $('post-title').textContent = item.title;
  $('post-category').textContent = item.category;
  $('post-category').href = collectionUrl(item.category);
  const back = $('post-back');
  back.href = backToCollection(item.category);
  if (new URLSearchParams(location.search).get('from') === 'screening') {
    back.lastChild.textContent = ' 返回放映室';
  }
  const work = $('post-work');
  work.textContent = item.work;
  work.hidden = !item.work;
  showEntryDate($('post-date'), item.createdAt);
  if (!item.bodyCoverId) $('post-image').src = item.image;
  $('post-image').alt = item.title;
  const player = $('post-audio');
  const audio = player.querySelector('audio');
  player.hidden = !item.audio;
  if (item.audio) {
    $('post-audio-name').textContent = item.audio.name;
    if (audio.getAttribute('src') !== item.audio.url) audio.src = item.audio.url;
  } else if (audio.hasAttribute('src')) {
    audio.removeAttribute('src');
    audio.load();
  }
  renderNote();
  showLayoutControls();
  $('post-error').textContent = '';
  status.hidden = true;
  actions.hidden = !isAdmin();
  post.hidden = false;
}

$('edit-entry').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { openEntryEditor } = await import('./entry-editor.js');
    if (isAdmin()) openEntryEditor(entry, renderPost);
  } catch (error) {
    console.error(error);
    $('post-error').textContent = '编辑器加载失败，请重试。';
  } finally {
    button.disabled = false;
  }
});
$('delete-entry').addEventListener('click', async event => {
  if (!window.confirm('删除「' + entry.title + '」？')) return;
  const button = event.currentTarget;
  button.disabled = true;
  $('post-error').textContent = '';
  try {
    await api('entries/' + entry.id, { method: 'DELETE', headers: adminHeaders() });
    location.assign(backToCollection(entry.category));
  } catch (error) {
    $('post-error').textContent = error.message;
    button.disabled = false;
  }
});
document.addEventListener('site-admin-change', () => {
  actions.hidden = !isAdmin();
  if (layoutDraft && !isAdmin() && !layoutSaving) {
    closeLayout();
    renderNote();
  }
  showLayoutControls();
});

if (id) {
  api('entries/' + id).then(renderPost).catch(error => {
    status.textContent = error.message;
  });
} else {
  status.textContent = '找不到这篇碎碎念。';
}

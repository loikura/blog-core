import { api, adminHeaders, prepareImage } from './site.js';
import { safeLink } from './body-links.js';
import { bindPointerDrag } from './pointer-drag.js';

const $ = id => document.getElementById(id);
const editor = $('editor');
const form = $('entry-form');
const imageInput = form.elements.namedItem('image');
const categoryInput = form.elements.namedItem('category');
const imagePreview = $('image-preview');
const errorMessage = $('entry-error');
const bodyEditor = $('body-editor');
const inlineInput = $('inline-image-input');
const insertImage = $('insert-image');
const audioOptions = $('audio-options');
const audioInput = form.elements.namedItem('audio');
const removeAudio = form.elements.namedItem('removeAudio');
const maxAudio = 30_000_000;
const uploads = new Map();
const textBlocks = new WeakMap();
const insertLink = $('insert-link');
const insertEmoji = $('insert-emoji');
const linkPanel = $('entry-link-fields');
const emojiPanel = $('entry-emoji-picker');
const linkLabel = $('entry-link-label');
const linkURL = $('entry-link-url');
const applyLink = $('apply-entry-link');
const removeLink = $('remove-entry-link');
let linkSelection;
let emojiSelection;

let editing;
let onSave;
let coverUrl;
let activeText;
let insertion;
let saving = false;

function preview(src) {
  imagePreview.hidden = !src;
  if (src) imagePreview.src = src;
  else imagePreview.removeAttribute('src');
}

function updateAudioOptions() {
  const music = categoryInput.value === '音乐分享';
  audioOptions.hidden = !music;
  audioOptions.disabled = !music;
  const replacing = Boolean(audioInput.files[0]);
  if (replacing) removeAudio.checked = false;
  removeAudio.disabled = replacing;
  $('existing-audio').hidden = !editing?.audio || replacing;
  $('existing-audio-name').textContent = editing?.audio?.name ?? '';
  $('audio-category-hint').hidden = music || !editing?.audio;
}

function linksAfterEdit(links, start, end, insert) {
  const shift = insert.length - (end - start);
  return links.flatMap(link => {
    if (link.end <= start) return [link];
    if (link.start >= end) return [{ ...link, start: link.start + shift, end: link.end + shift }];
    if (link.start <= start && link.end >= end && link.end + shift > link.start && !/[\r\n]/.test(insert)) {
      return [{ ...link, end: link.end + shift }];
    }
    return [];
  });
}

function setText(input, text, links) {
  input.value = text;
  Object.assign(textBlocks.get(input), { text, links });
}

function addText(text = '', links = []) {
  const textarea = document.createElement('textarea');
  textBlocks.set(textarea, {});
  setText(textarea, text, links);
  textarea.rows = 3;
  textarea.maxLength = 4000;
  textarea.placeholder = '写下想记住的文字…';
  textarea.setAttribute('aria-label', '正文段落');
  textarea.addEventListener('focus', () => { activeText = textarea; });
  let editRange;
  textarea.addEventListener('beforeinput', () => {
    editRange = { start: textarea.selectionStart, end: textarea.selectionEnd };
  });
  textarea.addEventListener('input', () => {
    const model = textBlocks.get(textarea);
    const before = model.text;
    const after = textarea.value;
    let start = 0;
    while (start < before.length && before[start] === after[start]) start++;
    let end = before.length;
    let afterEnd = after.length;
    while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
      end--;
      afterEnd--;
    }
    if (editRange) {
      const insertedEnd = after.length - (before.length - editRange.end);
      if (insertedEnd >= editRange.start && before.slice(0, editRange.start) === after.slice(0, editRange.start) &&
          before.slice(editRange.end) === after.slice(insertedEnd)) {
        ({ start, end } = editRange);
        afterEnd = insertedEnd;
      }
      editRange = undefined;
    }
    model.links = linksAfterEdit(model.links, start, end, after.slice(start, afterEnd));
    model.text = after;
  });
  return textarea;
}

function sliceLinks(links, start, end) {
  return links.flatMap(link => {
    const left = Math.max(start, link.start);
    const right = Math.min(end, link.end);
    return left < right ? [{ ...link, start: left - start, end: right - start }] : [];
  });
}

const imageLayouts = new WeakMap();

function imageFrames() {
  return [...bodyEditor.querySelectorAll(':scope > figure[data-inline-id]')];
}

function moveImage(frame, targetIndex, handle) {
  const frames = imageFrames();
  const sourceIndex = frames.indexOf(frame);
  if (sourceIndex === targetIndex || targetIndex < 0 || targetIndex >= frames.length) return;
  // Move pictures between the existing slots, preserving the textarea positions.
  const slots = frames.map(image => {
    const slot = document.createComment('');
    image.before(slot);
    return slot;
  });
  frames.splice(sourceIndex, 1);
  frames.splice(targetIndex, 0, frame);
  slots.forEach((slot, index) => slot.replaceWith(frames[index]));
  handle.focus({ preventScroll: true });
  $('entry-image-order').textContent = '图片已移到第 ' + (targetIndex + 1) + ' 位。';
}

function imageSortHandle(frame) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'image-drag-handle outline';
  button.textContent = '⠿';
  button.title = '拖动调整图片顺序';
  button.setAttribute('aria-label', '调整图片顺序，可用上下方向键');
  let target;
  bindPointerDrag(button, {
    scrollArea: editor,
    move(event) {
      const frames = imageFrames();
      target?.removeAttribute('data-image-drop');
      target = frames.find(candidate => event.clientY < candidate.getBoundingClientRect().bottom) ?? frames.at(-1);
      if (target && target !== frame) target.dataset.imageDrop = '';
    },
    finish(commit) {
      target?.removeAttribute('data-image-drop');
      if (commit && target && !saving) moveImage(frame, imageFrames().indexOf(target), button);
      target = undefined;
    }
  });
  button.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || saving) return;
    event.preventDefault();
    moveImage(frame, imageFrames().indexOf(frame) + (event.key === 'ArrowUp' ? -1 : 1), button);
  });
  return button;
}

function addImage(block) {
  const frame = document.createElement('figure');
  frame.dataset.inlineId = block.id;
  if (block.layout) imageLayouts.set(frame, block.layout);
  frame.className = 'editor-inline-preview';
  const img = document.createElement('img');
  img.src = block.image;
  img.alt = '正文图片预览';
  img.draggable = false;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'outline';
  remove.textContent = '移除图片';
  remove.addEventListener('click', () => {
    const prev = frame.previousElementSibling;
    const next = frame.nextElementSibling;
    const before = prev.value;
    const after = next.value;
    const gap = before && after && !/\s$/.test(before) && !/^\s/.test(after) ? '\n' : '';
    const offset = before.length + gap.length;
    setText(prev, before + gap + after, [
      ...textBlocks.get(prev).links,
      ...textBlocks.get(next).links.map(link => ({ ...link, start: link.start + offset, end: link.end + offset }))
    ]);
    next.remove();
    frame.remove();
    const upload = uploads.get(block.id);
    if (upload) URL.revokeObjectURL(upload.url);
    uploads.delete(block.id);
    prev.focus();
    prev.setSelectionRange(before.length, before.length);
  });
  frame.append(imageSortHandle(frame), img, remove);
  return frame;
}

function showBlocks(item) {
  bodyEditor.replaceChildren(addText());
  for (const block of item?.blocks ?? [{ text: item?.note ?? '' }]) {
    const current = bodyEditor.lastElementChild;
    if (typeof block.text === 'string') {
      const separator = current.value && !/[\r\n]$/.test(current.value) && !/^[\r\n]/.test(block.text) ? '\n' : '';
      const prefix = current.value + separator;
      setText(current, prefix + block.text, [
        ...textBlocks.get(current).links,
        ...(block.links ?? []).map(link => ({ ...link, start: link.start + prefix.length, end: link.end + prefix.length }))
      ]);
    } else {
      bodyEditor.append(addImage(block), addText());
    }
  }
  activeText = bodyEditor.firstElementChild;
}

function clearPreviews() {
  for (const { url } of uploads.values()) URL.revokeObjectURL(url);
  uploads.clear();
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = undefined;
  preview();
  bodyEditor.replaceChildren();
  $('entry-image-order').textContent = '';
  setPanel();
  insertion = linkSelection = emojiSelection = undefined;
}

export function openEntryEditor(item, afterSave) {
  clearPreviews();
  editing = item;
  onSave = afterSave;
  form.reset();
  $('editor-title').textContent = item ? '编辑内容' : '发一条';
  errorMessage.textContent = '';
  $('image-hint').textContent = item ? '选择新图片可替换当前主图。' : '可以单独选主图，也可以用正文第一张图作为主图。';
  if (item) {
    for (const name of ['title', 'work', 'category']) form.elements.namedItem(name).value = item[name];
  }
  showBlocks(item);
  updateAudioOptions();
  preview(item?.image);
  editor.showModal();
}

function textSelection() {
  return { input: activeText, start: activeText.selectionStart, end: activeText.selectionEnd, text: activeText.value };
}

function setPanel(panel = null) {
  linkPanel.hidden = panel !== linkPanel;
  emojiPanel.hidden = panel !== emojiPanel;
  insertLink.setAttribute('aria-expanded', String(!linkPanel.hidden));
  insertEmoji.setAttribute('aria-expanded', String(!emojiPanel.hidden));
}

function replaceSelection(range, text, href) {
  if (!range?.input.isConnected || range.input.value !== range.text) {
    errorMessage.textContent = '正文已变化，请重新选择插入位置。';
    return false;
  }
  const { input, start, end } = range;
  const model = textBlocks.get(input);
  const textLength = [...bodyEditor.querySelectorAll('textarea')].reduce((sum, node) => sum + node.value.length, 0);
  if (textLength - (end - start) + text.length > 4000) {
    errorMessage.textContent = '正文最多 4000 字。';
    return false;
  }
  let links = linksAfterEdit(model.links, start, end, text);
  if (href) {
    const limit = start + text.length;
    links = [
      ...sliceLinks(links, 0, start),
      { start, end: limit, href },
      ...sliceLinks(links, limit, Infinity).map(link => ({ ...link, start: link.start + limit, end: link.end + limit }))
    ];
  }
  input.setRangeText(text, start, end, 'end');
  Object.assign(model, { text: input.value, links });
  errorMessage.textContent = '';
  setPanel();
  input.focus();
  return true;
}

insertLink.addEventListener('click', () => {
  if (!linkPanel.hidden) return setPanel();
  linkSelection = textSelection();
  const { input, start, end, text } = linkSelection;
  const existing = textBlocks.get(input).links.find(link => start >= link.start && end <= link.end &&
    (start !== end || (start >= link.start && start < link.end)));
  if (existing) linkSelection = { ...linkSelection, start: existing.start, end: existing.end, existing };
  linkLabel.value = text.slice(linkSelection.start, linkSelection.end).replace(/\s+/g, ' ');
  linkURL.value = existing?.href ?? '';
  removeLink.hidden = !existing;
  errorMessage.textContent = '';
  setPanel(linkPanel);
  if (linkLabel.value) linkURL.focus();
  else linkLabel.focus();
});

applyLink.addEventListener('click', () => {
  const href = safeLink(linkURL.value);
  if (!href) {
    errorMessage.textContent = '请输入有效的 http:// 或 https:// 链接。';
    linkURL.focus();
    return;
  }
  replaceSelection(linkSelection, linkLabel.value.trim() || href, href);
});
removeLink.addEventListener('click', () => {
  const { input, existing } = linkSelection;
  const model = textBlocks.get(input);
  model.links = model.links.filter(link => link !== existing);
  setPanel();
  input.focus();
});
linkPanel.addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.target.matches('input')) {
    event.preventDefault();
    applyLink.click();
  }
});

for (const [character, label] of [
  ['😊', '微笑'], ['😂', '笑哭'], ['🥹', '感动'], ['😭', '大哭'], ['🤔', '思考'], ['😴', '困了'],
  ['😮', '惊讶'], ['😎', '得意'], ['🥰', '喜欢'], ['🫠', '融化'], ['🐟', '鱼'], ['🐱', '猫咪'],
  ['🌸', '樱花'], ['✨', '闪光'], ['💖', '爱心'], ['🎵', '音乐'], ['🎮', '游戏'], ['🔥', '好燃'],
  ['(≧▽≦)', '开心的颜文字'], ['(´▽｀)', '微笑的颜文字'], ['( •̀ ω •́ )✧', '得意的颜文字'], ['(´･ω･`)', '失落的颜文字']
]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = character;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', () => replaceSelection(emojiSelection, character));
  emojiPanel.append(button);
}

insertEmoji.addEventListener('click', () => {
  if (!emojiPanel.hidden) return setPanel();
  emojiSelection = textSelection();
  setPanel(emojiPanel);
  emojiPanel.firstElementChild.focus();
});

insertImage.addEventListener('click', () => {
  setPanel();
  insertion = textSelection();
  inlineInput.click();
});
inlineInput.addEventListener('change', () => {
  const files = [...inlineInput.files];
  inlineInput.value = '';
  if (!files.length || !insertion?.input.isConnected) return;
  if (files.some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 30_000_000)) {
    errorMessage.textContent = '请选择每张 30 MB 以内的 JPEG、PNG 或 WebP 图片。';
    return;
  }
  const { input, start: offset, text } = insertion;
  if (input.value !== text) return;
  const { links } = textBlocks.get(input);
  setText(input, text.slice(0, offset), sliceLinks(links, 0, offset));
  const fragment = document.createDocumentFragment();
  for (const file of files) {
    const id = crypto.randomUUID();
    const url = URL.createObjectURL(file);
    uploads.set(id, { file, url });
    fragment.append(addImage({ id, image: url }), addText());
  }
  const after = fragment.lastElementChild;
  setText(after, text.slice(offset), sliceLinks(links, offset, text.length));
  input.after(fragment);
  errorMessage.textContent = '';
  after.focus();
  after.setSelectionRange(0, 0);
});

imageInput.addEventListener('change', () => {
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = imageInput.files[0] ? URL.createObjectURL(imageInput.files[0]) : undefined;
  preview(coverUrl ?? editing?.image);
});
categoryInput.addEventListener('change', updateAudioOptions);
audioInput.addEventListener('change', () => {
  if (audioInput.files[0]?.size > maxAudio) {
    audioInput.value = '';
    errorMessage.textContent = '音频不能超过 30 MB。';
  } else {
    errorMessage.textContent = '';
  }
  updateAudioOptions();
});
editor.addEventListener('close', () => {
  if (!editor.open) clearPreviews();
});
editor.addEventListener('cancel', event => {
  if (saving) event.preventDefault();
  else if (!linkPanel.hidden || !emojiPanel.hidden) {
    event.preventDefault();
    setPanel();
    activeText?.focus();
  }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (saving) return;
  const item = editing;
  const saved = onSave;
  const submit = event.submitter;
  const cancelButtons = [...editor.querySelectorAll('[data-close]')];
  saving = true;
  submit.disabled = true;
  cancelButtons.forEach(button => { button.disabled = true; });
  errorMessage.textContent = '';
  let updated;
  try {
    const body = new FormData(form);
    const blocks = [...bodyEditor.children].map(node => {
      if (node.dataset.inlineId) return { id: node.dataset.inlineId, layout: imageLayouts.get(node) };
      const { text, links } = textBlocks.get(node);
      return links.length ? { text, links } : { text };
    });
    if (blocks.reduce((length, block) => length + (block.text?.length ?? 0), 0) > 4000) {
      throw new Error('正文最多 4000 字。');
    }
    body.set('blocks', JSON.stringify(blocks));
    if (item && Object.hasOwn(item, 'layoutVersion')) body.set('layoutVersion', item.layoutVersion ?? '');
    const inlineFiles = [...uploads].map(([id, upload]) => [id, upload.file]);
    if (imageInput.files[0]) body.set('image', await prepareImage(imageInput.files[0]));
    else body.delete('image');
    if (!audioInput.files[0] || audioOptions.disabled) body.delete('audio');
    for (const [id, file] of inlineFiles) {
      const image = new FormData();
      image.set('image', await prepareImage(file));
      await api('image-drafts/' + id, { method: 'PUT', headers: adminHeaders(), body: image });
    }
    updated = await api(item ? 'entries/' + item.id : 'entries', {
      method: item ? 'PUT' : 'POST', headers: adminHeaders(), body
    });
  } catch (error) {
    errorMessage.textContent = error.message;
    return;
  } finally {
    saving = false;
    submit.disabled = false;
    cancelButtons.forEach(button => { button.disabled = false; });
  }
  editor.close();
  saved(updated);
});

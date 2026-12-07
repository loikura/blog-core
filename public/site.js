export async function prepareImage(file) {
  if (file.size > 30_000_000) throw new Error('请选择小于 30 MB 的图片。');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPEG、PNG 或 WebP 图片。');
  if (file.size <= 1_400_000) return file;
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (const maxSide of [1800, 1300, 900]) {
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .86));
      if (blob?.size <= 1_400_000) return new File([blob], 'collection.webp', { type: blob.type });
    }
    throw new Error('图片压缩后仍过大，请换一张图片。');
  } finally {
    image.close();
  }
}


const sources = [
  ['封面原图', 'https://wallhaven.cc/w/l89r6q'],
  ['白天封面', 'https://wallhaven.cc/w/8gpw3o'],
  ['黄昏封面', 'https://wallhaven.cc/w/7jmx19'],
  ['大肥鱼素材来源', 'https://github.com/PC2005-cloud/dsh-pet'],
  ['Eve 影像', 'https://eveofficial-zingai.com/'],
  ['角色图源', 'https://store.line.me/stickershop/author/1956964/ja']
];

const sourceList = document.querySelector('.site-source-links');
if (sourceList) {
  for (const [label, href] of sources) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    item.append(link);
    sourceList.append(item);
  }
}

const $ = id => document.getElementById(id);
const login = $('login-dialog');
const settings = $('site-settings');
const form = $('site-form');
const bannerInput = form?.elements.namedItem('banner');
const bannerPreview = $('site-banner-preview');
const fields = ['tagline', 'about', 'owner', 'interests', 'contact'];
let authVersion = 0;
let admin = false;
let profile = null;
let profileVersion = 0;
let previewUrl = '';

export async function api(path, options) {
  const response = await fetch('/api/' + path, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || '请求失败，请重试。');
  return payload;
}

export function adminHeaders(key = '') {
  return { 'X-Yorunote-Manage': '1', ...(key && { 'X-Yorunote-Key': key }) };
}

export function isAdmin() { return admin; }

function setAdmin(active) {
  admin = active;
  $('manage-label').textContent = admin ? '退出后台' : '站长入口';
  for (const trigger of document.querySelectorAll('[data-site-edit]')) trigger.hidden = !admin;
  document.dispatchEvent(new Event('site-admin-change'));
}

function applyProfile(values) {
  profile = values;
  for (const text of document.querySelectorAll('[data-site-value]')) {
    const value = values[text.dataset.siteValue] || '';
    text.textContent = value;
    const optional = text.closest('[data-site-optional]');
    if (optional) optional.hidden = !value;
  }
  for (const image of document.querySelectorAll('[data-site-banner]')) image.src = values.banner;
  const status = $('about-status');
  if (status) {
    status.hidden = fields.some(field => field !== 'tagline' && values[field]);
    status.textContent = '站长还没有填写关于小站的资料。';
  }
}

async function readProfile() {
  const version = ++profileVersion;
  const values = await api('site');
  if (version === profileVersion) applyProfile(values);
}

function previewBanner(src = profile?.banner) {
  if (previewUrl && previewUrl !== src) URL.revokeObjectURL(previewUrl);
  previewUrl = src?.startsWith('blob:') ? src : '';
  bannerPreview.src = src || '/media/neon.webp';
}

async function openSettings() {
  if (!isAdmin() || settings.open) return;
  form.reset();
  $('site-error').textContent = '';
  try {
    if (!profile) await readProfile();
    if (!isAdmin() || settings.open) return;
    for (const field of fields) form.elements.namedItem(field).value = profile[field] || '';
    previewBanner();
    settings.showModal();
  } catch (error) {
    $('site-error').textContent = error.message;
    settings.showModal();
  }
}

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
for (const button of document.querySelectorAll('[data-site-edit]')) {
  button.addEventListener('click', openSettings);
}

async function restoreAdmin() {
  const version = authVersion;
  const { authenticated } = await api('admin');
  if (version === authVersion) setAdmin(authenticated);
}

$('manage').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  ++authVersion;
  let message = '';
  try {
    if (isAdmin()) {
      await api('admin', { method: 'DELETE', headers: adminHeaders() });
      setAdmin(false);
      return;
    }
    const access = await api('admin');
    if (access.hosted || access.authenticated) {
      setAdmin(true);
      return;
    }
  } catch (error) {
    message = error.message;
  } finally {
    button.disabled = false;
  }
  $('login-error').textContent = message;
  $('login-form').reset();
  login.showModal();
});

$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = event.submitter;
  const key = $('key').value;
  submit.disabled = true;
  $('login-error').textContent = '';
  try {
    await api('admin', { method: 'POST', headers: adminHeaders(key) });
    ++authVersion;
    setAdmin(true);
    login.close();
  } catch (error) {
    $('login-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
login.addEventListener('close', () => $('login-form').reset());

if (form) {
  bannerInput.addEventListener('change', () => {
    const file = bannerInput.files[0];
    if (file) form.elements.namedItem('resetBanner').checked = false;
    previewBanner(file ? URL.createObjectURL(file) : undefined);
  });
  form.elements.namedItem('resetBanner').addEventListener('change', event => {
    if (event.currentTarget.checked) bannerInput.value = '';
    previewBanner(event.currentTarget.checked ? '/media/neon.webp' : undefined);
  });
  settings.addEventListener('close', () => previewBanner());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    $('site-error').textContent = '';
    try {
      const body = new FormData(form);
      if (bannerInput.files[0]) body.set('banner', await prepareImage(bannerInput.files[0]));
      else body.delete('banner');
      const updated = await api('site', { method: 'PUT', headers: adminHeaders(), body });
      ++profileVersion;
      applyProfile(updated);
      settings.close();
    } catch (error) {
      $('site-error').textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  readProfile().catch(error => {
    const status = $('about-status');
    if (status) status.textContent = error.message;
  });
}


restoreAdmin().catch(() => {});
addEventListener('pageshow', event => {
  if (event.persisted) restoreAdmin().catch(() => {});
});

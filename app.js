'use strict';

const API = window.API_URL;
const TOKEN_KEY = 'filecloud.token';
const CHUNK = 8 * 1024 * 1024;
const $ = (id) => document.getElementById(id);

let token = localStorage.getItem(TOKEN_KEY) || '';
let files = [];

// ---------- helpers ----------

class ApiError extends Error {
  constructor(status, body) {
    super(body.error || `Ошибка ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && token) signOut();
  throw new ApiError(res.status, data);
}

function formatSize(bytes) {
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toLocaleString('ru', { maximumFractionDigits: i && bytes < 100 ? 1 : 0 })} ${units[i]}`;
}

const formatDate = (ms) => new Date(ms).toLocaleString('ru', { dateStyle: 'medium', timeStyle: 'short' });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function showError(node, message) {
  node.textContent = message || '';
  node.hidden = !message;
}

// ---------- login ----------

function showScreen() {
  $('login').hidden = Boolean(token);
  $('app').hidden = !token;
  if (token) loadFiles();
  else $('login-form').elements.login.focus();
}

function signOut() {
  token = '';
  localStorage.removeItem(TOKEN_KEY);
  files = [];
  for (const job of [...jobs]) job.stop();
  $('files').replaceChildren();
  closeViewer();
  $('confirm').close();
  showScreen();
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  button.disabled = true;
  showError($('login-error'));
  try {
    const data = await api('POST', '/api/login', { login: form.elements.login.value.trim(), password: form.elements.password.value });
    token = data.token;
    localStorage.setItem(TOKEN_KEY, token);
    form.reset();
    showScreen();
  } catch (err) {
    showError($('login-error'), err.message);
  } finally {
    button.disabled = false;
  }
});

$('logout').addEventListener('click', () => {
  if (jobs.size && !confirm('Загрузка ещё идёт. Выйти и остановить её?')) return;
  signOut();
});

// ---------- file list ----------

async function loadFiles() {
  try {
    const data = await api('GET', '/api/files');
    files = data.files;
    $('disk').textContent = `Занято ${formatSize(data.disk.used)}, свободно ${formatSize(data.disk.available)}`;
    showError($('list-error'));
    renderFiles();
  } catch (err) {
    showError($('list-error'), err.message);
  }
}

const SORT = {
  new: (a, b) => b.created - a.created,
  old: (a, b) => a.created - b.created,
  name: (a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }),
  size: (a, b) => b.size - a.size,
};

const canView = (file) => /^(video|audio|image)\//.test(file.type) || file.type === 'application/pdf';

function badge(name) {
  const ext = /\.([^.]{1,5})$/.exec(name);
  return el('span', { className: 'badge', ariaHidden: 'true', textContent: ext ? ext[1].toUpperCase() : 'ФАЙЛ' });
}

function renderFiles() {
  const query = $('search').value.trim().toLowerCase();
  const shown = files.filter((f) => f.name.toLowerCase().includes(query)).sort(SORT[$('sort').value]);
  $('files').replaceChildren(...shown.map((file) => {
    const actions = el('div', { className: 'actions' });
    if (canView(file)) {
      const label = { video: 'Смотреть', audio: 'Слушать' }[file.type.split('/')[0]] || 'Открыть';
      actions.append(el('button', { textContent: label, onclick: () => openViewer(file) }));
    }
    actions.append(
      el('a', { className: 'button', textContent: 'Скачать', href: `${API}${file.url}&download` }),
      el('button', { className: 'danger-text', textContent: 'Удалить', onclick: () => askDelete(file) }),
    );
    return el('li', {},
      badge(file.name),
      el('div', { className: 'info' },
        el('p', { className: 'filename', textContent: file.name }),
        el('p', { className: 'muted', textContent: `${formatSize(file.size)}, ${formatDate(file.created)}` })),
      actions);
  }));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = files.length ? 'Ничего не найдено.' : 'Здесь пока нет файлов. Загрузите первый.';
}

$('search').addEventListener('input', renderFiles);
$('sort').addEventListener('change', renderFiles);
// Signed links live for 12 hours; refresh them when the tab is opened again.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && token && !$('viewer').open) loadFiles();
});

// ---------- viewer ----------

function openViewer(file) {
  const src = API + file.url;
  if (file.type === 'application/pdf') {
    window.open(src, '_blank', 'noopener');
    return;
  }
  const kind = file.type.split('/')[0];
  const node = el(kind === 'image' ? 'img' : kind, { src });
  if (kind === 'image') node.alt = file.name;
  else Object.assign(node, { controls: true, autoplay: true, playsInline: true });
  node.addEventListener('error', () => {
    $('viewer-body').replaceChildren(el('p', { className: 'muted', textContent: 'Браузер не может показать этот файл. Скачайте его, чтобы открыть на устройстве.' }));
  });
  $('viewer-name').textContent = file.name;
  $('viewer-body').replaceChildren(node);
  $('viewer').showModal();
}

function closeViewer() {
  $('viewer').close();
}

$('viewer').addEventListener('close', () => {
  const media = $('viewer-body').querySelector('video, audio');
  if (media) {
    media.pause();
    media.removeAttribute('src');
    media.load(); // stop downloading
  }
  $('viewer-body').replaceChildren();
});
$('viewer-close').addEventListener('click', closeViewer);
$('viewer').addEventListener('click', (event) => {
  if (event.target === $('viewer')) closeViewer();
});

// ---------- delete ----------

let deleting = null;

function askDelete(file) {
  deleting = file;
  $('confirm-name').textContent = file.name;
  showError($('confirm-error'));
  $('confirm').showModal();
}

$('confirm-no').addEventListener('click', () => $('confirm').close());
$('confirm-yes').addEventListener('click', async () => {
  const button = $('confirm-yes');
  button.disabled = true;
  try {
    // The server answers only after it has checked that the file is gone from the disk.
    await api('DELETE', `/api/files/${deleting.id}`).catch((err) => {
      if (err.status !== 404) throw err;
    });
    $('confirm').close();
    await loadFiles();
  } catch (err) {
    showError($('confirm-error'), err.message);
  } finally {
    button.disabled = false;
  }
});

// ---------- uploads: one file at a time, in chunks, with automatic resume ----------

const jobs = new Set();
let uploading = false;

class Job {
  constructor(file) {
    this.file = file;
    this.stopped = false;
    this.status = el('p', { className: 'muted', textContent: 'В очереди' });
    this.bar = el('progress', { max: 1, value: 0 });
    this.button = el('button', { textContent: 'Отменить', onclick: () => this.cancel() });
    this.row = el('li', {}, badge(file.name),
      el('div', { className: 'info' }, el('p', { className: 'filename', textContent: file.name }), this.status, this.bar),
      this.button);
    $('uploads').append(this.row);
  }

  stop() {
    this.stopped = true;
    this.xhr?.abort();
    this.wake?.();
    jobs.delete(this);
    this.row.remove();
  }

  async cancel() {
    this.stop();
    if (!this.id) return;
    try {
      await api('DELETE', `/api/uploads/${this.id}`);
      loadFiles();
    } catch (err) {
      if (err.status !== 404) showError($('list-error'), err.message);
    }
  }

  progress(done) {
    const { size } = this.file;
    this.bar.value = size ? done / size : 1;
    const seconds = (performance.now() - this.startedAt) / 1000;
    const speed = (done - this.startedFrom) / seconds;
    let text = `${formatSize(done)} из ${formatSize(size)}`;
    if (seconds > 2 && speed > 0) text += `, ${formatSize(speed)}/с`;
    this.status.textContent = text;
  }

  sendChunk(offset) {
    return new Promise((resolve, reject) => {
      const xhr = (this.xhr = new XMLHttpRequest());
      xhr.open('PATCH', `${API}/api/uploads/${this.id}?offset=${offset}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => this.progress(offset + e.loaded);
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status === 200) resolve(body.received);
        else reject(new ApiError(xhr.status, body));
      };
      xhr.onerror = xhr.onabort = () => reject(new Error('network'));
      xhr.send(this.file.slice(offset, offset + CHUNK));
    });
  }

  pause(ms) {
    return new Promise((resolve) => {
      this.wake = resolve;
      setTimeout(resolve, ms);
    });
  }

  async run() {
    const { file } = this;
    let attempt = 0;
    let offset = null;
    while (!this.stopped) {
      try {
        if (offset === null) {
          if (this.id) offset = (await api('GET', `/api/uploads/${this.id}`)).received;
          else {
            const up = await api('POST', '/api/uploads', { name: file.name, size: file.size, fingerprint: `${file.name}|${file.size}|${file.lastModified}` });
            this.id = up.id;
            offset = up.received;
            if (this.stopped) return void api('DELETE', `/api/uploads/${this.id}`).catch(() => {});
          }
          this.startedAt = performance.now();
          this.startedFrom = offset;
        }
        if (offset >= file.size) return this.finish();
        offset = await this.sendChunk(offset);
        attempt = 0;
      } catch (err) {
        if (this.stopped) return;
        const retry = !err.status || err.status === 409 || (err.status >= 500 && err.status !== 507);
        if (!retry) return this.fail(err.message);
        offset = null;
        const wait = Math.min(30, 2 ** attempt++);
        this.status.textContent = `Связь прервалась. Продолжу через ${wait} с.`;
        await this.pause(wait * 1000);
      }
    }
  }

  finish() {
    jobs.delete(this);
    this.row.remove();
  }

  fail(message) {
    jobs.delete(this);
    this.status.textContent = message;
    this.status.className = 'error';
    this.bar.remove();
    this.button.textContent = 'Скрыть';
    this.button.onclick = () => this.row.remove();
  }
}

async function addFiles(list) {
  for (const file of list) jobs.add(new Job(file));
  if (uploading) return;
  uploading = true;
  try {
    for (let job; token && ([job] = jobs) && job;) {
      await job.run();
      jobs.delete(job);
      if (token) await loadFiles();
    }
  } finally {
    uploading = false;
  }
}

$('picker').addEventListener('change', (event) => {
  addFiles([...event.target.files]);
  event.target.value = '';
});

// The whole page accepts dropped files; otherwise a near miss would open the file instead of uploading it.
addEventListener('dragover', (event) => {
  event.preventDefault();
  $('drop').classList.add('over');
});
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) $('drop').classList.remove('over');
});
addEventListener('drop', (event) => {
  event.preventDefault();
  $('drop').classList.remove('over');
  if (!token) return;
  // A dropped folder has no content of its own and cannot be uploaded as a file.
  const items = [...event.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory);
  addFiles(items.map((i) => i.getAsFile()).filter(Boolean));
});

addEventListener('beforeunload', (event) => {
  if (jobs.size) event.preventDefault();
});

showScreen();

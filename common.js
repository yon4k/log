// log 共通部品:設定・通信・保存・表示の小物(要件定義書 3.2章)
'use strict';

// Worker のURL。設定画面で変えれば、そちらが優先される。合言葉はここに書かない。
const DEFAULT_API = 'https://fancy-bird-0324.oer3263.workers.dev';

// localStorage のキー。アプリ名(log)とログの種類を必ず付ける
const LS = {
  api: 'log.api',
  key: 'log.key',
  k: (kind, name) => `log.${kind}.${name}`,
};

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function apiBase() { return (store.get(LS.api, '') || DEFAULT_API || '').replace(/\/+$/, ''); }

async function api(path, opt = {}) {
  const base = apiBase();
  if (!base) throw new Error('Worker のURLを設定してください');
  let r;
  try {
    r = await fetch(base + path, {
      method: opt.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-App-Key': store.get(LS.key, '') },
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
  } catch {
    throw new Error('通信できません(電波・Worker のURLを確認してください)');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `エラー(${r.status})`);
  return data;
}

// 全件取得(100件ずつ)
async function fetchAll(kind, onProgress) {
  const all = []; let cursor = '';
  do {
    const r = await api(`/${kind}/entries?limit=100` + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    all.push(...r.entries);
    cursor = r.next_cursor;
    if (onProgress) onProgress(all.length);
  } while (cursor);
  return all;
}

// 今日の日付(端末の時刻で)
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 2026-11-30 → { md: '11/30', w: '月', cls: '' }
function dayInfo(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return { md: '日付なし', w: '', cls: '', y: '' };
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  const w = '日月火水木金土'[d.getDay()];
  return { y: m[1], md: `${+m[2]}/${+m[3]}`, w, cls: d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : '' };
}

let toastTimer;
function toast(msg, err = false) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = msg;
  el.classList.toggle('err', !!err);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), err ? 4500 : 2200);
}

// 設定ダイアログ(Worker URL・合言葉・接続テスト)
function openSettings(onSaved) {
  let dlg = $('#settings');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'settings';
    dlg.innerHTML = `
      <h2>設定</h2>
      <p class="muted">この端末にだけ保存されます。log のすべてのページで共通です。</p>
      <div class="field"><label for="setApi">Worker のURL</label>
        <input id="setApi" type="url" autocomplete="off" placeholder="${esc(DEFAULT_API)}"></div>
      <div class="field"><label for="setKey">合言葉</label>
        <input id="setKey" type="password" autocomplete="off"></div>
      <div class="out" id="setOut"></div>
      <div class="actions">
        <button class="btn grow" id="setSave" type="button">保存して接続テスト</button>
        <button class="btn sub" id="setClose" type="button">閉じる</button>
      </div>`;
    document.body.append(dlg);
    $('#setClose', dlg).onclick = () => dlg.close();
    $('#setSave', dlg).onclick = async () => {
      store.set(LS.api, $('#setApi', dlg).value.trim());
      store.set(LS.key, $('#setKey', dlg).value);
      const out = $('#setOut', dlg);
      out.textContent = '確認中…'; out.style.color = '';
      try {
        await api('/ping');
        out.textContent = '接続できました。'; out.style.color = 'var(--ok)';
        if (onSaved) onSaved();
        setTimeout(() => dlg.close(), 700);
      } catch (e) {
        out.textContent = e.message; out.style.color = 'var(--warn)';
      }
    };
  }
  $('#setApi', dlg).value = store.get(LS.api, '') || '';
  $('#setKey', dlg).value = store.get(LS.key, '');
  $('#setOut', dlg).textContent = '';
  dlg.showModal();
}

function needsSetup() { return !store.get(LS.key, ''); }

// アイコン(線だけの単純な図形)
const ICON = {
  flight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M10.6 3.6c0-.9.6-1.6 1.4-1.6s1.4.7 1.4 1.6v5.6l7.1 4.2v2l-7.1-2.1v4.9l2.1 1.6v1.6L12 20.6l-3.5 1v-1.6l2.1-1.6v-4.9L3.5 15.4v-2l7.1-4.2z"/></svg>',
  ship: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 14h16l-2.2 4.6H6.2z"/><path d="M7 14V9h10v5"/><path d="M10 9V6h4v3"/><path d="M3 21c1.5 0 1.5-.8 3-.8s1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8"/></svg>',
  bus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="5" y="3" width="14" height="15" rx="2.5"/><path d="M5 11h14M9 21v-3M15 21v-3"/><circle cx="8.5" cy="14.5" r=".6" fill="currentColor"/><circle cx="15.5" cy="14.5" r=".6" fill="currentColor"/></svg>',
  post: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M6 18V7.5A4.5 4.5 0 0 1 10.5 3h3A4.5 4.5 0 0 1 18 7.5V18z"/><path d="M9 8h6M9 12h6v2.5H9z"/><path d="M9 18v3M15 18v3"/></svg>',
  island: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4.5 16.5c1.6-4 4.3-6.5 7.5-6.5s5.9 2.5 7.5 6.5"/><path d="M10 10.3V5.5M10 5.5c-1.8-.6-3.4 0-4.2 1.4M10 5.5c1.8-.6 3.4 0 4.2 1.4M10 5.5c-.6-1.4.1-2.6 1.4-3"/><path d="M3 20c1.5 0 1.5-.8 3-.8s1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8 1.5-.8 3-.8 1.5.8 3 .8"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};

// 振り返りなど、記録ページ以外から記録を開くときは、必ず確かめてから記録ページへ移る
// (見ているだけのときに、うっかり書き換えないため。編集は記録ページだけでする)
function askEdit() { return confirm('この記録を編集しますか?\n(記録ページで開きます)'); }
// 振り返り・地図から記録ページへ来たときは、保存・削除・取りやめのあと、元のページへ戻る
const hereUrl = () => location.pathname.split('/').pop() + location.search;
const BACK = (() => { const b = new URLSearchParams(location.search).get('back'); return b && /^(view|map)\.html(\?[\w=&%.\-]*)?$/.test(b) ? b : null; })();
function goBack(flash = true) {
  if (!BACK) return false;
  const el = $('.toast');
  try { if (flash && el && el.textContent) sessionStorage.setItem('log.flash', el.textContent); } catch {}
  location.href = BACK;
  return true;
}
function goEdit(id) { if (askEdit()) location.href = 'index.html?edit=' + encodeURIComponent(id) + '&back=' + encodeURIComponent(hereUrl()); }
function goNew(oid) { location.href = 'index.html?oid=' + encodeURIComponent(oid) + '&back=' + encodeURIComponent(hereUrl()); }
// 戻った先で、保存したことを知らせる
try { const f = sessionStorage.getItem('log.flash'); if (f) { sessionStorage.removeItem('log.flash'); setTimeout(() => toast(f), 0); } } catch {}

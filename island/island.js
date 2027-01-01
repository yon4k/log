// 島のページの共通部品:島マスタ、記録の読み込み、島の面
'use strict';

const KIND = 'island';
const KEY = {
  all: LS.k(KIND, 'all'),     // 記録の全件のキャッシュ(トップページと共有)
  sync: LS.k(KIND, 'sync'),   // { full, last }
  draft: LS.k(KIND, 'draft'),
};
const STAYS = ['日帰り', '宿泊'];
const HOWS = ['船', '飛行機', 'その他'];

const entryAsc = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.no || 0) - (b.no || 0);
const entryDesc = (a, b) => entryAsc(b, a);
const plain = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/ヶ/g, 'ケ');

// ---- 島マスタ -------------------------------------------------------------------
// 一覧を書き写した部分を含むので、リポジトリには置かず Worker から合言葉つきで受け取る。
// 端末の IndexedDB に残し、版が変わったときだけ取り直す(郵便局の局マスタと同じ)。
const Isl = {
  v: '', list: [], byId: new Map(),

  set(v, rows) {
    // 列の並びは tools/admin.html の ICOLS と合わせる
    this.list = rows.map(r => ({
      id: r[0], name: r[1], alias: r[2] ? r[2].split('・') : [], pref: r[3], town: r[4], group: r[5],
      law: r[6], legal: r[7] === 'はい', bridge: r[8] === 'はい', count: r[9] === 'はい',
      face: r[10], area: r[11] ? +r[11] : null, lat: r[12] ? +r[12] : null, lon: r[13] ? +r[13] : null,
      main: r[0].startsWith('本-'),
    }));
    this.v = v;
    this.byId = new Map(this.list.map(o => [o.id, o]));
  },
  // 島として選べるもの(本土の行は港・空港のためのもの)
  islands() { return this.list.filter(o => !o.main); },

  db() {
    return new Promise((ok, ng) => {
      const r = indexedDB.open('log-island', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ng(r.error);
    });
  },
  async saved(val) {
    const db = await this.db();
    try {
      return await new Promise((ok, ng) => {
        const s = db.transaction('kv', val ? 'readwrite' : 'readonly').objectStore('kv');
        const r = val ? s.put(val, 'master') : s.get('master');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ng(r.error);
      });
    } finally { db.close(); }
  },
  async unpack(buf) {
    const st = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(st).text());
  },
  async loadSaved() {
    try {
      const s = await this.saved();
      if (!s) return false;
      this.set(s.v, (await this.unpack(s.buf)).rows);
      return true;
    } catch { return false; }
  },
  async update() {
    const { meta } = await api('/island/master?meta=1');
    if (!meta) throw new Error('島マスタがまだありません(管理ページから送ってください)');
    if (meta.v === this.v) return false;
    const r = await fetch(`${apiBase()}/island/master?v=${meta.v}`, { headers: { 'X-App-Key': store.get(LS.key, '') } });
    if (!r.ok) throw new Error('島マスタを読み込めませんでした(送った直後は、1分ほど待ってください)');
    const buf = await r.arrayBuffer();
    this.set(meta.v, (await this.unpack(buf)).rows);
    try { await this.saved({ v: meta.v, buf }); } catch {}
    return true;
  },
};

// ---- 記録 -----------------------------------------------------------------------
// 件数は多くないので、毎回全件を読む。
const Log = {
  all: store.get(KEY.all, []).sort(entryDesc),
  save() { this.all.sort(entryDesc); store.set(KEY.all, this.all); },
  put(e) { const i = this.all.findIndex(x => x.id === e.id); if (i >= 0) this.all[i] = e; else this.all.push(e); },
  upsert(e) { this.put(e); this.save(); },
  remove(id) { this.all = this.all.filter(x => x.id !== id); this.save(); },
  async sync(onProgress) {
    this.all = await fetchAll(KIND, onProgress);
    this.save();
    store.set(KEY.sync, { full: Date.now(), last: Date.now() });
  },
  // その島の上陸(古い順)。exceptId の記録は除く
  landings(iid, exceptId) { return this.all.filter(e => e.iid === iid && e.id !== exceptId).sort(entryAsc); },
  maxNo() { return this.all.reduce((m, e) => Math.max(m, e.no || 0), 0); },
  trips() { return [...new Set(this.all.map(e => e.trip).filter(Boolean))].sort().reverse(); },
};

// ---- 島の面(公開のデータ。island/shape/NN.json) -----------------------------------
const Shapes = {
  got: new Map(),
  load(pc) {
    if (!this.got.has(pc)) this.got.set(pc, fetch(`shape/${pc}.json`).then(r => r.ok ? r.json() : null).catch(() => null));
    return this.got.get(pc);
  },
};

// 島の1行の説明:長崎県 五島市・離島振興法
const islandSub = o => [o.pref + ' ' + o.town, o.group].filter(Boolean).join('・');
// 数えるかどうかの札
const countPill = o => o.count ? '' : `<span class="pill warn">${o.legal ? '架橋(数えない)' : '法定離島でない(数えない)'}</span>`;

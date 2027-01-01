// 島マスタ・島の面の共通部品(島のページと、郵便局の振り返りの「島」タブで使う)
// これだけで動くように、ほかのファイルの名前(KIND・Log など)は使わない。要るのは common.js だけ。
'use strict';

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

// ---- 島の面(公開のデータ。island/shape/NN.json) -----------------------------------
const Shapes = {
  base: new URL('shape/', document.currentScript.src).href, // このファイルと同じ場所の shape/
  got: new Map(),
  load(pc) {
    if (!this.got.has(pc)) this.got.set(pc, fetch(`${this.base}${pc}.json`).then(r => r.ok ? r.json() : null).catch(() => null));
    return this.got.get(pc);
  },
};

// 島の1行の説明:長崎県 五島市・離島振興法
const islandSub = o => [o.pref + ' ' + o.town, o.group].filter(Boolean).join('・');
// 数えるかどうかの札
const countPill = o => o.count ? '' : `<span class="pill warn">${o.legal ? '架橋(数えない)' : '法定離島でない(数えない)'}</span>`;

// ---- 点がどの島か(面から約200m以内も島の中とみなす:海沿いの局のため) --------------
const ISL_TOL = 0.002;
function islPrep(f) {
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  for (const poly of f.geometry.coordinates) for (const [x, y] of poly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { id: f.properties.id, polys: f.geometry.coordinates, bb: [x0 - ISL_TOL * 2, y0 - ISL_TOL, x1 + ISL_TOL * 2, y1 + ISL_TOL] };
}
function inRing(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function nearRing(x, y, r, k) { // 緯度で横を縮めた距離(度)
  let m = Infinity;
  for (let i = 1; i < r.length; i++) {
    const ax = r[i - 1][0] * k, ay = r[i - 1][1], bx = r[i][0] * k, by = r[i][1], px = x * k, py = y;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    m = Math.min(m, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return m;
}
function islandAt(F, lon, lat) {
  const k = Math.cos(lat * Math.PI / 180);
  let best = null, bd = ISL_TOL;
  for (const f of F) {
    const [x0, y0, x1, y1] = f.bb;
    if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
    for (const p of f.polys) {
      if (inRing(lon, lat, p[0]) && !p.slice(1).some(h => inRing(lon, lat, h))) return f.id;
      const d = nearRing(lon, lat, p[0], k);
      if (d < bd) { bd = d; best = f.id; }
    }
  }
  return best;
}


// ---- 局ID → 島ID ---------------------------------------------------------------------
// 局マスタ(list:{id,pref,lat,lon})の局を島の面と重ねる。局マスタと島マスタの版が変わったときだけ計算し直す。
// 局マスタにも島マスタにも書き込まない(面を差し替えれば、判定も新しくなる)
async function officeIslands(list, mv) {
  const key = 'log.post.islOf', v = mv + '|' + Isl.v;
  const c = store.get(key, null);
  if (c && c.v === v) return new Map(Object.entries(c.m));
  const pcOf = new Map();
  for (const o of Isl.islands()) pcOf.set(o.pref, o.id.slice(0, 2));
  const need = [...new Set(list.map(o => pcOf.get(o.pref)).filter(Boolean))];
  const F = new Map();
  let lack = false;
  await Promise.all(need.map(async pc => { const g = await Shapes.load(pc); if (!g) lack = true; F.set(pc, g ? g.features.map(islPrep) : []); }));
  const m = {};
  for (const o of list) {
    const pc = pcOf.get(o.pref);
    if (!pc || o.lat == null || o.lon == null) continue;
    const id = islandAt(F.get(pc), o.lon, o.lat);
    if (id) m[o.id] = id;
  }
  if (!lack) store.set(key, { v, m }); // 面を読めなかった県があれば、残さずに次にまた計算する
  return new Map(Object.entries(m));
}

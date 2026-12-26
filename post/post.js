// 郵便局の2ページ(記録・振り返り)の共通部品:局マスタ、記録の読み込み、住所からの位置
'use strict';

const KIND = 'post';
const KEY = {
  all: LS.k(KIND, 'all'),       // 記録の全件のキャッシュ(トップページと共有)
  sync: LS.k(KIND, 'sync'),     // { full: 全件を読んだ時刻, last: 最後に差分を読んだ時刻 }
  draft: LS.k(KIND, 'draft'),
  mapView: LS.k(KIND, 'mapView'), // 地図の位置と表示の切り替え
  tab: LS.k(KIND, 'viewTab'),
};
const PREFS = '北海道,青森県,岩手県,宮城県,秋田県,山形県,福島県,茨城県,栃木県,群馬県,埼玉県,千葉県,東京都,神奈川県,新潟県,富山県,石川県,福井県,山梨県,長野県,岐阜県,静岡県,愛知県,三重県,滋賀県,京都府,大阪府,兵庫県,奈良県,和歌山県,鳥取県,島根県,岡山県,広島県,山口県,徳島県,香川県,愛媛県,高知県,福岡県,佐賀県,長崎県,熊本県,大分県,宮崎県,鹿児島県,沖縄県'.split(',');

const entryAsc = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.no || 0) - (b.no || 0);
const entryDesc = (a, b) => entryAsc(b, a);
// 全角の英数字・空白を半角にして比べやすくする
const plain = s => String(s ?? '').normalize('NFKC').toLowerCase();
const toCode = s => plain(s).replace(/\D/g, '').slice(0, 5);

// ---- 局マスタ ---------------------------------------------------------------
// 公開できないデータなので、リポジトリには置かず Worker から合言葉つきで受け取る。
// 端末の IndexedDB に残し、版が変わったときだけ取り直す。
const Master = {
  v: '', list: [], byId: new Map(), byCode: new Map(),

  set(v, rows) {
    // 列の並びは tools/admin.html の MCOLS と合わせる
    this.list = rows.map(r => ({
      id: r[0], code: r[1], name: r[2], pref: r[3], town: r[4], addr: r[5], type: r[6], state: r[7], stateDate: r[8],
      lunch: r[9], moves: r[10] ? r[10].split('・') : [], old: r[11], plan: r[12],
      lat: r[13] ? +r[13] : null, lon: r[14] ? +r[14] : null, pos: r[15] || '', jis: r[16] || '', chokin: r[17] || '', opened: (r[18] || '').slice(0, 10), openKind: (r[18] || '').slice(11), shut: r[19] || '', ord: r[16] ? +r[16] : 99999,
    }));
    this.v = v;
    this.byId = new Map(this.list.map(o => [o.id, o]));
    this.byCode = new Map();
    for (const o of this.list) {
      if (!o.code) continue; // 局番号の分からない局(一時閉鎖中)は、番号では探せない
      if (!this.byCode.has(o.code)) this.byCode.set(o.code, []);
      this.byCode.get(o.code).push(o);
    }
    // 同じ番号の局がいくつかあるときは、営業中の局を先に
    for (const L of this.byCode.values()) if (L.length > 1) L.sort((a, b) => (b.state === '営業中') - (a.state === '営業中'));
  },

  db() {
    return new Promise((ok, ng) => {
      const r = indexedDB.open('log-post', 1);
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

  // 端末に残してあるものを読む(通信しない)。あれば true
  async loadSaved() {
    try {
      const s = await this.saved();
      if (!s) return false;
      const d = await this.unpack(s.buf);
      this.set(s.v, d.rows);
      return true;
    } catch { return false; }
  },
  // 新しい版があれば取り直す。取り直したら true
  async update() {
    const { meta } = await api('/post/master?meta=1');
    if (!meta) throw new Error('局マスタがまだありません(管理ページから送ってください)');
    if (meta.v === this.v) return false;
    const r = await fetch(`${apiBase()}/post/master?v=${meta.v}`, { headers: { 'X-App-Key': store.get(LS.key, '') } });
    if (!r.ok) throw new Error('局マスタを読み込めませんでした(送った直後は、1分ほど待ってください)');
    const buf = await r.arrayBuffer();
    const d = await this.unpack(buf);
    this.set(meta.v, d.rows);
    try { await this.saved({ v: meta.v, buf }); } catch {}
    return true;
  },
};

// ---- 記録 -------------------------------------------------------------------
// 件数が多いので、ふだんは「前に読んだあとに変わった分」だけを取る。
// Notionで消した記録は差分では分からないので、30日に1回は全件を読み直す。
const Log = {
  all: store.get(KEY.all, []).sort(entryDesc),
  touched: new Map(), // 読み込み中に、この画面で保存・削除したもの(id → 記録 か null)

  save() { this.all.sort(entryDesc); store.set(KEY.all, this.all); },
  put(e) { const i = this.all.findIndex(x => x.id === e.id); if (i >= 0) this.all[i] = e; else this.all.push(e); },
  upsert(e) { this.touched.set(e.id, e); this.put(e); this.save(); },
  remove(id) { this.touched.set(id, null); this.all = this.all.filter(x => x.id !== id); this.save(); },

  async sync({ full = false, onProgress } = {}) {
    const s = store.get(KEY.sync, {}), now = Date.now();
    if (!this.all.length || !s.full || !s.last || now - s.full > 30 * 86400e3) full = true;
    this.touched.clear();
    const since = full ? '' : new Date(s.last - 10 * 60e3).toISOString(); // 時計のずれを見て10分戻す
    const got = []; let cursor = '';
    do {
      const r = await api('/post/entries?limit=100' + (since ? '&since=' + since : '') + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
      got.push(...r.entries);
      cursor = r.next_cursor;
      if (full && onProgress) onProgress(got.length);
    } while (cursor);
    if (full) this.all = got; else got.forEach(e => this.put(e));
    for (const [id, e] of this.touched) if (e) this.put(e); else this.all = this.all.filter(x => x.id !== id);
    this.save();
    store.set(KEY.sync, { full: full ? now : s.full, last: now });
  },
};

// ---- めぐりの対象 -------------------------------------------------------------
// 営業中で、貯金を扱う局。ゆうちょ銀行の単独店舗は扱いを決めるまで対象外。訪問率の分母はこれ
const isTarget = o => o.state === '営業中' && !/^扱わない/.test(o.chokin) && o.type !== 'ゆうちょ銀行店舗';
// 対象外の理由(対象なら '')
const outReason = o => {
  if (/^扱わない/.test(o.chokin)) { const m = o.chokin.match(/^扱わない\((.+)\)$/); return m ? 'めぐりの対象外:' + m[1] : '貯金を扱わない(めぐりの対象外)'; }
  return o.type === 'ゆうちょ銀行店舗' ? 'ゆうちょ銀行の店舗(扱いは未定)' : '';
};

// ---- 記録と局マスタをつなぐ ---------------------------------------------------
const officeOf = e => Master.byId.get(e.oid) || null;

// この局を訪問した記録(なければ null)。再訪しないルールなので1件だけ返す。
function visitOf(o, exceptId) {
  return Log.all.find(e => e.id !== exceptId && (e.oid ? e.oid === o.id : !!o.code && e.code === o.code)) || null;
}

// 訪問した局の、その後。{ st: 表示する現状, date, note }
function afterVisit(e) {
  const o = officeOf(e);
  if (!o) return { st: '不明', date: '', note: '' };
  if (o.state !== '営業中') return { st: o.state, date: o.stateDate, note: '' };
  const moved = o.moves.filter(d => e.date && d > e.date);
  if (o.old && o.old !== o.name && o.old === e.name) return { st: '移転・改称', date: moved[moved.length - 1] || o.stateDate, note: '今の名前は ' + o.name };
  if (moved.length) return { st: '移転', date: moved[moved.length - 1], note: '' };
  return { st: '営業中', date: '', note: '' };
}

// 「2027-01-16 廃止」→ 予定日を過ぎていたら書き添える(局マスタが古いことに気づけるように)
function planText(o) {
  if (!o.plan) return '';
  return o.plan.slice(0, 10) < today() ? `${o.plan}(予定日を過ぎています)` : o.plan;
}

// ---- 住所 → 位置(国土地理院の住所検索) ---------------------------------------
// 都道府県と市区町村が合う答えだけを使う。分からなければ null(空のまま保存する)。
// rough … 番地まで当たらず、町名の代表点になったもの(数km ずれることがある)
async function geocode(o) {
  const q = plain(o.addr).toUpperCase().replace(/(\d\S*)\s.*$/, '$1'); // 番地のあとのビル名は外す
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q), { signal: ctl.signal });
    return pickPlace(o, await r.json());
  } catch { return null; } finally { clearTimeout(t); }
}
function pickPlace(o, list) {
  const k = s => plain(s).replace(/[ヶケヵカ]/gi, 'ヶ').replace(/\s/g, '');
  // 住所検索の答えは「郡」を省く(足柄下郡湯河原町 → 湯河原町)
  const heads = [o.town, o.town.replace(/^.+?郡(?=.+[町村]$)/, '')].map(t => k(o.pref + t));
  for (const f of Array.isArray(list) ? list : []) {
    const title = k(f.properties && f.properties.title), c = f.geometry && f.geometry.coordinates;
    const h = heads.find(x => title.startsWith(x) && title.length > x.length);
    if (c && h) return { lat: +c[1].toFixed(7), lon: +c[0].toFixed(7), rough: !/\d+(番|号)/.test(title) };
  }
  return null;
}
// 「35.6581, 139.7017」→ { lat, lon }。読めなければ null
function parsePos(s) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,、\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(plain(s));
  return m && +m[1] >= 20 && +m[1] <= 46 && +m[2] >= 122 && +m[2] <= 154 ? { lat: +m[1], lon: +m[2] } : null;
}
const posText = e => e.lat != null && e.lon != null ? `${e.lat}, ${e.lon}` : '';

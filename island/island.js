// 島のページの共通部品:記録の読み込み(島マスタ・島の面は isl.js)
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


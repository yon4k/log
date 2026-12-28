// 郵便局の「回る順番の目安」の計算:休みの日、営業時間、順番の計算、直線距離の目安
// 画面(map.html)から切り離して、単独で試験できるようにしてある。
'use strict';

const PLAN = (() => {
  // ---- 休みの日(土日・国民の祝日・振替休日・国民の休日・年末年始) ----
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // その月の第n月曜日
  const nthMonday = (y, m, n) => { const w = new Date(y, m - 1, 1).getDay(); return 1 + ((8 - w) % 7) + (n - 1) * 7; };
  // 春分・秋分の日(1980〜2099年の計算式)
  const equinox = (y, base) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  const HCACHE = new Map();
  function holidays(y) {
    if (HCACHE.has(y)) return HCACHE.get(y);
    const H = new Map(), add = (m, d, n) => H.set(`${y}-${pad(m)}-${pad(d)}`, n);
    add(1, 1, '元日');
    add(1, nthMonday(y, 1, 2), '成人の日');
    add(2, 11, '建国記念の日');
    if (y >= 2020) add(2, 23, '天皇誕生日');
    add(3, equinox(y, 20.8431), '春分の日');
    add(4, 29, '昭和の日');
    add(5, 3, '憲法記念日');
    add(5, 4, 'みどりの日');
    add(5, 5, 'こどもの日');
    add(7, nthMonday(y, 7, 3), '海の日');
    add(8, 11, '山の日');
    add(9, nthMonday(y, 9, 3), '敬老の日');
    add(9, equinox(y, 23.2488), '秋分の日');
    add(10, nthMonday(y, 10, 2), 'スポーツの日');
    add(11, 3, '文化の日');
    add(11, 23, '勤労感謝の日');
    // 国民の休日:前の日と次の日が祝日の平日(日曜でない日)
    for (const k of [...H.keys()]) {
      const d = new Date(k + 'T00:00:00'); d.setDate(d.getDate() + 2);
      const k2 = ymd(d); d.setDate(d.getDate() - 1); const mid = ymd(d);
      if (H.has(k2) && !H.has(mid) && d.getDay() !== 0) H.set(mid, '国民の休日');
    }
    // 振替休日:祝日が日曜なら、そのあとの最初の祝日でない日
    for (const k of [...H.keys()].sort()) {
      const d = new Date(k + 'T00:00:00');
      if (d.getDay() !== 0) continue;
      do d.setDate(d.getDate() + 1); while (H.has(ymd(d)));
      H.set(ymd(d), '振替休日');
    }
    HCACHE.set(y, H);
    return H;
  }
  // 休みならその理由、開いている日なら ''
  function closedDay(dateStr) {
    const d = new Date(dateStr + 'T00:00:00'), w = d.getDay(), md = dateStr.slice(5);
    if (w === 0) return '日曜日';
    if (w === 6) return '土曜日';
    if (md === '12-31' || md <= '01-03') return '年末年始';
    return holidays(d.getFullYear()).get(dateStr) || '';
  }

  // ---- 営業時間(分で数える。9:00 = 540) ----
  const OPEN = 9 * 60, CLOSE = 16 * 60;
  const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
  // 時刻の表示。24時を過ぎたら「翌」を付ける
  const hm = t => { const m = Math.round(t), d = Math.floor(m / 1440), r = m - d * 1440; return `${d > 0 ? '翌' : ''}${Math.floor(r / 60)}:${pad(r % 60)}`; };
  function lunchOf(s) {
    const m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(s || '');
    return m ? [toMin(m[1]), toMin(m[2])] : null;
  }
  // 時刻 t に着いたとき、窓口に入れる時刻(その日もう開かなければ null)と、待つ理由
  function nextOpen(t, lunch) {
    if (t >= CLOSE) return { t: null, why: '' };
    if (t < OPEN) return { t: OPEN, why: '開く前' };
    if (lunch && t >= lunch[0] && t < lunch[1]) return lunch[1] < CLOSE ? { t: lunch[1], why: '昼休み中' } : { t: null, why: '' };
    return { t, why: '' };
  }

  // ---- 順番の評価 ----
  // 地点は 0..n-1(全部が郵便局)。order は回る順。最初の局には出発の時刻に着く。
  // ctx: { n, dur(i, j): 秒, start: 出発の分, stay: 滞在の分, closed: 休みなら理由, lunch: [局ごとの昼休み] }
  const LATE = 600; // 間に合わない局1つあたりの減点(分)
  const WAITW = .5; // 待ち時間の重み(移動より軽く見る)
  function evaluate(order, ctx) {
    let t = ctx.start, prev = -1, late = 0, move = 0, waitAll = 0;
    const legs = [];
    for (const j of order) {
      const mv = prev < 0 ? 0 : ctx.dur(prev, j) / 60;
      const arr = t + mv;
      let wait = 0, why = '', ok = true;
      if (ctx.closed) { ok = false; why = ctx.closed; }
      else {
        const o = nextOpen(arr, ctx.lunch[j]);
        if (o.t == null) { ok = false; why = '間に合わない'; }
        else { wait = o.t - arr; why = o.why; }
      }
      if (!ok) late++;
      const dep = arr + wait + ctx.stay;
      legs.push({ j, move: mv, arr, wait, why, ok, dep });
      move += mv; waitAll += wait; t = dep; prev = j;
    }
    // 良さ:間に合わない局が少ないこと → 移動が短いこと → 待ちが短いこと
    return { score: late * LATE + move + waitAll * WAITW, end: t, late, move, wait: waitAll, legs };
  }

  // ---- 順番の探し方 ----
  // 1. 移動時間だけを見て、近い局をたどる順番を、どの局から始めた場合も作る(出発が決まっていればその局から)
  // 2. 短かったものを、区間を逆にする・1〜3局をまとめて移す、で組み替える
  // 3. 営業時間も入れた良さで、もう一度組み替える。いちばん良いものを選ぶ
  // 乱数は使わないので、同じ条件ならいつも同じ順番になる。
  // opt: { start: 出発の局の番号, end: 終着の局の番号 }
  function optimize(ctx, opt = {}) {
    const n = ctx.n, ok = v => Number.isInteger(v) && v >= 0 && v < n ? v : null;
    const S = ok(opt.start), E0 = ok(opt.end), E = E0 === S ? null : E0;
    if (n <= 1) return { order: [0], ...evaluate([0], ctx) };
    const D = [];
    for (let i = 0; i < n; i++) { D.push([]); for (let j = 0; j < n; j++) D[i].push(i === j ? 0 : ctx.dur(i, j) / 60); }
    const travel = o => { let s = 0; for (let k = 1; k < o.length; k++) s += D[o[k - 1]][o[k]]; return s; };
    const full = o => evaluate(o, ctx).score;
    // 動かしてよい範囲(出発・終着は端に固定)
    const lo = S != null ? 1 : 0, hiOf = o => E != null ? o.length - 2 : o.length - 1;
    function nn(first) {
      const o = [first], left = new Set([...Array(n).keys()].filter(j => j !== first && j !== E));
      while (left.size) {
        const p = o[o.length - 1];
        let b = -1, bd = Infinity;
        for (const j of left) if (D[p][j] < bd) { bd = D[p][j]; b = j; }
        o.push(b); left.delete(b);
      }
      if (E != null && E !== first) o.push(E);
      return o;
    }
    function improve(o, f) {
      let cur = o, cs = f(cur), better = true, guard = 0;
      while (better && guard++ < 100) {
        better = false;
        const hi = hiOf(cur);
        // 区間を逆にする
        for (let a = lo; a < hi; a++) for (let b = a + 1; b <= hi; b++) {
          const x = cur.slice(0, a).concat(cur.slice(a, b + 1).reverse(), cur.slice(b + 1)), s = f(x);
          if (s < cs - 1e-9) { cur = x; cs = s; better = true; }
        }
        // 1〜3局をまとめて別の位置へ移す(向きはそのまま・逆向き)
        for (let len = 1; len <= 3; len++) for (let a = lo; a + len - 1 <= hi; a++) {
          const seg = cur.slice(a, a + len), rest = cur.slice(0, a).concat(cur.slice(a + len));
          const rhi = E != null ? rest.length - 1 : rest.length;
          for (let b = lo; b <= rhi; b++) {
            if (b === a) continue;
            for (const sg of len > 1 ? [seg, [...seg].reverse()] : [seg]) {
              const x = rest.slice(0, b).concat(sg, rest.slice(b)), s = f(x);
              if (s < cs - 1e-9) { cur = x; cs = s; better = true; break; }
            }
            if (better) break;
          }
          if (better) break;
        }
      }
      return [cur, cs];
    }
    const firsts = S != null ? [S] : [...Array(n).keys()].filter(j => j !== E || n === 1);
    const cands = firsts.map(nn).map(o => [o, travel(o)]).sort((a, b) => a[1] - b[1]).slice(0, 4);
    let best = null;
    for (const [o] of cands) {
      const [o1] = improve(o, travel);
      const [o2, s2] = improve(o1, full);
      if (!best || s2 < best[1]) best = [o2, s2];
    }
    return { order: best[0], ...evaluate(best[0], ctx) };
  }

  // ---- 直線距離の目安 ----
  const SPEED = { 'foot-walking': 4.5, 'cycling-regular': 15, 'driving-car': 30 }; // km/h
  function crow(a, b) { // [経度,緯度] どうしの大圏距離(m)
    const R = 6371008.8, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
    const h = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // ORS と同じ形(全地点×全地点)の表を直線距離で作る
  function crowMatrix(points, profile) {
    const v = SPEED[profile] * 1000 / 3600, D = [], T = [];
    for (let i = 0; i < points.length; i++) {
      D.push([]); T.push([]);
      for (let j = 0; j < points.length; j++) { const d = crow(points[i], points[j]) * 1.3; D[i].push(d); T[i].push(d / v); }
    }
    return { distances: D, durations: T, src: 'crow' };
  }

  // ---- Googleマップの経路のアドレス ----
  const GMODE = { 'foot-walking': 'walking', 'cycling-regular': 'bicycling', 'driving-car': 'driving' };
  const gmaps = (a, b, profile) => `https://www.google.com/maps/dir/?api=1&origin=${a[1]},${a[0]}&destination=${b[1]},${b[0]}&travelmode=${GMODE[profile]}`;

  return { holidays, closedDay, nextOpen, lunchOf, toMin, hm, evaluate, optimize, crow, crowMatrix, gmaps, OPEN, CLOSE, SPEED };
})();
if (typeof module !== 'undefined') module.exports = PLAN;

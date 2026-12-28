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
  const hm = t => `${Math.floor(t / 60)}:${pad(Math.round(t) % 60)}`;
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
  // ctx: { n: 局の数, dur(i, j): 地点iから局jへの秒(i=0は出発地、局は1..n), start: 出発の分, stay: 滞在の分,
  //        closed: 休みの日なら理由, lunch: [局ごとの昼休み] (lunch[j-1]) }
  const LATE = 180; // 間に合わない局1つあたりの減点(分)
  function evaluate(order, ctx) {
    let t = ctx.start, prev = 0, late = 0;
    const legs = [];
    for (const j of order) {
      const mv = ctx.dur(prev, j) / 60;
      const arr = t + mv;
      let wait = 0, why = '', ok = true;
      if (ctx.closed) { ok = false; why = ctx.closed; }
      else {
        const o = nextOpen(arr, ctx.lunch[j - 1]);
        if (o.t == null) { ok = false; why = '間に合わない'; }
        else { wait = o.t - arr; why = o.why; }
      }
      if (!ok) late++;
      const dep = arr + wait + ctx.stay;
      legs.push({ j, move: mv, arr, wait, why, ok, dep });
      t = dep; prev = j;
    }
    return { score: t - ctx.start + late * LATE, end: t, late, legs };
  }

  // ---- 順番の探し方 ----
  // 近くて開いている局を順に選んで最初の順番を作り、組み替えで良くする。最初の選び方を変えて何回かやる。
  function optimize(ctx, opt = {}) {
    const first = opt.first || [], last = opt.last || [];
    const free = [];
    for (let j = 1; j <= ctx.n; j++) if (!first.includes(j) && !last.includes(j)) free.push(j);
    const tries = opt.tries || (ctx.n > 30 ? 2 : 5);
    let rnd = 1;
    const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
    const full = mid => [...first, ...mid, ...last];
    const sc = mid => evaluate(full(mid), ctx).score;
    let best = null;
    for (let k = 0; k < tries; k++) {
      // 1. 最初の順番:点数がいちばん増えない局を順に足す(2回目からは上位3つから選ぶ)
      const mid = [], left = new Set(free);
      while (left.size) {
        const cand = [...left].map(j => [j, sc([...mid, j])]).sort((a, b) => a[1] - b[1]);
        const pick = k === 0 ? cand[0] : cand[Math.min(cand.length - 1, Math.floor(rand() * 3))];
        mid.push(pick[0]); left.delete(pick[0]);
      }
      // 2. 組み替え:区間を逆にする・1局を移す・隣と入れ替える
      let cur = mid, cs = sc(cur), better = true, guard = 0;
      const L = cur.length;
      while (better && guard++ < 50) {
        better = false;
        for (let a = 0; a < L - 1; a++) for (let b = a + 1; b < L; b++) {
          const x = [...cur.slice(0, a), ...cur.slice(a, b + 1).reverse(), ...cur.slice(b + 1)], s = sc(x);
          if (s < cs - 1e-9) { cur = x; cs = s; better = true; }
        }
        for (let a = 0; a < L; a++) for (let b = 0; b < L; b++) {
          if (a === b) continue;
          const x = [...cur]; const [v] = x.splice(a, 1); x.splice(b, 0, v);
          const s = sc(x);
          if (s < cs - 1e-9) { cur = x; cs = s; better = true; }
        }
      }
      if (!best || cs < best.cs) best = { cur, cs };
    }
    const order = full(best.cur);
    return { order, ...evaluate(order, ctx) };
  }

  // ---- 直線距離の目安 ----
  const SPEED = { 'foot-walking': 4.5, 'cycling-regular': 15, 'driving-car': 30 }; // km/h
  function crow(a, b) { // [経度,緯度] どうしの大圏距離(m)
    const R = 6371008.8, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
    const h = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // ORS と同じ形(行:全地点、列:局だけ)の表を直線距離で作る
  function crowMatrix(points, profile) {
    const v = SPEED[profile] * 1000 / 3600, D = [], T = [];
    for (let i = 0; i < points.length; i++) {
      D.push([]); T.push([]);
      for (let j = 1; j < points.length; j++) { const d = crow(points[i], points[j]) * 1.3; D[i].push(d); T[i].push(d / v); }
    }
    return { distances: D, durations: T, src: 'crow' };
  }

  // ---- Googleマップの経路のアドレス ----
  const GMODE = { 'foot-walking': 'walking', 'cycling-regular': 'bicycling', 'driving-car': 'driving' };
  const gmaps = (a, b, profile) => `https://www.google.com/maps/dir/?api=1&origin=${a[1]},${a[0]}&destination=${b[1]},${b[0]}&travelmode=${GMODE[profile]}`;

  return { holidays, closedDay, nextOpen, lunchOf, toMin, hm, evaluate, optimize, crow, crowMatrix, gmaps, OPEN, CLOSE, SPEED };
})();
if (typeof module !== 'undefined') module.exports = PLAN;

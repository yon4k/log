// log(移動ログ)API — Cloudflare Worker
// 飛行機・船・バス・郵便局・島の記録を Notion に読み書きする。
// パスの先頭(/flight /ship /bus /post /island)で使うDBを切り替える。
//
// 環境変数
//   NOTION_TOKEN    シークレット  Notion インテグレーションのシークレット
//   APP_KEY         シークレット  合言葉(X-App-Key ヘッダーで照合)
//   ALLOWED_ORIGINS テキスト      カンマ区切り(例:https://yon4k.github.io)
//   FLIGHT_DB_ID    テキスト      飛行機DBのID(URLまるごとでも可)
//   SHIP_DB_ID      テキスト      船DBのID
//   BUS_DB_ID       テキスト      バスDB(buslogと共有)のID
//   POST_DB_ID      テキスト      郵便局DBのID
//   ISLAND_DB_ID    テキスト      島DBのID
//   POST_KV         KVのバインド  郵便局の局マスタ(/post/master)と島マスタ(/island/master)の置き場所
//   IMPORT_ENABLED  テキスト      "1" のときだけ一括登録(/import)を受け付ける。移行が終わったら消す
//   ORS_KEY         シークレット  openrouteservice の鍵。郵便局の「回る順番」の距離の表・道の形に使う(/post/route/...)

const NOTION_VERSION = '2022-06-28';

// ---- ログの種類ごとの定義 ---------------------------------------------
// t: number(正の整数) / float(小数) / date / select / text
// fmt: upper(大文字に) / digits(数字だけに) / code5(数字だけにして5桁に。先頭の0を補う)
const KINDS = {
  flight: {
    env: 'FLIGHT_DB_ID',
    setup: true,
    numbered: true,
    fields: [
      { k: 'no',      col: '通番',           t: 'number' },
      { k: 'date',    col: '日付',           t: 'date' },
      { k: 'airline', col: '航空会社',       t: 'select', max: 100 },
      { k: 'code',    col: '航空会社コード', t: 'select', max: 10,  fmt: 'upper' },
      { k: 'flight',  col: '便名',           t: 'text',   max: 10,  fmt: 'digits' },
      { k: 'from',    col: '発',             t: 'text',   max: 50,  fmt: 'upper' },
      { k: 'to',      col: '着',             t: 'text',   max: 50,  fmt: 'upper' },
      { k: 'type',    col: '機材',           t: 'select', max: 20,  fmt: 'upper' },
      { k: 'reg',     col: '機体',           t: 'text',   max: 20,  fmt: 'upper' },
      { k: 'fare',    col: '運賃',           t: 'select', max: 100 },
      { k: 'cabin',   col: 'クラス',         t: 'select', max: 100 },
      { k: 'note',    col: '備考',           t: 'text',   max: 2000 },
    ],
    title: e => {
      const head = e.no ? `#${e.no} ` : '';
      const fl = e.flight ? `${e.code}${e.flight} ` : '';
      const route = (e.from || e.to) ? `${e.from || '?'}→${e.to || '?'}` : (e.airline || '飛行機');
      return head + fl + route;
    },
  },
  ship: {
    env: 'SHIP_DB_ID',
    setup: true,
    numbered: true,
    fields: [
      { k: 'no',      col: '通番',     t: 'number' },
      { k: 'date',    col: '日付',     t: 'date' },
      { k: 'company', col: '運航会社', t: 'select', max: 100 },
      { k: 'ship',    col: '船名',     t: 'text',   max: 100 },
      { k: 'from',    col: '発',       t: 'text',   max: 100 },
      { k: 'to',      col: '着',       t: 'text',   max: 100 },
      { k: 'cls',     col: '等級',     t: 'select', max: 100 },
      { k: 'seat',    col: '席',       t: 'text',   max: 50 },
      { k: 'note',    col: '備考',     t: 'text',   max: 2000 },
    ],
    title: e => {
      const head = e.no ? `#${e.no} ` : '';
      const name = e.ship ? `${e.ship} ` : '';
      const route = (e.from || e.to) ? `${e.from || '?'}→${e.to || '?'}` : (e.company || '船');
      return head + name + route;
    },
  },
  // バスは buslog から引き継いだDBを使う(バスログ技術仕様書 4章の列 + 通番)。
  // setup は足りない列(通番)を足すだけで、既存の列は変えない。
  bus: {
    env: 'BUS_DB_ID',
    setup: true,
    numbered: true,
    fields: [
      { k: 'no',       col: '通番',     t: 'number' },
      { k: 'date',     col: '日付',     t: 'date' },
      { k: 'operator', col: '事業者',   t: 'select', max: 100 },
      { k: 'plate',    col: '登録番号', t: 'text',   max: 200 },
      { k: 'fleet',    col: '社番',     t: 'text',   max: 200 },
      { k: 'from',     col: '乗車',     t: 'text',   max: 200 },
      { k: 'to',       col: '降車',     t: 'text',   max: 200 },
      { k: 'route',    col: '系統',     t: 'text',   max: 200 },
      { k: 'note',     col: '備考',     t: 'text',   max: 2000 },
    ],
    title: e => {
      const head = e.no ? `#${e.no} ` : '';
      const r = e.route ? `[${e.route}] ` : '';
      if (e.from || e.to) return `${head}${r}${e.from} → ${e.to}`;
      return head + (e.operator || 'バス');
    },
  },
  // 郵便局。name は訪問時の局名で、あとで改称しても変えない。
  // 住所や現状は変わるので入れず、局マスタ(/post/master)と oid(局ID)でつなぐ。
  post: {
    env: 'POST_DB_ID',
    setup: true,
    numbered: true,
    fields: [
      { k: 'no',   col: '通番',     t: 'number' },
      { k: 'date', col: '日付',     t: 'date' },
      { k: 'code', col: '局番号',   t: 'text',   max: 5, fmt: 'code5' },
      { k: 'name', col: '局名',     t: 'text',   max: 100 },
      { k: 'oid',  col: '局ID',     t: 'text',   max: 20 },
      { k: 'pref', col: '都道府県', t: 'select', max: 10 },
      { k: 'lat',  col: '緯度',     t: 'float' },
      { k: 'lon',  col: '経度',     t: 'float' },
      { k: 'note', col: '備考',     t: 'text',   max: 2000 },
    ],
    title: e => [e.no ? `#${e.no}` : '', e.code, e.name || '郵便局'].filter(Boolean).join(' '),
  },
  // 島。上陸ごとに1件。通番(何島目か)は、その島に初めて上陸した記録にだけ振る(ページが決めて送る)。
  // 島の中身(市町村・法の区分など)は島マスタ(/island/master)と iid(島ID)でつなぐ。
  island: {
    env: 'ISLAND_DB_ID',
    setup: true,
    numbered: false,
    fields: [
      { k: 'no',     col: '通番',     t: 'number' },
      { k: 'date',   col: '日付',     t: 'date' },
      { k: 'iid',    col: '島ID',     t: 'text',   max: 60 },
      { k: 'name',   col: '島名',     t: 'text',   max: 60 },
      { k: 'pref',   col: '都道府県', t: 'select', max: 10 },
      { k: 'stay',   col: '泊まり',   t: 'select', max: 10 },
      { k: 'nights', col: '泊数',     t: 'number' },
      { k: 'how',    col: '行き方',   t: 'select', max: 10 },
      { k: 'trip',   col: '旅程',     t: 'text',   max: 100 },
      { k: 'src',    col: 'もと',     t: 'select', max: 20 },
      { k: 'note',   col: '備考',     t: 'text',   max: 2000 },
    ],
    title: e => [e.no ? `#${e.no}` : '', e.name || '島', e.stay === '宿泊' ? '(泊)' : ''].filter(Boolean).join(' '),
  },
};

// マスタ(KV)の置き場所。キーの頭で種類を分ける(郵便局は前からのキーのまま)
const MASTERS = {
  post:   { pre: '',     label: '局マスタ', max: 8 * 1024 * 1024 },
  island: { pre: 'isl:', label: '島マスタ', max: 1024 * 1024 },
};

const TITLE_COL = 'タイトル';
const IMPORT_MAX = 25; // 1回の /import で受け付ける件数(Workerの無料枠のサブリクエスト上限50に収めるため)

// ---- 入口 ---------------------------------------------------------------
export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = okOrigin ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-App-Key',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    } : { 'Vary': 'Origin' };
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });

    if (!okOrigin) return json({ error: '許可されていない呼び出し元です(ALLOWED_ORIGINS を確認してください)' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!env.APP_KEY || !safeEqual(req.headers.get('X-App-Key') || '', env.APP_KEY)) {
      return json({ error: '合言葉が違います' }, 401);
    }

    try {
      return await route(req, env, json, cors);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      return json({ error: 'サーバーでエラーが起きました: ' + (err && err.message || err) }, 500);
    }
  },
};

async function route(req, env, json, cors) {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean);
  const m = req.method;

  // GET /ping … 接続テスト。どのDBが設定済みかを返す
  if (parts.length === 1 && parts[0] === 'ping' && m === 'GET') {
    const kinds = {};
    for (const [name, K] of Object.entries(KINDS)) kinds[name] = !!dbId(env[K.env]);
    return json({ ok: true, kinds, import: env.IMPORT_ENABLED === '1' });
  }

  const kindName = parts[0];
  const K = KINDS[kindName];
  if (!K) throw new HttpError(404, '知らないログの種類です(flight / ship / bus / post / island)');
  if (MASTERS[kindName] && parts[1] === 'master' && parts.length === 2) return master(req, env, url, json, cors, MASTERS[kindName]);
  if (kindName === 'post' && parts[1] === 'route' && parts.length === 3 && m === 'POST') return json(await orsRoute(env, parts[2], await body(req)));
  const db = dbId(env[K.env]);
  if (!db) throw new HttpError(500, `${K.env} が設定されていません`);
  const ctx = { env, K, db };
  const [, res, id] = parts;

  if (res === 'entries' && !id) {
    if (m === 'GET') return json(await listEntries(ctx, url));
    if (m === 'POST') return json({ entry: await createEntry(ctx, await body(req)) }, 201);
  }
  if (res === 'entries' && id && parts.length === 3) {
    if (m === 'GET') return json({ entry: fromPage(K, await getOwnPage(ctx, id)) });
    if (m === 'PATCH') return json({ entry: await updateEntry(ctx, id, await body(req)) });
    if (m === 'DELETE') {
      await getOwnPage(ctx, id);
      await notion(env, `/pages/${id}`, 'PATCH', { archived: true });
      return json({ ok: true });
    }
  }
  if (res === 'options' && m === 'GET' && !id) return json(await options(ctx));
  if (res === 'setup' && m === 'POST' && !id) {
    if (!K.setup) throw new HttpError(403, 'このログの列は作成できません');
    await setup(ctx);
    return json({ ok: true });
  }
  if (res === 'import' && m === 'POST' && !id) {
    if (env.IMPORT_ENABLED !== '1') throw new HttpError(403, '一括登録は無効です(IMPORT_ENABLED を "1" にすると使えます)');
    return json(await importEntries(ctx, await body(req)));
  }
  throw new HttpError(404, '見つかりません');
}

// ---- 一覧・登録・更新 ---------------------------------------------------
async function listEntries({ env, K, db }, url) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '20', 10) || 20, 1), 100);
  const cursor = url.searchParams.get('cursor') || undefined;
  const sorts = [{ property: '日付', direction: 'descending' }];
  sorts.push(K.numbered
    ? { property: '通番', direction: 'descending' }
    : { timestamp: 'created_time', direction: 'descending' });
  // since … この時刻以降に作った・直した記録だけ(件数の多いログで、差分だけ取るため)
  const since = url.searchParams.get('since') || '';
  if (since && !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(since)) throw new HttpError(400, 'since の形が正しくありません');
  const filter = since ? { timestamp: 'last_edited_time', last_edited_time: { on_or_after: since } } : undefined;
  const r = await notion(env, `/databases/${db}/query`, 'POST', { page_size: limit, start_cursor: cursor, sorts, filter });
  return { entries: r.results.map(p => fromPage(K, p)), next_cursor: r.has_more ? r.next_cursor : null };
}

async function createEntry(ctx, raw, nextNo) {
  const { env, K, db } = ctx;
  const e = clean(K, raw);
  if (!hasContent(K, e)) throw new HttpError(400, '日付以外の項目が空です');
  if (K.numbered && !e.no) e.no = nextNo || (await maxNo(ctx)) + 1;
  const page = await notion(env, '/pages', 'POST', { parent: { database_id: db }, properties: toProps(K, e) });
  return fromPage(K, page);
}

async function updateEntry(ctx, id, raw) {
  const { env, K } = ctx;
  const cur = fromPage(K, await getOwnPage(ctx, id));
  const e = clean(K, raw);
  if (K.numbered && !e.no) e.no = cur.no; // 通番が送られてこなければ今の番号を残す
  const page = await notion(env, `/pages/${id}`, 'PATCH', { properties: toProps(K, e) });
  return fromPage(K, page);
}

async function maxNo({ env, db }) {
  const r = await notion(env, `/databases/${db}/query`, 'POST', {
    page_size: 1,
    sorts: [{ property: '通番', direction: 'descending' }],
    filter: { property: '通番', number: { is_not_empty: true } },
  });
  const p = r.results[0];
  return p ? (p.properties['通番'].number || 0) : 0;
}

// 移行用。{ entries: [...] } を最大 IMPORT_MAX 件ずつ受け付け、順番に登録する
async function importEntries(ctx, b) {
  const list = Array.isArray(b && b.entries) ? b.entries : null;
  if (!list) throw new HttpError(400, 'entries がありません');
  if (list.length > IMPORT_MAX) throw new HttpError(400, `1回に送れるのは ${IMPORT_MAX} 件までです`);
  let next = null;
  const created = [], errors = [];
  for (let i = 0; i < list.length; i++) {
    try {
      const c = clean(ctx.K, list[i]);
      if (!c.date) throw new HttpError(400, `日付を読めません(${String((list[i] || {}).date ?? '')})`);
      let n;
      if (ctx.K.numbered && !c.no) {
        if (next === null) next = (await maxNo(ctx)) + 1;
        n = next++;
      }
      const e = await createEntry(ctx, list[i], n);
      created.push({ index: i, id: e.id, no: e.no });
    } catch (err) {
      errors.push({ index: i, error: err.message || String(err) });
    }
  }
  return { created, errors };
}

// ---- 候補・列の作成 -----------------------------------------------------
async function options({ env, K, db }) {
  const d = await notion(env, `/databases/${db}`, 'GET');
  const out = {};
  for (const f of K.fields) {
    if (f.t !== 'select') continue;
    const p = d.properties[f.col];
    out[f.k] = p && p.type === 'select' ? p.select.options.map(o => o.name) : [];
  }
  return { options: out };
}

async function setup({ env, K, db }) {
  const d = await notion(env, `/databases/${db}`, 'GET');
  const props = {};
  // 既存のタイトル列(「名前」「Name」など)を「タイトル」に改名
  for (const [name, p] of Object.entries(d.properties)) {
    if (p.type === 'title' && name !== TITLE_COL) props[name] = { name: TITLE_COL };
  }
  for (const f of K.fields) {
    const cur = d.properties[f.col];
    if (cur) {
      const want = { number: 'number', float: 'number', date: 'date', select: 'select', text: 'rich_text' }[f.t];
      if (cur.type !== want) throw new HttpError(400, `列「${f.col}」の型が違います(今:${cur.type}、必要:${want})。Notionで消すか名前を変えてから、もう一度実行してください`);
      continue;
    }
    props[f.col] = f.t === 'number' || f.t === 'float' ? { number: { format: 'number' } }
      : f.t === 'date' ? { date: {} }
      : f.t === 'select' ? { select: {} }
      : { rich_text: {} };
  }
  if (Object.keys(props).length) await notion(env, `/databases/${db}`, 'PATCH', { properties: props });
}

// ---- マスタ(KV):郵便局の局マスタ・島マスタ --------------------------------
// 公開してはいけないデータなので、合言葉が合ったときだけ渡す。キーの頭は MASTERS の pre。
//   meta        … 今の版 { v, count, size, prev }
//   master:<v>  … 中身(gzipで圧縮したJSON)。1つ前の版も残す
async function master(req, env, url, json, cors, M) {
  const kv = env.POST_KV, pre = M.pre;
  if (!kv) throw new HttpError(500, `${M.label}の置き場所がありません(KVを POST_KV という名前でつないでください)`);
  const meta = await kv.get(pre + 'meta', 'json');
  if (req.method === 'GET') {
    if (url.searchParams.get('meta')) return json({ meta: meta ? { v: meta.v, count: meta.count, size: meta.size } : null });
    const want = url.searchParams.get('v') || (meta && meta.v);
    const buf = want ? await kv.get(pre + 'master:' + want, 'arrayBuffer') : null;
    if (!buf) throw new HttpError(404, `${M.label}がまだありません(管理ページから送ってください)`);
    return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', ...cors } });
  }
  if (req.method === 'PUT') {
    const v = url.searchParams.get('v') || '', count = parseInt(url.searchParams.get('count') || '', 10);
    if (!/^[0-9TZ]{16}$/.test(v) || !(count > 0)) throw new HttpError(400, '版か件数が正しくありません');
    const buf = await req.arrayBuffer();
    const h = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (buf.byteLength > M.max || h[0] !== 0x1f || h[1] !== 0x8b) throw new HttpError(400, `${M.label}の形が正しくありません`);
    await kv.put(pre + 'master:' + v, buf);
    await kv.put(pre + 'meta', JSON.stringify({ v, count, size: buf.byteLength, prev: meta ? meta.v : '' }));
    if (meta && meta.prev && meta.prev !== v) await kv.delete(pre + 'master:' + meta.prev);
    return json({ ok: true, meta: { v, count, size: buf.byteLength } });
  }
  throw new HttpError(404, '見つかりません');
}

// ---- 回る順番:openrouteservice への中継 ----------------------------------
// 鍵はここだけに置き、ページには出さない。座標はログに出さない。
const ORS_PROFILES = ['foot-walking', 'driving-car', 'cycling-regular'];
async function orsRoute(env, what, b) {
  if (what !== 'matrix' && what !== 'line') throw new HttpError(404, '見つかりません');
  if (!env.ORS_KEY) throw new HttpError(503, '経路の鍵が設定されていません');
  const profile = b && b.profile;
  if (!ORS_PROFILES.includes(profile)) throw new HttpError(400, '手段が正しくありません');
  const pts = Array.isArray(b.points) ? b.points : [];
  const max = what === 'matrix' ? 59 : 50;
  if (pts.length < 2 || pts.length > max) throw new HttpError(400, `地点は2〜${max}にしてください`);
  const P = pts.map(p => {
    const lon = Number(p && p[0]), lat = Number(p && p[1]);
    if (!(lon >= 122 && lon <= 154 && lat >= 20 && lat <= 46)) throw new HttpError(400, '日本の外の座標があります');
    return [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
  });
  // 問い合わせ先は api.heigit.org(api.openrouteservice.org は 2026-09-28 に止まり、410 を返す)
  const ORS = 'https://api.heigit.org/openrouteservice/v2';
  const url = what === 'matrix' ? `${ORS}/matrix/${profile}` : `${ORS}/directions/${profile}/geojson`;
  const payload = what === 'matrix'
    ? { locations: P, metrics: ['duration', 'distance'], units: 'm' } // 全地点×全地点(59×59=3,481で上限3,500に収まる)
    : { coordinates: P, instructions: false };
  const r = await fetch(url, { method: 'POST', headers: { 'Authorization': env.ORS_KEY, 'Content-Type': 'application/json', 'Accept': 'application/json, application/geo+json' }, body: JSON.stringify(payload) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 403) throw new HttpError(429, '今日の経路の上限に達しました');
    if (r.status === 429) throw new HttpError(429, '少し待ってからやり直してください');
    if (r.status === 401) throw new HttpError(502, '経路の鍵が正しくありません');
    const msg = data && data.error ? (data.error.message || data.error) : '';
    throw new HttpError(502, `経路のサービスのエラー(${r.status}) ${typeof msg === 'string' ? msg : ''}`.trim());
  }
  if (what === 'matrix') return { durations: data.durations, distances: data.distances, src: 'ors' };
  const f = data.features && data.features[0];
  if (!f) throw new HttpError(502, '道の形が返ってきませんでした');
  const s = (f.properties && f.properties.summary) || {};
  return { line: f.geometry, distance: s.distance || 0, duration: s.duration || 0, src: 'ors' };
}

// ---- 変換 ---------------------------------------------------------------
function clean(K, raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const e = {};
  for (const f of K.fields) {
    let v = src[f.k];
    if (f.t === 'number') {
      const n = parseInt(String(v ?? '').trim(), 10);
      e[f.k] = Number.isFinite(n) && n > 0 ? n : null;
      continue;
    }
    if (f.t === 'float') {
      const n = v === null || String(v ?? '').trim() === '' ? NaN : Number(v);
      e[f.k] = Number.isFinite(n) ? n : null;
      continue;
    }
    v = String(v ?? '').trim();
    if (f.t === 'date') { e[f.k] = normDate(v); continue; }
    if (f.fmt === 'upper') v = v.toUpperCase();
    if (f.fmt === 'digits') v = v.replace(/\D/g, '');
    if (f.fmt === 'code5') { v = v.replace(/\D/g, ''); if (v) v = v.padStart(5, '0'); }
    if (f.t === 'select') v = v.replace(/,/g, '、'); // Notionのセレクトはカンマを使えない
    e[f.k] = v.slice(0, f.max || 200);
  }
  return e;
}

// YYYY-MM-DD と YYYY/M/D(Excelで保存し直した形)を受け付ける
function normDate(v) {
  const m = v.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return '';
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function hasContent(K, e) {
  return K.fields.some(f => f.k !== 'date' && f.k !== 'no' && e[f.k]);
}

function toProps(K, e) {
  const props = { [TITLE_COL]: { title: [{ text: { content: K.title(e).slice(0, 200) } }] } };
  for (const f of K.fields) {
    const v = e[f.k];
    if (f.t === 'number') props[f.col] = { number: v || null };
    else if (f.t === 'float') props[f.col] = { number: v ?? null };
    else if (f.t === 'date') props[f.col] = { date: v ? { start: v } : null };
    else if (f.t === 'select') props[f.col] = { select: v ? { name: v } : null };
    else props[f.col] = { rich_text: v ? [{ text: { content: v } }] : [] };
  }
  return props;
}

function fromPage(K, page) {
  const p = page.properties || {};
  const e = { id: page.id, created: page.created_time };
  for (const f of K.fields) {
    const x = p[f.col];
    const num = f.t === 'number' || f.t === 'float';
    if (!x) { e[f.k] = num ? null : ''; continue; }
    if (num) e[f.k] = x.number ?? null;
    else if (f.t === 'date') e[f.k] = x.date ? x.date.start.slice(0, 10) : '';
    else if (f.t === 'select') e[f.k] = x.select ? x.select.name : '';
    else e[f.k] = (x.rich_text || []).map(t => t.plain_text).join('');
  }
  return e;
}

// ---- Notion ---------------------------------------------------------------
async function getOwnPage({ env, db }, id) {
  if (!/^[0-9a-f-]{32,36}$/i.test(id)) throw new HttpError(400, 'IDの形が正しくありません');
  const page = await notion(env, `/pages/${id}`, 'GET');
  const parent = page.parent && page.parent.database_id ? page.parent.database_id.replace(/-/g, '') : '';
  if (parent !== db) throw new HttpError(403, 'このログの記録ではありません');
  if (page.archived || page.in_trash) throw new HttpError(404, 'この記録は削除されています');
  return page;
}

async function notion(env, path, method, payload, retry = 1) {
  const r = await fetch('https://api.notion.com/v1' + path, {
    method,
    headers: {
      'Authorization': `Bearer ${env.NOTION_TOKEN}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (r.status === 429 && retry > 0) {
    const wait = Math.min((parseFloat(r.headers.get('Retry-After')) || 1) * 1000, 5000);
    await new Promise(res => setTimeout(res, wait));
    return notion(env, path, method, payload, retry - 1);
  }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 429) throw new HttpError(429, 'Notionが混み合っています。少し待ってからやり直してください');
  const hint = {
    401: 'NOTION_TOKEN が正しいか確認してください',
    404: 'DBのIDが正しいか、DBにインテグレーションを「接続」したか確認してください',
    400: '列の名前や型がNotionのDBと合っているか確認してください',
  }[r.status] || '';
  throw new HttpError(502, `Notionのエラー(${r.status}): ${data.message || ''} ${hint}`.trim());
}

// URLまるごとでもIDだけでもよい。? より前にある最後の32桁の16進数を取り出す
// (URLの「ページ名-ID」のページ名が英字で終わっても、IDだけを取れるよう、最後の連続部分の末尾32桁を使う)
function dbId(v) {
  if (!v) return '';
  const s = String(v).trim().split('?')[0].replace(/-/g, '');
  const runs = s.match(/[0-9a-f]{32,}/gi);
  return runs ? runs[runs.length - 1].slice(-32).toLowerCase() : '';
}

// ---- 小物 -----------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function body(req) {
  try { return await req.json(); } catch { throw new HttpError(400, '送られてきたデータを読めません'); }
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

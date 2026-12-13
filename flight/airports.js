// 空港の情報(空港マスター)
// 新しい空港に乗ったら、ここに1行足す。キーはIATAコード(大文字3文字)。コードがない場所は名前をキーにする。
// name:表示名 / area:都道府県または国 / jp:国内なら true / lat・lon:緯度・経度(地図と距離に使う)
// 出典:OurAirports(https://ourairports.com/countries/JP/airports.csv)。海外の4空港は主要空港の公開値。
const AIRPORTS = {
  AKJ: { name: '旭川',         area: '北海道',     jp: true,  lat: 43.6708, lon: 142.4470 },
  ASJ: { name: '奄美',         area: '鹿児島県',   jp: true,  lat: 28.4306, lon: 129.7130 },
  AXT: { name: '秋田',         area: '秋田県',     jp: true,  lat: 39.6156, lon: 140.2190 },
  CTS: { name: '新千歳',       area: '北海道',     jp: true,  lat: 42.7748, lon: 141.6904 },
  FUK: { name: '福岡',         area: '福岡県',     jp: true,  lat: 33.5859, lon: 130.4510 },
  HAC: { name: '八丈島',       area: '東京都',     jp: true,  lat: 33.1148, lon: 139.7856 },
  HIJ: { name: '広島',         area: '広島県',     jp: true,  lat: 34.4361, lon: 132.9190 },
  HKD: { name: '函館',         area: '北海道',     jp: true,  lat: 41.7700, lon: 140.8220 },
  HND: { name: '羽田',         area: '東京都',     jp: true,  lat: 35.5497, lon: 139.7870 },
  HSG: { name: '佐賀',         area: '佐賀県',     jp: true,  lat: 33.1497, lon: 130.3020 },
  ISG: { name: '石垣',         area: '沖縄県',     jp: true,  lat: 24.3964, lon: 124.2450 },
  ITM: { name: '伊丹',         area: '大阪府',     jp: true,  lat: 34.7809, lon: 135.4408 },
  KKJ: { name: '北九州',       area: '福岡県',     jp: true,  lat: 33.8459, lon: 131.0350 },
  KKX: { name: '喜界',         area: '鹿児島県',   jp: true,  lat: 28.3213, lon: 129.9280 },
  KMI: { name: '宮崎',         area: '宮崎県',     jp: true,  lat: 31.8772, lon: 131.4490 },
  KMJ: { name: '熊本',         area: '熊本県',     jp: true,  lat: 32.8373, lon: 130.8550 },
  KOJ: { name: '鹿児島',       area: '鹿児島県',   jp: true,  lat: 31.8034, lon: 130.7190 },
  KUH: { name: '釧路',         area: '北海道',     jp: true,  lat: 43.0410, lon: 144.1930 },
  MMD: { name: '南大東',       area: '沖縄県',     jp: true,  lat: 25.8465, lon: 131.2630 },
  MSJ: { name: '三沢',         area: '青森県',     jp: true,  lat: 40.7032, lon: 141.3680 },
  NRT: { name: '成田',         area: '千葉県',     jp: true,  lat: 35.7686, lon: 140.3887 },
  OIR: { name: '奥尻',         area: '北海道',     jp: true,  lat: 42.0717, lon: 139.4330 },
  OIT: { name: '大分',         area: '大分県',     jp: true,  lat: 33.4794, lon: 131.7370 },
  OKA: { name: '那覇',         area: '沖縄県',     jp: true,  lat: 26.1924, lon: 127.6398 },
  OKD: { name: '丘珠',         area: '北海道',     jp: true,  lat: 43.1174, lon: 141.3813 },
  OKJ: { name: '岡山',         area: '岡山県',     jp: true,  lat: 34.7569, lon: 133.8550 },
  RIS: { name: '利尻',         area: '北海道',     jp: true,  lat: 45.2420, lon: 141.1860 },
  TAK: { name: '高松',         area: '香川県',     jp: true,  lat: 34.2150, lon: 134.0155 },
  TKS: { name: '徳島',         area: '徳島県',     jp: true,  lat: 34.1326, lon: 134.6078 },
  UBJ: { name: '山口宇部',     area: '山口県',     jp: true,  lat: 33.9300, lon: 131.2790 },
  '青ヶ島': { name: '青ヶ島ヘリポート', area: '東京都', jp: true, lat: 32.4679, lon: 139.7604 },
  ICN: { name: '仁川',         area: '韓国',       jp: false, lat: 37.4602, lon: 126.4407 },
  JFK: { name: 'ニューヨーク(JFK)', area: 'アメリカ', jp: false, lat: 40.6398, lon: -73.7789 },
  KUL: { name: 'クアラルンプール', area: 'マレーシア', jp: false, lat: 2.7456, lon: 101.7099 },
  SIN: { name: 'シンガポール(チャンギ)', area: 'シンガポール', jp: false, lat: 1.3502, lon: 103.9944 },
};

// 大圏距離(km)。どちらかがマスターになければ null
function airportDistanceKm(a, b) {
  const p = AIRPORTS[a], q = AIRPORTS[b];
  if (!p || !q) return null;
  const R = 6371.0088, rad = Math.PI / 180;
  const dLat = (q.lat - p.lat) * rad, dLon = (q.lon - p.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const KM_PER_MILE = 1.609344;

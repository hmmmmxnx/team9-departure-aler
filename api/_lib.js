// 공통 함수: 카카오 API, Supabase, 웹 푸시, 한국 시간 계산
import webpush from 'web-push';

/* ---------- 응답 ---------- */
export const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) {
    console.error(e);
    // 사용자가 장소나 경로를 찾다가 실패하면 이유만 남김(검색어·장소는 남기지 않음)
    if (e.why && req.user && !req.quiet) await logEvent(req.user.id, 'route_fail', { why: e.why, mode: String((req.query || {}).mode || (req.body || {}).mode || 'car').slice(0, 10) });
    res.status(e.status || 500).json({ error: String(e.message || e) });
  }
};
// why: 카카오 검색·길찾기가 실패한 이유(이용 기록에 남김)
export const fail = (status, message, why) => Object.assign(new Error(message), { status, why });
export const isDevice = s => typeof s === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(s);
export const num = v => { const n = v === null || v === '' ? NaN : Number(v); if (!Number.isFinite(n)) throw fail(400, '좌표가 올바르지 않아요'); return n; };

/* ---------- 한국 시간 ---------- */
const KST = 9 * 3600e3;
const z = n => String(n).padStart(2, '0');
export function kstParts(ms = Date.now()) {
  const d = new Date(ms + KST);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}
export const kstDate = (ms = Date.now()) => { const p = kstParts(ms); return `${p.y}-${z(p.m)}-${z(p.d)}`; };
export const kstStamp = ms => { const p = kstParts(ms); return `${p.y}${z(p.m)}${z(p.d)}${z(p.h)}${z(p.min)}`; };
export const kstHM = ms => { const p = kstParts(ms); return `${z(p.h)}:${z(p.min)}`; };
// p(한국 날짜)의 hh:mm 을 UTC 밀리초로
export function kstAt(p, hhmm) {
  const [h, mi] = hhmm.split(':').map(Number);
  return Date.UTC(p.y, p.m - 1, p.d, h, mi) - KST;
}

export const partsOf = d => { const [y, m, dd] = d.split('-').map(Number); return { y, m, d: dd }; }; // 'YYYY-MM-DD'

/* ---------- 추천 출발 시각 ---------- */
// 여유 시간이 10분이면 '늦어도' 시각보다 10~15분 일찍 출발을 추천하고, 추천 시간대가 시작되기 5분 전에 알림 (화면 app.js와 같은 규칙)
export const BUFFERS = [5, 10, 15, 20];
export const DEFAULT_BUFFER = 10;
// '자주 가는 길'의 지연 알림 기준: 평소보다 이만큼(분) 이상 더 걸리면 지연 알림, 아니면 출발 알림. 여유 시간처럼 계정에 하나만 저장
export const THRESHOLDS = [5, 10, 15, 20];
export const DEFAULT_THRESHOLD = 10;
export const departPlan = (latest, buffer) => ({ from: latest - (buffer + 5) * 60e3, to: latest - buffer * 60e3, alertAt: latest - (buffer + 10) * 60e3 });

// 일정의 출발 시각 계산에 쓸 소요시간(화면 app.js의 currentMin과 같은 규칙). pred: 오늘 마지막으로 확인한 소요시간(없으면 null)
// 자동차·대중교통은 늘든 줄든 최신 값을 씀. 오늘 기록이 없으면(자정이 지난 경우 등) 알림으로 마지막에 알려 준 값, 그것도 없으면 등록할 때 계산한 값
// 도보·자전거는 등록할 때 한 번 계산한 값을 그대로 씀
export const plannedMin = (r, pred) => isFixed(r.mode) ? r.baseline_min : pred ?? r.alerted_min ?? r.baseline_min;

/* ---------- 이동 방식 ---------- */
export const MODES = ['car', 'transit', 'walk', 'bike'];
export const isFixed = mode => mode === 'walk' || mode === 'bike'; // 소요시간이 변하지 않아 다시 확인하지 않음
export const MODE_BY = { car: '차로', transit: '대중교통으로', walk: '걸어서', bike: '자전거로' };

/* ---------- 카카오 ---------- */
export async function kakao(url) {
  const key = process.env.KAKAO_REST_KEY;
  if (!key) throw fail(500, 'KAKAO_REST_KEY 환경변수가 없어요');
  // 응답이 없으면 6초 뒤 포기. 연결 실패나 카카오 서버 오류(5xx)는 한 번만 다시 시도(사용량 초과·잘못된 요청은 다시 보내지 않음)
  const call = () => fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(6000) }).catch(e => { console.error('kakao', e.name); return null; });
  let r = await call();
  if (!r || r.status >= 500) { await new Promise(ok => setTimeout(ok, 300)); r = await call(); }
  if (!r) throw fail(504, '카카오 길찾기 서버가 응답하지 않아요. 잠시 뒤 다시 시도해 주세요', 'timeout');
  const j = await r.json().catch(() => ({}));
  if (r.status === 429 || j.code === -10) throw fail(429, '카카오 사용량 한도를 넘었어요. 잠시 뒤 다시 시도해 주세요', 'quota');
  if (!r.ok && typeof j.status === 'string') return j; // 경로 조회가 '경로 없음' 같은 이유(status)를 오류 코드와 함께 준 경우
  if (!r.ok) throw fail(502, `카카오 API 오류 ${r.status}: ${j.msg || j.message || JSON.stringify(j).slice(0, 160)}`, 'kakao_error');
  return j;
}

// 카카오가 경로를 못 찾은 이유(result_code)를 쉬운 말로
const ROUTE_ERRORS = {
  1: '차로 갈 수 있는 길을 찾지 못했어요. 장소를 다시 골라 주세요',
  101: "'꼭 지나는 곳' 근처에서 차가 다니는 길을 찾지 못했어요. 가까운 다른 장소로 골라 주세요",
  102: '출발지 근처에서 차가 다니는 길을 찾지 못했어요. 가까운 다른 장소로 골라 주세요',
  103: '도착지 근처에서 차가 다니는 길을 찾지 못했어요. 가까운 다른 장소로 골라 주세요',
  104: '출발지와 도착지가 너무 가까워요',
  105: '출발지 근처 도로가 지금 통제 중이에요. 잠시 뒤 다시 시도해 주세요',
  106: '도착지 근처 도로가 지금 통제 중이에요. 잠시 뒤 다시 시도해 주세요',
  107: "'꼭 지나는 곳' 근처 도로가 지금 통제 중이에요. 잠시 뒤 다시 시도하거나 다른 장소로 골라 주세요"
};

// 자동차 소요시간. departAt(UTC ms)이 2분 이상 뒤면 미래 운행 정보, 아니면 실시간 길찾기
// vias: 꼭 지나는 곳 [{ x, y }] (순서대로 지나감. 카카오는 5곳까지 허용)
export async function eta({ ox, oy, dx, dy, departAt = null, vias = [] }) {
  const way = (vias || []).map(v => `${v.x},${v.y}`).join('|');
  const q = `origin=${ox},${oy}&destination=${dx},${dy}&priority=RECOMMEND${way ? `&waypoints=${encodeURIComponent(way)}` : ''}`;
  const future = departAt && departAt - Date.now() > 2 * 60e3;
  const url = future
    ? `https://apis-navi.kakaomobility.com/v1/future/directions?${q}&departure_time=${kstStamp(departAt)}`
    : `https://apis-navi.kakaomobility.com/v1/directions?${q}`;
  const j = await kakao(url);
  const rt = j.routes && j.routes[0];
  if (!rt || rt.result_code !== 0) throw fail(422, (rt && ROUTE_ERRORS[rt.result_code]) || (rt && rt.result_msg) || '경로를 찾지 못했어요', `car_${rt ? rt.result_code : 'none'}`);
  return { sec: rt.summary.duration, meters: rt.summary.distance, future: !!future };
}

// 출발이 가까울 때 쓰는 자동차 소요시간. 미래 운행 정보는 방금 난 사고를 반영하는지 알 수 없어서, 지금 출발할 때의 실시간 소요시간도 함께 물어 더 긴 쪽을 씀
// 한쪽이 실패하면 다른 쪽만 씀
export async function etaNear(p) {
  if (!(p.departAt - Date.now() > 2 * 60e3)) return eta(p); // 이때는 eta가 이미 실시간으로 물음
  const got = await Promise.allSettled([eta(p), eta({ ...p, departAt: null })]), ok = got.filter(x => x.status === 'fulfilled').map(x => x.value);
  if (!ok.length) throw got[0].reason;
  return ok.reduce((a, b) => (b.sec > a.sec ? b : a));
}

/* ---------- 장소 ---------- */
// 카카오 이용 정책: 검색으로 받은 장소 이름·주소·좌표는 DB에 저장할 수 없고, 장소 ID와 사용자가 직접 적은 글자만 저장할 수 있음
// 그래서 장소는 아래 두 모양으로만 저장하고, 좌표가 필요할 때마다 저장한 검색어로 다시 검색해 ID가 같은 곳을 찾아 쓰고 버림
//   검색해서 고른 장소: { name, word, id }  name: 사용자가 붙인 이름이나 검색어, word: 사용자가 적은 검색어, id: 카카오 장소 ID
//   현재 위치(기기 GPS): { name, x, y }      카카오에서 받은 값이 아니라서 좌표를 저장함
const tidy = (v, n) => String(v || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, n);
export function placeIn(v) {
  if (!v || typeof v !== 'object') throw fail(400, '장소를 다시 골라 주세요');
  // 예전 화면은 카카오 좌표를 gps 표시 없이 보냄. 저장하면 안 되므로 받지 않음
  if (v.id === undefined && v.gps !== true) throw fail(400, '앱이 새로 바뀌었어요. 화면을 새로고침한 뒤 장소를 다시 골라 주세요');
  if (v.id === undefined) return { name: tidy(v.name, 60) || '현재 위치', x: num(v.x), y: num(v.y) };
  const id = String(v.id), word = tidy(v.word, 60);
  if (!/^\d{1,20}$/.test(id) || word.length < 2) throw fail(400, '장소를 검색해서 다시 골라 주세요');
  return { name: tidy(v.name, 60) || word, word, id };
}
export const samePlace = (a, b) => !!a && !!b && (a.id || b.id ? a.id === b.id : Math.abs(a.x - b.x) < 5e-5 && Math.abs(a.y - b.y) < 5e-5); // 좌표는 약 5m
export const searchPlaces = (word, size, page = 1) => kakao(`https://dapi.kakao.com/v2/local/search/keyword.json?size=${size}&page=${page}&query=${encodeURIComponent(word)}`);
// 저장한 장소의 지금 좌표. 돌려준 값은 계산에만 쓰고 저장하지 말 것
export async function locate(p) {
  if (!p) throw fail(422, '장소를 다시 골라 주세요');
  if (!p.id) return { x: p.x, y: p.y };
  for (let page = 1; page <= 3; page++) { // 카카오는 45개까지만 보여 줌
    const j = await searchPlaces(p.word, 15, page), d = (j.documents || []).find(k => String(k.id) === p.id);
    if (d) return { x: +d.x, y: +d.y, live: d.place_name };
    if (!j.meta || j.meta.is_end) break;
  }
  throw fail(422, `카카오에서 '${p.name}' 장소를 찾지 못했어요. 장소를 다시 골라 주세요`, 'place_gone');
}
// 보여 줄 이름: 사용자가 이름을 따로 붙이지 않았으면(이름=검색어) 방금 찾은 정식 이름. 알림에만 쓰고 저장하지 말 것 (화면 app.js의 nameOf와 같은 규칙)
const shown = (p, at) => (p && p.id && p.name === p.word && at.live) || (p ? p.name : '');
// 같은 장소는 한 번만 찾음. 한 번의 요청 안에서만 쓰고 버림
export function finder() {
  const seen = new Map();
  const find = p => { if (!p || !p.id) return locate(p); const k = p.id + p.word; if (!seen.has(k)) seen.set(k, locate(p)); return seen.get(k); };
  return async r => { const [o, d] = await Promise.all([find(r.origin), find(r.dest)]); return { ox: o.x, oy: o.y, dx: d.x, dy: d.y, from: shown(r.origin, o), to: shown(r.dest, d) }; };
}

/* ---------- 대중교통·도보·자전거 (카카오맵 경로 조회) ---------- */
// 문서: https://developers.kakao.com/docs/ko/kakaomap/rest-api  출발 시각을 넣는 칸이 없어서 조회한 시점의 결과만 알 수 있음
const routing = (kind, { ox, oy, dx, dy }) => kakao(`https://dapi.kakao.com/v2/routing/${kind}?start_x=${ox}&start_y=${oy}&end_x=${dx}&end_y=${dy}`);
const NO_ROUTE = '지금 경로를 찾을 수 없습니다. 나중에 다시 해주세요.';
const STATUS_ERRORS = {
  EQUAL_POINTS: '출발지와 도착지가 같아요', SAME_POINT: '출발지와 도착지가 같아요',
  STARTNODES_NULL: '출발지 근처에 정류장이나 역이 없어요. 가까운 다른 장소로 고르거나 다른 이동 방식을 골라 주세요',
  ENDNODES_NULL: '도착지 근처에 정류장이나 역이 없어요. 가까운 다른 장소로 고르거나 다른 이동 방식을 골라 주세요',
  START_LINK_NOT_FOUND: '출발지 근처에서 지나갈 수 있는 길을 찾지 못했어요. 가까운 다른 장소로 골라 주세요',
  END_LINK_NOT_FOUND: '도착지 근처에서 지나갈 수 있는 길을 찾지 못했어요. 가까운 다른 장소로 골라 주세요',
  TOO_FAR_AWAY: '이 방법으로 가기에는 너무 멀어요. 다른 이동 방식을 골라 주세요',
  TOO_MANY_SEARCH_LINK: '이 방법으로 가기에는 너무 멀어요. 다른 이동 방식을 골라 주세요'
};
const posNum = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

async function fixedEta(mode, p) {
  const j = await routing(mode === 'walk' ? 'walk' : 'bicycle', p);
  const sec = posNum(j.route?.properties?.totalTime);
  if (j.status !== 'OK' || !sec) { console.error('routing', mode, j.status); throw fail(422, STATUS_ERRORS[j.status] || NO_ROUTE, String(j.status && j.status !== 'OK' ? j.status : 'no_route').slice(0, 40)); }
  return { sec };
}

// 카카오 응답의 경로 하나를 화면과 알림에 쓸 모양으로. 빠진 항목이 있어도 소요시간만 있으면 쓸 수 있게 함
function transitOption(rt) {
  const p = rt?.properties || {}, sec = posNum(p.totalTime);
  if (!sec) return null;
  let walk = 0;
  const steps = [];
  for (const s of Array.isArray(rt.steps) ? rt.steps : []) {
    const q = s?.properties || {}, t = posNum(q.time);
    if (q.type === 'WALKING') { walk += t; if (t >= 30) steps.push({ type: 'WALKING', min: Math.max(1, Math.round(t / 60)) }); continue; }
    if (q.type !== 'BUS' && q.type !== 'SUBWAY') continue;
    // stops에 중간 정류장이 있든 없든 첫 번째가 타는 곳, 마지막이 내리는 곳
    const stops = (Array.isArray(q.stops) ? q.stops : []).map(x => x?.name).filter(Boolean).map(String);
    const names = [...new Set((Array.isArray(q.vehicles) ? q.vehicles : []).map(x => x?.name).filter(Boolean).map(String))];
    const line = names.slice(0, 3).map(n => (q.type === 'BUS' && /^[\d-]+$/.test(n) ? n + '번' : n)).join('·') || (q.type === 'BUS' ? '버스' : '지하철');
    steps.push({ type: q.type, min: Math.max(1, Math.round(t / 60)), line, from: stops.length > 1 ? stops[0] : null, to: stops.length > 1 ? stops[stops.length - 1] : null, guide: String(q.guidance || '').slice(0, 120) });
  }
  const rides = steps.filter(s => s.type !== 'WALKING').length;
  const transfers = Number.isInteger(p.transfers) && p.transfers >= 0 ? p.transfers : Math.max(0, rides - 1);
  return { sec, min: Math.max(1, Math.round(sec / 60)), transfers, walkMin: Math.round(walk / 60), steps };
}

// 최소 시간 경로를 고르고, 그 경로가 환승 2번 이상이거나 15분 이상 걸을 때만, 10분 안쪽으로 더 걸리면서 덜 힘든 경로를 모두 함께 고름(소요시간이 짧은 순서)
export const TOUGH = { transfers: 2, walk: 15, extra: 10 };
export function pickTransit(options) {
  const [fast, ...rest] = [...options].sort((a, b) => a.sec - b.sec || a.transfers - b.transfers || a.walkMin - b.walkMin);
  if (!fast) return [];
  if (fast.transfers < TOUGH.transfers && fast.walkMin < TOUGH.walk) return [fast];
  const seen = new Set();
  const easier = rest.filter(o => o.min - fast.min <= TOUGH.extra && (
    (o.transfers < fast.transfers && o.walkMin <= fast.walkMin + 2) || (o.transfers === fast.transfers && o.walkMin <= fast.walkMin - 5)
  )).filter(o => { const k = transitBrief(o) || String(o.sec); return !seen.has(k) && seen.add(k); }); // 똑같은 경로가 겹쳐 오면 빠른 것 하나만
  return [fast, ...easier];
}
async function transitEta(p) {
  const j = await routing('publictraffic', p);
  const options = pickTransit((j.status === 'OK' && Array.isArray(j.routes) ? j.routes : []).map(transitOption).filter(Boolean));
  if (!options.length) { console.error('routing transit', j.status); throw fail(422, STATUS_ERRORS[j.status] || NO_ROUTE, String(j.status && j.status !== 'OK' ? j.status : 'no_route').slice(0, 40)); }
  return { sec: options[0].sec, options };
}
// 이동 방식에 맞는 소요시간. 대중교통은 { sec, options: [최소 시간 경로, ...덜 힘든 경로들] }
export const etaBy = (mode, p) => mode === 'transit' ? transitEta(p) : isFixed(mode) ? fixedEta(mode, p) : eta(p);

// '강남역 2호선 승차 → 사당역 4호선 환승 → 명동역 하차'
export function transitBrief(o) {
  const rides = o.steps.filter(s => s.type !== 'WALKING');
  if (rides.some(s => !s.from || !s.to)) return rides.map(s => s.guide || s.line).join(' → ');
  const out = [];
  rides.forEach((s, i) => {
    const prev = rides[i - 1];
    if (prev && prev.to !== s.from) out.push(`${prev.to} 하차`);
    out.push(`${s.from} ${s.line} ${prev && prev.to === s.from ? '환승' : '승차'}`);
  });
  if (rides.length) out.push(`${rides[rides.length - 1].to} 하차`);
  return out.join(' → ');
}

// 카카오는 대중교통 운행 시간을 알려 주지 않아서, a~b(UTC 밀리초)가 한국 시간 밤 11시~새벽 6시와 겹치면 안내 문구를 붙임 (화면 app.js와 같은 규칙)
export const NIGHT_NOTE = '이 시간에는 버스나 지하철이 다니지 않을 수 있어요. 카카오맵에서 운행 시간을 꼭 확인해 주세요.';
export function isNight(a, b) {
  const t = (a + KST + 3600e3) % 864e5; // 밤 11시부터 지난 시간
  return t < 7 * 3600e3 || b - a > 864e5 - t;
}

// 카카오맵 길찾기 링크(화면 app.js의 kmapBtn과 같은 형식). r: 일정, p: 방금 찾은 좌표(finder)
const KMAP_BY = { car: 'car', transit: 'traffic', walk: 'walk', bike: 'bicycle' };
export function kmapUrl(r, p) {
  const pt = (name, x, y, or) => `${encodeURIComponent([...String(name || '').replace(/[,/\\]+/g, ' ')].slice(0, 20).join('').trim() || or)},${y},${x}`;
  return `https://map.kakao.com/link/by/${KMAP_BY[r.mode] || 'car'}/${pt(p.from, p.ox, p.oy, '출발지')}/${pt(p.to, p.dx, p.dy, '도착지')}`;
}

/* ---------- Supabase (REST) ---------- */
function supa() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw fail(500, 'SUPABASE_URL 또는 SUPABASE_SERVICE_ROLE_KEY 환경변수가 없어요');
  return { base: url.replace(/\/$/, ''), key };
}
function headers(key, extra = {}) {
  const h = { apikey: key, 'Content-Type': 'application/json', ...extra };
  if (!key.startsWith('sb_') && !h.Authorization) h.Authorization = `Bearer ${key}`; // 예전 형식(service_role JWT) 키
  return h;
}
export async function db(path, { method = 'GET', body, prefer } = {}) {
  const { base, key } = supa();
  const r = await fetch(`${base}/rest/v1/${path}`, { method, headers: headers(key, prefer ? { Prefer: prefer } : {}), body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw fail(500, `DB 오류 ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
export const q = v => encodeURIComponent(String(v));

/* ---------- 이용 기록 (events) ---------- */
// day('YYYY-MM-DD'): 서버가 남기는 알림 발송·교통 확인은 시각이 카카오 소요시간으로 계산한 값이라 날짜만 남김(그날 0시로 저장)
// 기록에 실패해도 하던 일은 계속함. must: 꼭 저장해야 하는 기록(설문 답변)이면 오류를 냄
export async function logEvent(uid, type, data = {}, { device = null, day = null, must = false } = {}) {
  try { await db('events', { method: 'POST', body: { device_id: device, user_id: uid || null, type, data, ...(day ? { created_at: `${day}T00:00:00+09:00` } : {}) } }); }
  catch (e) { if (must) throw e; console.error('logEvent', type, e); }
}
// 구독이 만료된 기기: 더 보내지 않게 지우고 알림이 꺼진 것으로 남김. d: { id, user_id }
export async function dropDevice(d, day = kstDate()) {
  await db(`devices?id=eq.${q(d.id)}`, { method: 'PATCH', body: { push: null } });
  await logEvent(d.user_id, 'push_off', { how: 'expired' }, { device: d.id, day });
}

/* ---------- 로그인 (Supabase Auth) ---------- */
export async function gotrue(path, { method = 'POST', body, token } = {}) {
  const { base, key } = supa();
  const r = await fetch(`${base}/auth/v1/${path}`, { method, headers: headers(key, token ? { Authorization: `Bearer ${token}` } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
export async function requireUser(req) {
  const m = (req.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!m) throw fail(401, '로그인이 필요해요');
  const { ok, status, j } = await gotrue('user', { method: 'GET', token: m[1] }).catch(e => { console.error('gotrue', e); return { ok: false, status: 503, j: {} }; });
  if (status >= 500 || status === 429) throw fail(503, '로그인을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요'); // 로그인 서버의 일시적인 문제. 401로 답하면 화면이 로그아웃함
  if (!ok || !j.id) throw fail(401, '로그인이 만료됐어요. 다시 로그인해 주세요');
  return (req.user = { id: j.id, email: j.email });
}
export async function optionalUser(req) { try { return await requireUser(req); } catch (e) { return null; } }

/* ---------- 일정 연쇄 계산 ---------- */
export const toMin = s => { if (!s) return null; const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const fromMin = m => { m = ((m % 1440) + 1440) % 1440; return `${z(Math.floor(m / 60))}:${z(m % 60)}`; };
// 끝나는 시각(그날 0시부터 센 분). 안 적었으면 1시간 뒤, 약속 시각보다 이르면 다음 날(1440분 이상). 화면 app.js와 같은 규칙
export const endMin = r => r.end_time ? toMin(r.end_time) + (toMin(r.end_time) <= toMin(r.arrive_time) ? 1440 : 0) : toMin(r.arrive_time) + 60;
// list: 같은 날짜의 1회성 일정(약속 시각 순). idx 일정이 delay분 늦을 때, 앞 일정 장소에서 출발하는 뒤 일정들을 몇 시로 미뤄야 하는지
// minOf: 뒤 일정의 이동 시간(plannedMin으로 구한 최신 값), over: 밤 12시를 넘겨야 해서 시각을 추천할 수 없음
export function cascade(list, idx, delay, minOf) {
  const out = []; let shift = delay;
  for (let i = idx + 1; i < list.length && shift > 0; i++) {
    const prev = list[i - 1], cur = list[i];
    if (!cur.from_prev || cur.baseline_min == null) break; // 끝난 일정은 소요시간을 지웠음
    const assumed = !prev.end_time;
    const late = endMin(prev) + shift + minOf(cur) - toMin(cur.arrive_time);
    if (late <= 0) break;
    const to = Math.ceil((toMin(cur.arrive_time) + late) / 5) * 5;
    out.push({ id: cur.id, title: cur.name, from: cur.arrive_time, to: fromMin(to), over: to >= 1440, late, assumed, contact: cur.contact_name || '' });
    shift = to - toMin(cur.arrive_time);
  }
  return out;
}

/* ---------- 웹 푸시 ---------- */
// 성공하면 true, 구독이 만료됐으면 'gone'. ttl: 휴대폰이 꺼져 있을 때 기다리는 시간(초)
export async function push(sub, payload, ttl = 1800) {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:team9@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  try {
    await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: ttl, urgency: 'high' });
    return true;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) return 'gone';
    throw e;
  }
}

// 한 사용자의 모든 기기로 알림
export async function pushUser(userId, payload) {
  const ds = await db(`devices?user_id=eq.${q(userId)}&push=not.is.null&select=id,push`);
  let sent = 0;
  for (const d of ds) {
    const r = await push(d.push, payload);
    if (r === 'gone') await dropDevice({ ...d, user_id: userId });
    else sent++;
  }
  return sent;
}

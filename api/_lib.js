// 공통 함수: 카카오 API, Supabase, 웹 푸시, 한국 시간 계산
import webpush from 'web-push';

/* ---------- 응답 ---------- */
export const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) { console.error(e); res.status(e.status || 500).json({ error: String(e.message || e) }); }
};
export const fail = (status, message) => Object.assign(new Error(message), { status });
export const isDevice = s => typeof s === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(s);
export const num = v => { const n = Number(v); if (!Number.isFinite(n)) throw fail(400, '좌표가 올바르지 않아요'); return n; };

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

/* ---------- 카카오 ---------- */
export async function kakao(url) {
  const key = process.env.KAKAO_REST_KEY;
  if (!key) throw fail(500, 'KAKAO_REST_KEY 환경변수가 없어요');
  const r = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw fail(502, `카카오 API 오류 ${r.status}: ${j.msg || j.message || JSON.stringify(j).slice(0, 160)}`);
  return j;
}

// 자동차 소요시간. departAt(UTC ms)이 2분 이상 뒤면 미래 운행 정보, 아니면 실시간 길찾기
export async function eta({ ox, oy, dx, dy, departAt = null }) {
  const q = `origin=${ox},${oy}&destination=${dx},${dy}&priority=RECOMMEND`;
  const future = departAt && departAt - Date.now() > 2 * 60e3;
  const url = future
    ? `https://apis-navi.kakaomobility.com/v1/future/directions?${q}&departure_time=${kstStamp(departAt)}`
    : `https://apis-navi.kakaomobility.com/v1/directions?${q}`;
  const j = await kakao(url);
  const rt = j.routes && j.routes[0];
  if (!rt || rt.result_code !== 0) throw fail(422, (rt && rt.result_msg) || '경로를 찾지 못했어요');
  return { sec: rt.summary.duration, meters: rt.summary.distance, future: !!future };
}

/* ---------- Supabase (REST) ---------- */
export async function db(path, { method = 'GET', body, prefer } = {}) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw fail(500, 'SUPABASE_URL 또는 SUPABASE_SERVICE_ROLE_KEY 환경변수가 없어요');
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`; // 예전 형식(service_role JWT) 키
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw fail(500, `DB 오류 ${r.status}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}

/* ---------- 웹 푸시 ---------- */
// 성공하면 true, 구독이 만료됐으면 'gone'
export async function push(sub, payload) {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:team9@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  try {
    await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 1800, urgency: 'high' });
    return true;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) return 'gone';
    throw e;
  }
}

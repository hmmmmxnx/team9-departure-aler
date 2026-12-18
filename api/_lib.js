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
  const { ok, j } = await gotrue('user', { method: 'GET', token: m[1] });
  if (!ok || !j.id) throw fail(401, '로그인이 만료됐어요. 다시 로그인해 주세요');
  return { id: j.id, email: j.email };
}
export async function optionalUser(req) { try { return await requireUser(req); } catch (e) { return null; } }

/* ---------- 일정 연쇄 계산 ---------- */
export const toMin = s => { if (!s) return null; const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const fromMin = m => { m = ((m % 1440) + 1440) % 1440; return `${z(Math.floor(m / 60))}:${z(m % 60)}`; };
// list: 같은 날짜의 1회성 일정(약속 시각 순). idx 일정이 delay분 늦을 때, 앞 일정 장소에서 출발하는 뒤 일정들을 몇 시로 미뤄야 하는지
export function cascade(list, idx, delay) {
  const out = []; let shift = delay;
  for (let i = idx + 1; i < list.length && shift > 0; i++) {
    const prev = list[i - 1], cur = list[i];
    if (!cur.from_prev) break;
    const assumed = !prev.end_time;
    const prevEnd = (prev.end_time ? toMin(prev.end_time) : toMin(prev.arrive_time) + 60) + shift;
    const late = prevEnd + cur.baseline_min - toMin(cur.arrive_time);
    if (late <= 0) break;
    const to = Math.ceil((toMin(cur.arrive_time) + late) / 5) * 5;
    out.push({ id: cur.id, title: cur.name, from: cur.arrive_time, to: fromMin(to), late, assumed, contact: cur.contact_name || '' });
    shift = to - toMin(cur.arrive_time);
  }
  return out;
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

// 한 사용자의 모든 기기로 알림
export async function pushUser(userId, payload) {
  const ds = await db(`devices?user_id=eq.${q(userId)}&push=not.is.null&select=id,push`);
  let sent = 0;
  for (const d of ds) {
    const r = await push(d.push, payload);
    if (r === 'gone') await db(`devices?id=eq.${q(d.id)}`, { method: 'PATCH', body: { push: null } });
    else sent++;
  }
  return sent;
}

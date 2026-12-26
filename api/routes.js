// 경로와 일정 (로그인 필요)
// GET    /api/routes                     내 고정 경로 + 오늘 이후 1회성 일정 + 오늘 확인 기록
//        장소(origin·dest·vias)를 저장하는 모양은 _lib.js의 '장소' 참고. 카카오에서 받은 이름·좌표는 저장하지 않음
// POST   { kind:'repeat', usual, vias, sure, ... }  고정 경로 등록. usual: 사용자가 적은 평소 출발 시각과 도착 시각의 차이(분), vias: 꼭 지나는 곳(최대 2곳)
//        카카오 예상과 많이 다르면 저장하지 않고 { confirm }을 돌려줌. 그래도 등록하려면 sure:true
// POST   { kind:'once', mode, ... }      1회성(가변) 일정 등록. mode: car(기본)·transit·walk·bike
// PATCH  { id, arrive_time }             일정 시각만 변경(뒤로 미루기)
// PATCH  { id, end_time }                일정의 끝나는 시각만 변경(늦게 끝날 때). 이동 시간과 알림은 그대로
// PATCH  { id, dest, date, arrive, ... }  일정 수정(등록할 때와 같은 항목을 모두 보냄)
//        일정을 추가·수정·삭제하면 '앞 일정 장소에서 출발'하는 다른 일정의 출발지와 이동 시간도 다시 계산하고 { changed }로 알려 줌
// PATCH  { id, shift }                   고정 경로의 출발 시각을 평소보다 몇 분 앞당길지(5분 단위) · 0이면 원래대로
// PATCH  { id, kind:'repeat', ... }      고정 경로 수정(등록할 때와 같은 항목을 모두 보냄. { confirm }도 등록할 때와 같음)
// PUT    { action:'claim', device }      로그인 전에 이 기기로 만든 경로를 내 계정으로 옮기기
// DELETE /api/routes?id=                 삭제
import { handle, db, eta, etaBy, isFixed, MODES, fail, isDevice, placeIn, samePlace, locate, q, requireUser, kstParts, kstAt, kstDate, kstHM, toMin, fromMin, partsOf, DEFAULT_THRESHOLD, logEvent } from './_lib.js';
import { canShift, MAX_SHIFT, SHIFT_STEP } from './_repeat.js';

// 이용 기록에 남길 약속 정보
const apptLog = r => ({ id: r.id, date: r.date, time: r.arrive_time, mode: r.mode });
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const SAME_END = '끝나는 시각이 약속 시각과 같아요. 다시 확인해 주세요'; // 약속 시각보다 이르면 다음 날에 끝나는 일정
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function nextDepart(days, hhmm) {
  const now = Date.now();
  for (let i = 0; i < 8; i++) {
    const p = kstParts(now + i * 864e5);
    if (!days.includes(p.dow)) continue;
    const at = kstAt(p, hhmm);
    if (at - now > 5 * 60e3) return at;
  }
  return null;
}
const MAX_VIAS = 2;
const usualMin = v => { if (!Number.isInteger(v) || v < 1 || v > 600) throw fail(400, '평소 출발 시각과 도착 시각을 다시 확인해 주세요. 10시간 이내여야 해요'); return v; };

/* ---------- 일정의 이동 시간 ---------- */
const UUID = /^[0-9a-f-]{36}$/;
const arriveMs = r => kstAt(partsOf(r.date), r.arrive_time);
const modeOf = v => { if (v === undefined) return 'car'; if (!MODES.includes(v)) throw fail(400, '이동 방식을 다시 골라 주세요'); return v; };
// 약속 시각에 도착하려면 몇 분 걸리는지. 자동차: 대략 계산 → 그 출발 시각으로 다시 계산
// 도보·자전거는 이 값으로 확정, 대중교통은 지금 조회한 최소 시간(출발할 무렵 cron이 다시 확인)
// 일정 화면에서는 도착지를 '일정 장소'라고 부르므로 오류 문구도 맞춤
const travelMin = (...a) => calcTravel(...a).catch(e => { e.message = e.message.replaceAll('도착지', '일정 장소'); throw e; });
async function calcTravel(o, d, arriveAt, mode) {
  const [a, z] = await Promise.all([locate(o), locate(d)]), p = { ox: a.x, oy: a.y, dx: z.x, dy: z.y };
  if (mode && mode !== 'car') return Math.max(1, Math.round((await etaBy(mode, p)).sec / 60));
  const r0 = await eta({ ...p, departAt: arriveAt - 3600e3 });
  const r1 = await eta({ ...p, departAt: arriveAt - r0.sec * 1000 }).catch(() => r0);
  return Math.max(1, Math.round(r1.sec / 60));
}
// 이동 시간이 바뀌면 이미 보낸 알림·교통 확인 표시도 지워서 새 시각으로 다시 알림
const timing = (r, min) => ({ baseline_min: min, depart_time: kstHM(arriveMs(r) - min * 60e3), alerted_min: null, last_alert_date: null, last_checked_at: null, depart_alert_key: null, delay_key: null });
const dayRoutes = (uid, date) => db(`routes?user_id=eq.${uid}&kind=eq.once&active=eq.true&date=eq.${date}&order=arrive_time,created_at`);
const prevOf = (day, r) => day.filter(x => x.id !== r.id && x.arrive_time < r.arrive_time).sort((a, b) => a.arrive_time.localeCompare(b.arrive_time)).pop();
// day: 바뀐 뒤의 하루 일정. '앞 일정 장소에서 출발'하는 일정의 출발지를 새 앞 일정에 맞추고, 저장할 내용을 돌려줌(저장은 하지 않음)
// keep: 앞 일정이 바뀌어도 출발지를 그대로 둠. lenient: 이동 시간을 계산하지 못하면 출발지를 그대로 둠(삭제는 막지 않게)
function relink(day, { skip, keep, lenient } = {}) {
  return Promise.all(day.map(async r => {
    if (!r.from_prev || r.baseline_min == null || !r.dest || r.id === skip) return null; // dest가 없으면 장소를 다시 골라야 하는 예전 일정
    const prev = prevOf(day, r), o = prev && prev.dest, stay = { r, body: { from_prev: false } };
    if (samePlace(o, r.origin)) return o.name === r.origin.name && o.word === r.origin.word ? null : { r, body: { origin: o } };
    if (!o || keep || arriveMs(r) <= Date.now()) return stay; // 앞 일정이 없거나, 이미 시작한 일정
    try { return { r, body: { origin: o, ...timing(r, await travelMin(o, r.dest, arriveMs(r), r.mode)) } }; }
    catch (e) {
      if (lenient) return stay;
      throw fail(e.status || 502, `뒤 일정 '${r.name}'의 이동 시간을 다시 계산하지 못해서 바꾸지 않았어요. ${e.message}`, e.why);
    }
  })).then(a => a.filter(Boolean));
}
async function saveLinks(list) {
  for (const { r, body } of list) {
    await db(`routes?id=eq.${r.id}`, { method: 'PATCH', body });
    if (body.baseline_min) await db(`checks?route_id=eq.${r.id}`, { method: 'DELETE' }); // 예전 경로의 확인 기록
  }
  return list.filter(x => x.body.baseline_min || x.body.from_prev === false).map(({ r, body }) => ({ name: r.name, origin: body.origin || r.origin || null, relinked: !!body.baseline_min }));
}
// 고정 경로의 입력을 확인해서 저장할 내용(row)을 돌려줌. 카카오 예상과 많이 다르면 { confirm }. old: 수정하기 전의 경로(새로 등록하면 없음)
async function repeatRow(b, uid, old) {
  if (!b.dest) throw fail(400, '도착지를 골라 주세요');
  if (!b.origin) throw fail(400, '출발지를 골라 주세요');
  if (!HHMM.test(b.depart || '')) throw fail(400, '출발 시각이 올바르지 않아요');
  const days = [...new Set((b.days || []).map(Number))].filter(x => x >= 0 && x <= 6);
  if (!days.length) throw fail(400, '요일을 하나 이상 골라 주세요');
  const o = placeIn(b.origin), d = placeIn(b.dest);
  const usual = usualMin(b.usual);
  if (b.vias !== undefined && !Array.isArray(b.vias)) throw fail(400, "'꼭 지나는 곳'을 다시 골라 주세요");
  const vias = (b.vias || []).map(placeIn);
  if (vias.length > MAX_VIAS) throw fail(400, `'꼭 지나는 곳'은 ${MAX_VIAS}곳까지 넣을 수 있어요`);
  const stops = [o, ...vias, d];
  if (stops.some((s, i) => i && samePlace(s, stops[i - 1]))) throw fail(400, vias.length ? "출발지, '꼭 지나는 곳', 도착지에 같은 장소가 이어져 있어요" : '출발지와 도착지가 같아요');
  const was = old && [old.origin, ...(old.vias || []), old.dest];
  // moved: 가는 길이나 출발 시각이 바뀜(새로 등록하는 경우 포함)
  const moved = !old || old.depart_time !== b.depart || was.length !== stops.length || was.some((s, i) => !samePlace(s, stops[i]));
  if (moved || old.baseline_min !== usual) { // 이름이나 요일만 바꿨으면 다시 확인하지 않음
    // 길을 찾을 수 있는지 미리 확인. 카카오 예상 시간은 화면에 한 번 보여 줄 뿐 저장하지 않음
    const at = await Promise.all(stops.map(locate)), from = at[0], to = at[at.length - 1];
    const est = Math.max(1, Math.round((await eta({ ox: from.x, oy: from.y, dx: to.x, dy: to.y, vias: at.slice(1, -1), departAt: nextDepart(days, b.depart) })).sec / 60));
    if (b.sure !== true) {
      const [set] = await db(`user_settings?user_id=eq.${uid}&select=threshold_min`);
      if (Math.abs(est - usual) >= (set ? set.threshold_min : DEFAULT_THRESHOLD)) return { confirm: { est, usual } };
    }
  }
  return { moved: moved || old.baseline_min !== usual, row: {
    name: String(b.name || '자주 가는 길').slice(0, 30),
    origin: o, dest: d,
    depart_time: b.depart, days, baseline_min: usual, usual_by_user: true, vias: vias.length ? vias : null
  } };
}

export default handle(async (req, res) => {
  const user = await requireUser(req);
  const uid = q(user.id);

  if (req.method === 'GET') {
    const today = kstDate();
    const all = await db(`routes?user_id=eq.${uid}&active=eq.true&order=created_at`);
    const routes = all.filter(r => r.kind !== 'once' || (r.date && r.date >= today));
    const checks = routes.length ? await db(`checks?route_id=in.(${routes.map(r => r.id).join(',')})&depart_date=eq.${today}&order=checked_at`) : [];
    return res.json({ routes, checks, today });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    if (!b.dest) throw fail(400, b.kind === 'once' ? '일정 장소를 골라 주세요' : '도착지를 골라 주세요');
    const d = placeIn(b.dest);
    let row, links = [];

    if (b.kind === 'once') {
      if (!DATE.test(b.date || '')) throw fail(400, '날짜를 골라 주세요');
      if (!HHMM.test(b.arrive || '')) throw fail(400, '약속 시각을 넣어 주세요');
      if (b.end && (!HHMM.test(b.end) || b.end === b.arrive)) throw fail(400, SAME_END);
      const arriveAt = kstAt(partsOf(b.date), b.arrive);
      const mode = modeOf(b.mode);
      if (arriveAt - Date.now() < 5 * 60e3) throw fail(400, '이미 지났거나 너무 가까운 시각이에요');

      const day = await dayRoutes(uid, b.date);
      let o;
      if (b.from_prev) {
        const prev = prevOf(day, { arrive_time: b.arrive });
        if (!prev) throw fail(400, '같은 날 이 시각보다 앞선 일정이 없어요. 출발지를 직접 골라 주세요');
        o = prev.dest;
      } else {
        if (!b.origin) throw fail(400, '출발지를 골라 주세요');
        o = placeIn(b.origin);
      }
      const baseline_min = await travelMin(o, d, arriveAt, mode);
      row = {
        user_id: user.id, kind: 'once', mode, name: String(b.name || '약속').slice(0, 30),
        origin: o, dest: d,
        date: b.date, arrive_time: b.arrive, end_time: b.end || null, from_prev: !!b.from_prev,
        contact_name: String(b.contact || '').trim().slice(0, 30) || null,
        depart_time: kstHM(arriveAt - baseline_min * 60e3), days: null, baseline_min
      };
      links = await relink([...day, row]); // 두 일정 사이에 끼워 넣으면 뒤 일정의 출발지가 바뀜
    } else {
      const r = await repeatRow(b, uid);
      if (r.confirm) return res.json({ confirm: r.confirm });
      row = { user_id: user.id, kind: 'repeat', ...r.row };
    }
    const [saved] = await db('routes', { method: 'POST', prefer: 'return=representation', body: row });
    await (saved.kind === 'once' ? logEvent(user.id, 'schedule_add', { ...apptLog(saved), from_prev: saved.from_prev }) : logEvent(user.id, 'route_add', { id: saved.id }));
    return res.json({ route: saved, changed: await saveLinks(links) });
  }

  if (req.method === 'PATCH') {
    const b = req.body || {}, { id, arrive_time } = b;
    if (b.kind === 'repeat') {
      if (!UUID.test(id || '')) throw fail(400, '잘못된 요청이에요');
      const mine = `routes?id=eq.${q(id)}&user_id=eq.${uid}&kind=neq.once&active=eq.true`;
      const [old] = await db(mine);
      if (!old) throw fail(404, '경로를 찾지 못했어요');
      const r = await repeatRow(b, uid, old);
      if (r.confirm) return res.json({ confirm: r.confirm });
      // 가는 길이나 시각이 바뀌면 오늘 확인 기록과 알림 표시, 앞당긴 시각을 지워서 새 경로로 다시 확인
      const [saved] = await db(mine, { method: 'PATCH', prefer: 'return=representation', body: { ...r.row, ...(r.moved ? { last_alert_date: null, last_checked_at: null, depart_alert_key: null, delay_key: null, shift_min: 0, recent: '', recent_on: null, delays: [] } : {}) } });
      if (!saved) throw fail(404, '경로를 찾지 못했어요');
      if (r.moved) await db(`checks?route_id=eq.${q(id)}`, { method: 'DELETE' });
      await logEvent(user.id, 'route_edit', { id });
      return res.json({ route: saved });
    }
    if (b.shift !== undefined) {
      if (!UUID.test(id || '')) throw fail(400, '잘못된 요청이에요');
      const mine = `routes?id=eq.${q(id)}&user_id=eq.${uid}&kind=neq.once&active=eq.true`, to = b.shift, on = to !== 0;
      if (!Number.isInteger(to) || to < 0 || to > MAX_SHIFT || to % SHIFT_STEP) throw fail(400, '앞당길 시간을 다시 골라 주세요');
      const [r] = await db(mine);
      if (!r) throw fail(404, '경로를 찾지 못했어요');
      if (on && (!canShift(r) || to <= r.shift_min)) throw fail(409, '이미 바뀌었어요. 화면을 새로고침해 주세요');
      // 바꾸고 나면 지난 지연 기록은 지우고 새로 셈. 두 번 눌러도 한 번만 바뀌게 그사이 바뀌지 않았을 때만 저장
      const [saved] = await db(`${mine}&shift_min=eq.${r.shift_min}`, { method: 'PATCH', prefer: 'return=representation', body: { shift_min: to, recent: '', delays: [] } });
      if (!saved) throw fail(409, '이미 바뀌었어요. 화면을 새로고침해 주세요');
      await logEvent(user.id, 'route_shift', { id, on, by: 'user' });
      return res.json({ ok: true, route: saved });
    }
    if (b.end_time !== undefined) {
      if (!UUID.test(id || '') || !HHMM.test(b.end_time || '')) throw fail(400, '잘못된 요청이에요');
      const mine = `routes?id=eq.${q(id)}&user_id=eq.${uid}&kind=eq.once&active=eq.true`;
      const [r] = await db(mine);
      if (!r) throw fail(404, '일정을 찾지 못했어요');
      if (b.end_time === r.arrive_time) throw fail(400, SAME_END);
      const [saved] = await db(mine, { method: 'PATCH', prefer: 'return=representation', body: { end_time: b.end_time } });
      if (!saved) throw fail(404, '일정을 찾지 못했어요');
      await logEvent(user.id, 'schedule_end', { id });
      return res.json({ ok: true, route: saved });
    }
    const full = !!b.dest;
    if (!UUID.test(id || '') || (!full && !HHMM.test(arrive_time || ''))) throw fail(400, '잘못된 요청이에요');
    const [r] = await db(`routes?id=eq.${q(id)}&user_id=eq.${uid}&kind=eq.once&active=eq.true`);
    if (!r) throw fail(404, '일정을 찾지 못했어요');
    if (r.baseline_min == null) throw fail(400, '이미 끝난 일정이라 바꿀 수 없어요');

    let body;
    if (full) {
      if (!DATE.test(b.date || '')) throw fail(400, '날짜를 골라 주세요');
      if (!HHMM.test(b.arrive || '')) throw fail(400, '약속 시각을 넣어 주세요');
      if (b.end && (!HHMM.test(b.end) || b.end === b.arrive)) throw fail(400, SAME_END);
      if (!b.from_prev && !b.origin) throw fail(400, '출발지를 골라 주세요');
      const d = placeIn(b.dest), o = b.from_prev ? null : placeIn(b.origin);
      body = {
        name: String(b.name || '약속').slice(0, 30), date: b.date, arrive_time: b.arrive, end_time: b.end || null, from_prev: !!b.from_prev,
        contact_name: String(b.contact || '').trim().slice(0, 30) || null,
        mode: b.mode === undefined ? r.mode : modeOf(b.mode),
        dest: d, ...(o ? { origin: o } : {})
      };
    } else {
      body = { arrive_time, end_time: r.end_time ? fromMin(toMin(r.end_time) + toMin(arrive_time) - toMin(r.arrive_time)) : null };
    }
    const next = { ...r, ...body }, retimed = next.date !== r.date || next.arrive_time !== r.arrive_time;
    if (full && retimed && arriveMs(next) - Date.now() < 5 * 60e3) throw fail(400, '이미 지났거나 너무 가까운 시각이에요');
    const day = [...(await dayRoutes(uid, next.date)).filter(x => x.id !== r.id), next];
    if (next.from_prev) {
      const prev = prevOf(day, next);
      if (prev) Object.assign(body, { origin: prev.dest });
      else if (full) throw fail(400, '같은 날 이 시각보다 앞선 일정이 없어요. 출발지를 직접 골라 주세요');
      else body.from_prev = false;
      Object.assign(next, body);
    }
    const moved = next.mode !== r.mode || !samePlace(next.origin, r.origin) || !samePlace(next.dest, r.dest);
    const [min, links, oldLinks] = await Promise.all([
      !moved && !retimed ? null
        : !moved && isFixed(next.mode) ? r.baseline_min // 도보·자전거는 시각만 바뀌면 다시 확인하지 않음
        : travelMin(next.origin, next.dest, arriveMs(next), next.mode).catch(e => { if (full || moved) throw e; return r.baseline_min; }),
      relink(day, { skip: r.id }),
      next.date === r.date ? [] : dayRoutes(uid, r.date).then(a => relink(a.filter(x => x.id !== r.id))) // 다른 날로 옮기면 원래 날의 뒤 일정도 맞춤
    ]);
    if (min) Object.assign(body, timing(next, min));
    const [saved] = await db(`routes?id=eq.${q(id)}&user_id=eq.${uid}&active=eq.true`, { method: 'PATCH', prefer: 'return=representation', body });
    if (!saved) throw fail(404, '일정을 찾지 못했어요');
    if (min) await db(`checks?route_id=eq.${q(id)}`, { method: 'DELETE' });
    await logEvent(user.id, full ? 'schedule_edit' : 'schedule_move', apptLog(saved));
    return res.json({ ok: true, route: saved, changed: await saveLinks([...links, ...oldLinks]) });
  }

  if (req.method === 'PUT') {
    const { device } = req.body || {};
    if (isDevice(device)) {
      await db(`routes?device_id=eq.${q(device)}&user_id=is.null`, { method: 'PATCH', body: { user_id: user.id } });
      await db(`devices?id=eq.${q(device)}`, { method: 'PATCH', body: { user_id: user.id } });
    }
    return res.json({ ok: true });
  }

  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) throw fail(400, '잘못된 요청이에요');
    const [gone] = await db(`routes?id=eq.${q(id)}&user_id=eq.${uid}&active=eq.true`, { method: 'PATCH', prefer: 'return=representation', body: { active: false, delays: [] } });
    if (gone) await logEvent(user.id, gone.kind === 'once' ? 'schedule_delete' : 'route_delete', { id });
    if (!gone || gone.kind !== 'once') return res.json({ ok: true });
    // 이미 시작한 일정을 지우면 사용자는 그 장소에 있으므로 뒤 일정의 출발지를 그대로 둠
    const links = await relink(await dayRoutes(uid, gone.date), { keep: arriveMs(gone) <= Date.now(), lenient: true });
    return res.json({ ok: true, changed: await saveLinks(links) });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});

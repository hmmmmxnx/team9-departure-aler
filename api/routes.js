// 경로와 일정 (로그인 필요)
// GET    /api/routes                     내 고정 경로 + 오늘 이후 1회성 일정 + 오늘 확인 기록
// POST   { kind:'repeat', ... }          고정 경로 등록
// POST   { kind:'once', ... }            1회성(가변) 일정 등록
// PATCH  { id, arrive_time }             일정 시각 변경(뒤로 미루기)
// PUT    { action:'claim', device }      로그인 전에 이 기기로 만든 경로를 내 계정으로 옮기기
// DELETE /api/routes?id=                 삭제
import { handle, db, eta, fail, isDevice, num, q, requireUser, kstParts, kstAt, kstDate, kstHM, toMin, fromMin } from './_lib.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const partsOf = d => { const [y, m, dd] = d.split('-').map(Number); return { y, m, d: dd }; };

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
const pt = v => ({ name: String((v && v.name) || '').slice(0, 60), x: num(v && v.x), y: num(v && v.y) });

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
    if (!b.dest) throw fail(400, '도착지를 골라 주세요');
    const d = pt(b.dest);
    const window_hours = [1, 2, 3].includes(+b.window) ? +b.window : 2;
    const threshold_min = [5, 10, 15, 20].includes(+b.threshold) ? +b.threshold : 10;
    let row;

    if (b.kind === 'once') {
      if (!DATE.test(b.date || '')) throw fail(400, '날짜를 골라 주세요');
      if (!HHMM.test(b.arrive || '')) throw fail(400, '약속 시각을 넣어 주세요');
      if (b.end && (!HHMM.test(b.end) || toMin(b.end) <= toMin(b.arrive))) throw fail(400, '끝나는 시각은 약속 시각보다 늦어야 해요');
      const arriveAt = kstAt(partsOf(b.date), b.arrive);
      if (arriveAt - Date.now() < 5 * 60e3) throw fail(400, '이미 지났거나 너무 가까운 시각이에요');

      let o;
      if (b.from_prev) {
        const [prev] = await db(`routes?user_id=eq.${uid}&kind=eq.once&active=eq.true&date=eq.${b.date}&arrive_time=lt.${b.arrive}&order=arrive_time.desc&limit=1`);
        if (!prev) throw fail(400, '같은 날 이 시각보다 앞선 일정이 없어요. 출발지를 직접 골라 주세요');
        o = { name: prev.dest_name, x: prev.dest_x, y: prev.dest_y };
      } else {
        if (!b.origin) throw fail(400, '출발지를 골라 주세요');
        o = pt(b.origin);
      }
      // 약속 시각에 도착하려면 몇 분 걸리는지: 대략 계산 → 그 출발 시각으로 다시 계산
      const r0 = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y, departAt: arriveAt - 3600e3 });
      const r1 = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y, departAt: arriveAt - r0.sec * 1000 }).catch(() => r0);
      const baseline_min = Math.max(1, Math.round(r1.sec / 60));
      row = {
        user_id: user.id, kind: 'once', name: String(b.name || '약속').slice(0, 30),
        origin_name: o.name, origin_x: o.x, origin_y: o.y, dest_name: d.name, dest_x: d.x, dest_y: d.y,
        date: b.date, arrive_time: b.arrive, end_time: b.end || null, from_prev: !!b.from_prev,
        contact_name: String(b.contact || '').trim().slice(0, 30) || null,
        depart_time: kstHM(arriveAt - baseline_min * 60e3), days: null, window_hours, threshold_min, baseline_min
      };
    } else {
      if (!b.origin) throw fail(400, '출발지를 골라 주세요');
      if (!HHMM.test(b.depart || '')) throw fail(400, '출발 시각이 올바르지 않아요');
      const days = [...new Set((b.days || []).map(Number))].filter(x => x >= 0 && x <= 6);
      if (!days.length) throw fail(400, '요일을 하나 이상 골라 주세요');
      const o = pt(b.origin);
      let r;
      try { r = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y, departAt: nextDepart(days, b.depart) }); }
      catch (e) { r = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y }); }
      row = {
        user_id: user.id, kind: 'repeat', name: String(b.name || '자주 가는 길').slice(0, 30),
        origin_name: o.name, origin_x: o.x, origin_y: o.y, dest_name: d.name, dest_x: d.x, dest_y: d.y,
        depart_time: b.depart, days, window_hours, threshold_min, baseline_min: Math.max(1, Math.round(r.sec / 60))
      };
    }
    const [saved] = await db('routes', { method: 'POST', prefer: 'return=representation', body: row });
    return res.json({ route: saved });
  }

  if (req.method === 'PATCH') {
    const { id, arrive_time } = req.body || {};
    if (!/^[0-9a-f-]{36}$/.test(id || '') || !HHMM.test(arrive_time || '')) throw fail(400, '잘못된 요청이에요');
    const [r] = await db(`routes?id=eq.${q(id)}&user_id=eq.${uid}&kind=eq.once`);
    if (!r) throw fail(404, '일정을 찾지 못했어요');
    const diff = toMin(arrive_time) - toMin(r.arrive_time);
    const body = {
      arrive_time, depart_time: fromMin(toMin(arrive_time) - r.baseline_min),
      end_time: r.end_time ? fromMin(toMin(r.end_time) + diff) : null, last_alert_date: null
    };
    await db(`routes?id=eq.${q(id)}`, { method: 'PATCH', body });
    return res.json({ ok: true, ...body });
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
    await db(`routes?id=eq.${q(id)}&user_id=eq.${uid}`, { method: 'PATCH', body: { active: false } });
    return res.json({ ok: true });
  }
  throw fail(405, '지원하지 않는 요청이에요');
});

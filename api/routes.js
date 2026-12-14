// 고정 경로
// GET    /api/routes?device=      내 경로와 오늘 확인 기록
// POST   /api/routes              경로 등록 (평소 소요시간을 미래 운행 정보로 측정)
// DELETE /api/routes?id=&device=  경로 삭제
import { handle, db, eta, fail, isDevice, num, kstParts, kstAt, kstDate } from './_lib.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// 다음 출발 시각(요일이 맞고 5분 이상 뒤)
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

export default handle(async (req, res) => {
  if (req.method === 'GET') {
    const device = req.query.device;
    if (!isDevice(device)) throw fail(400, '기기 정보가 없어요');
    const routes = await db(`routes?device_id=eq.${device}&active=eq.true&order=created_at`);
    let checks = [];
    if (routes.length) {
      checks = await db(`checks?route_id=in.(${routes.map(r => r.id).join(',')})&depart_date=eq.${kstDate()}&order=checked_at`);
    }
    return res.json({ routes, checks });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    if (!isDevice(b.device)) throw fail(400, '기기 정보가 없어요');
    if (!b.origin || !b.dest) throw fail(400, '출발지와 도착지를 선택해 주세요');
    if (!HHMM.test(b.depart || '')) throw fail(400, '출발 시각이 올바르지 않아요');
    const days = [...new Set((b.days || []).map(Number))].filter(d => d >= 0 && d <= 6);
    if (!days.length) throw fail(400, '요일을 하나 이상 골라 주세요');
    const window_hours = [1, 2, 3].includes(+b.window) ? +b.window : 2;
    const threshold_min = [5, 10, 15, 20].includes(+b.threshold) ? +b.threshold : 10;
    const o = { x: num(b.origin.x), y: num(b.origin.y) }, d = { x: num(b.dest.x), y: num(b.dest.y) };

    // 평소 소요시간: 다음 출발 시각 기준 미래 운행 정보 예측값
    let r;
    try { r = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y, departAt: nextDepart(days, b.depart) }); }
    catch (e) { r = await eta({ ox: o.x, oy: o.y, dx: d.x, dy: d.y }); }
    const baseline_min = Math.max(1, Math.round(r.sec / 60));

    await db('devices?on_conflict=id', { method: 'POST', body: { id: b.device }, prefer: 'resolution=merge-duplicates' });
    const [row] = await db('routes', {
      method: 'POST', prefer: 'return=representation',
      body: {
        device_id: b.device, name: String(b.name || '자주 가는 길').slice(0, 30),
        origin_name: String(b.origin.name || '').slice(0, 60), origin_x: o.x, origin_y: o.y,
        dest_name: String(b.dest.name || '').slice(0, 60), dest_x: d.x, dest_y: d.y,
        depart_time: b.depart, days, window_hours, threshold_min, baseline_min
      }
    });
    return res.json({ route: row });
  }

  if (req.method === 'DELETE') {
    const { id, device } = req.query;
    if (!isDevice(device) || !/^[0-9a-f-]{36}$/.test(id || '')) throw fail(400, '잘못된 요청이에요');
    await db(`routes?id=eq.${id}&device_id=eq.${device}`, { method: 'PATCH', body: { active: false } });
    return res.json({ ok: true });
  }

  throw fail(405, '지원하지 않는 요청이에요');
});

// 이 기기의 알림 켜기·끄기 (로그인 필요)
// POST   { device, sub }             알림 구독 저장
// DELETE /api/subscribe?device=      이 기기의 구독만 지움(알림 끄기, 로그아웃). 다른 기기와 일정·예약은 그대로
import { handle, db, fail, isDevice, q, requireUser } from './_lib.js';

export default handle(async (req, res) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') throw fail(405, '지원하지 않는 요청이에요');
  const user = await requireUser(req);
  if (req.method === 'DELETE') {
    const id = req.query.device;
    if (!isDevice(id)) throw fail(400, '잘못된 요청이에요');
    await db(`devices?id=eq.${q(id)}&user_id=eq.${q(user.id)}`, { method: 'PATCH', body: { push: null } });
    return res.json({ ok: true });
  }
  const { device, sub } = req.body || {};
  if (!isDevice(device) || !sub || !sub.endpoint) throw fail(400, '구독 정보가 올바르지 않아요');
  await db('devices?on_conflict=id', { method: 'POST', body: { id: device, push: sub, user_id: user.id }, prefer: 'resolution=merge-duplicates' });
  res.json({ ok: true });
});

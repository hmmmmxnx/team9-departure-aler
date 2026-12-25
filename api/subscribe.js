// 이 기기의 알림 켜기·끄기 (로그인 필요). 켜지거나 꺼질 때만 이용 기록(push_on, push_off)을 남김
// POST   { device, sub, os, app, auto }   알림 구독 저장. os: 기기 종류, app: 홈 화면 앱인지, auto: 버튼을 누르지 않고 앱이 다시 등록함(다시 로그인한 경우)
// DELETE /api/subscribe?device=&how=      이 기기의 구독만 지움(how: user 직접 끔, logout 로그아웃). 다른 기기와 일정·예약은 그대로
import { handle, db, fail, isDevice, q, requireUser, logEvent } from './_lib.js';

export default handle(async (req, res) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') throw fail(405, '지원하지 않는 요청이에요');
  const user = await requireUser(req);
  if (req.method === 'DELETE') {
    const id = req.query.device;
    if (!isDevice(id)) throw fail(400, '잘못된 요청이에요');
    const off = await db(`devices?id=eq.${q(id)}&user_id=eq.${q(user.id)}&push=not.is.null`, { method: 'PATCH', prefer: 'return=representation', body: { push: null } });
    if (off.length) await logEvent(user.id, 'push_off', { how: req.query.how === 'logout' ? 'logout' : 'user' }, { device: id });
    return res.json({ ok: true });
  }
  const { device, sub, os, app, auto } = req.body || {};
  if (!isDevice(device) || !sub || !sub.endpoint) throw fail(400, '구독 정보가 올바르지 않아요');
  const row = { push: sub, user_id: user.id };
  // 꺼져 있던 기기를 켠 것인지 저장하면서 확인
  let on = (await db(`devices?id=eq.${q(device)}&or=(push.is.null,user_id.is.null,user_id.neq.${q(user.id)})`, { method: 'PATCH', prefer: 'return=representation', body: row })).length > 0;
  if (!on) on = (await db('devices?on_conflict=id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation', body: { id: device, ...row } })).length > 0;
  if (!on) await db(`devices?id=eq.${q(device)}`, { method: 'PATCH', body: row });
  else await logEvent(user.id, 'push_on', { os: String(os || '').slice(0, 10), app: app === true, ...(auto === true ? { auto: true } : {}) }, { device });
  res.json({ ok: true });
});

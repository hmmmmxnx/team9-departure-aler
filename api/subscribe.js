// 알림 구독 저장: POST { device, sub }  (로그인 필요)
import { handle, db, fail, isDevice, requireUser } from './_lib.js';

export default handle(async (req, res) => {
  if (req.method !== 'POST') throw fail(405, 'POST만 가능해요');
  const user = await requireUser(req);
  const { device, sub } = req.body || {};
  if (!isDevice(device) || !sub || !sub.endpoint) throw fail(400, '구독 정보가 올바르지 않아요');
  await db('devices?on_conflict=id', { method: 'POST', body: { id: device, push: sub, user_id: user.id }, prefer: 'resolution=merge-duplicates' });
  res.json({ ok: true });
});

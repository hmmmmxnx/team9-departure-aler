// 테스트 알림: POST { device }
import { handle, db, push, fail, isDevice } from './_lib.js';

export default handle(async (req, res) => {
  const { device } = req.body || {};
  if (!isDevice(device)) throw fail(400, '기기 정보가 없어요');
  const [d] = await db(`devices?id=eq.${device}&select=push`);
  if (!d || !d.push) throw fail(404, '알림 구독이 없어요. 알림 켜기를 먼저 눌러 주세요');
  const r = await push(d.push, { title: '출발 알림 테스트', body: '알림이 잘 도착했어요. 경로가 막히면 이렇게 알려 드릴게요.', url: '/#routine' });
  if (r === 'gone') { await db(`devices?id=eq.${device}`, { method: 'PATCH', body: { push: null } }); throw fail(410, '구독이 만료됐어요. 알림 켜기를 다시 눌러 주세요'); }
  res.json({ ok: true });
});

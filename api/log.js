// 이용 기록과 설문
// POST { device, type, data }              화면에서 남기는 이용 기록. 약속 등록·수정, 알림 켜기·끄기, 알림 발송은 서버가 직접 남김(_lib.js의 logEvent)
// POST { device, type:'map_open', sw:true, data }  알림의 '카카오맵에서 경로 보기' 버튼(sw.js). 로그인 정보가 없어서 알림을 받은 기기로 사용자를 찾음
// GET  /api/log?survey=1&want=main|route|both   지금 보여 줄 설문(없으면 null). 로그인 필요
// POST { survey, act, round, answers, want }  설문을 띄움·건너뜀·응답함(_survey.js). 이어서 보여 줄 설문이 있으면 { next }. 로그인 필요
// POST { feedback: { kind, text } }        불편한 점 보내기. 로그인 필요
import { handle, db, isDevice, optionalUser, requireUser, logEvent, q } from './_lib.js';
import { dueSurvey, actSurvey, addFeedback } from './_survey.js';

const TYPES = ['signup', 'login', 'app_open', 'check', 'send', 'open_from_alert', 'map_open', 'form_leave', 'push_fail', 'search_none', 'feature', 'cascade', 'calendar', 'buffer_set', 'threshold_set', 'place_save'];

export default handle(async (req, res) => {
  if (req.method === 'GET') return res.json({ survey: await dueSurvey((await requireUser(req)).id, req.query.want) });
  const b = req.body || {};
  if (b.survey) return res.json({ ok: true, next: (await actSurvey((await requireUser(req)).id, b)) || null });
  if (b.feedback) { await addFeedback((await requireUser(req)).id, b.feedback); return res.json({ ok: true }); }

  const { device, type, data } = b;
  if (!isDevice(device) || !TYPES.includes(type)) return res.json({ ok: false });
  let uid = null;
  if (b.sw === true) {
    const [d] = type === 'map_open' ? await db(`devices?id=eq.${q(device)}&push=not.is.null&select=user_id`) : [];
    if (!d) return res.json({ ok: false });
    uid = d.user_id;
  } else { const user = await optionalUser(req); uid = user ? user.id : null; }
  const { dur, baseline, delay, ...rest } = data && typeof data === 'object' ? data : {}; // 길찾기로 계산한 소요시간은 기록에 남기지 않음
  if (typeof rest.late === 'number') delete rest.late; // 몇 분 늦는지도 소요시간으로 계산한 값
  if (JSON.stringify(rest).length > 500) return res.json({ ok: false });
  await logEvent(uid, type, rest, { device });
  res.json({ ok: true });
});

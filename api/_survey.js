// 설문: 언제 보여 주고 언제 알림으로 요청할지, 무엇을 물을지 정함(기준 문서: Cycle3 운영 계획)
// 설문 1: 쓰는 탭과 상관없이 모두 같은 질문. 아래 두 기간에, 그때까지 받은 출발·지연 알림이 기준 횟수 이상이면 앱을 열 때마다 띄우고 저녁 8시에 하루 한 번 알림으로 요청
//         기간마다 한 번만 응답함. 1차에 응답한 사람에게도 2차를 물음
// 설문 2: 설정의 '불편한 점 보내기'(addFeedback). 언제든 쓸 수 있음
// 답변은 events 표(survey_answer)에, 몇 차까지 응답했는지는 surveys 표에 저장
import { db, fail, q, kstDate, kstParts, push, logEvent, dropDevice } from './_lib.js';

const KIND = 'main';
// 한국 시간. alerts: 필요한 누적 알림 횟수
const ROUNDS = [
  { from: '2027-01-01T18:00:00+09:00', to: '2027-01-03T22:00:00+09:00', alerts: 3 },
  { from: '2027-01-05T18:00:00+09:00', to: '2027-01-07T22:00:00+09:00', alerts: 5 }
];
const LATE_OK = 3600e3;        // 끝나기 직전에 연 설문은 끝난 뒤 1시간까지 답변을 받음
const ASK_HOUR = 20;           // 설문 요청 알림을 보내는 시각(한국 시간 저녁 8시)
const TEXT_MAX = 1000;

// 화면은 이 질문을 그대로 받아서 그림. free: 자유롭게 적기(선택), multi: 여러 개 고르기, write: 이 답을 고르면 직접 적는 칸이 나옴(선택), when: 앞 질문에 이렇게 답했을 때만 물음
const ETC = '기타(직접 작성)';
export const SURVEY = {
  title: '출발 알림을 써 보니 어떠셨나요?',
  questions: [
    { key: 'tab', text: '가장 마음에 드시거나 자주 이용하시는 탭은 무엇인가요?', options: ['지금 약속', '일정', '자주 가는 길'] },
    { key: 'alert', text: '출발 알림을 받아보시니 어떤가요?', options: ['도움이 됐어요', '보통이에요', '도움이 안 됐어요'] },
    { key: 'alert_why', text: '어떤 부분이 아쉬웠나요?', multi: true, write: ETC, options: ['알려 준 이동 시간이 실제와 달라요', '추천한 출발 시각이 너무 일러요', '추천한 출발 시각이 너무 늦어요', '알림이 굳이 필요 없어요', ETC], when: { key: 'alert', in: ['보통이에요', '도움이 안 됐어요'] } },
    { key: 'timing', text: '알림 시기는 어땠나요?', options: ['적절해요', '알림이 너무 일찍 와요', '너무 늦게 와요'] },
    { key: 'count', text: '알림 횟수는 어땠나요?', options: ['적절해요', '알림이 너무 자주 와요', '알림이 더 자주 있으면 좋겠어요', '알림이 안 와요'] },
    { key: 'before', text: '이 앱을 쓰기 전에는 출발 전 교통 상황을 주로 어떻게 확인했나요(언제 출발할지를 어떻게 정하셨나요)?', options: ['지도 앱에서 검색', '경험이나 감으로', '확인 안 함', '기타'] },
    { key: 'compare', text: '그 방법과 비교하면 이 앱으로 출발 전 교통 상황을 확인하는(언제 출발할지를 정하는) 게 어떤가요?', options: ['훨씬 번거로워요', '조금 번거로워요', '비슷해요', '조금 편해요', '훨씬 편해요'] },
    { key: 'good', text: '무엇이 편했나요?', multi: true, write: ETC, options: ['여러 번 검색하지 않아도 돼요', '앱이 알아서 언제 출발할지 알려줘요', '늦을 때 메시지 보내거나 일정 미루기까지 할 수 있어요', ETC], when: { key: 'compare', in: ['조금 편해요', '훨씬 편해요'] } },
    { key: 'bad', text: '무엇이 번거로웠나요?', multi: true, write: ETC, options: ['일정이나 경로를 입력하는 게 번거로워요', '화면이나 사용법이 복잡해요', '결국 지도 앱을 따로 확인해야 해요', ETC], when: { key: 'compare', in: ['훨씬 번거로워요', '조금 번거로워요'] } },
    { key: 'next', text: '다음 약속 때는 출발 시각을 무엇으로 정할 것 같나요?', options: ['이 앱', '지도 앱', '기타'] },
    { key: 'opinion', text: '불편했거나 바뀌었으면 하는 점을 자유롭게 적어주세요.', free: true },
    { key: 'recommend', text: '주변 사람에게 이 앱 사용을 추천하실 의향이 있나요?', options: ['있어요', '없어요'] }
  ]
};
export const FEEDBACK_KINDS = ['알림', '화면·사용법', '기타'];
const tidy = v => String(v || '').normalize('NFC').trim().slice(0, TEXT_MAX);

// 지금 몇 차 설문 기간인지(1·2), 아니면 0
const roundAt = (now, grace = 0) => ROUNDS.findIndex(r => now >= Date.parse(r.from) && now < Date.parse(r.to) + grace) + 1;
async function due(uid, round) {
  if (!round) return false;
  const [[s], [stat]] = await Promise.all([db(`surveys?user_id=eq.${q(uid)}&kind=eq.${KIND}`), db(`survey_stats?user_id=eq.${q(uid)}`)]);
  return ((s && s.answered) || 0) < round && ((stat && stat.alerts) || 0) >= ROUNDS[round - 1].alerts;
}
const save = (uid, body) => db('surveys?on_conflict=user_id,kind', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: uid, kind: KIND, ...body } });

export async function dueSurvey(uid) {
  const round = roundAt(Date.now());
  return await due(uid, round) ? { kind: KIND, round, ...SURVEY } : null;
}
// 여러 개 고르는 답은 배열로, 직접 적은 글은 '<질문>_etc'로 저장
function checkAnswers(a) {
  if (!a || typeof a !== 'object') throw fail(400, '답변을 다시 확인해 주세요');
  const out = {};
  for (const x of SURVEY.questions) {
    if (x.when && !x.when.in.includes(out[x.when.key])) continue;
    if (x.free) { const t = tidy(a[x.key]); if (t) out[x.key] = t; continue; }
    const got = x.multi ? x.options.filter(o => Array.isArray(a[x.key]) && a[x.key].includes(o)) : x.options.filter(o => o === a[x.key]);
    if (!got.length) throw fail(400, `답하지 않은 질문이 있어요: ${x.text}`);
    out[x.key] = x.multi ? got : got[0];
    if (x.write && got.includes(x.write)) { const t = tidy(a[x.key + '_etc']); if (t) out[x.key + '_etc'] = t; }
  }
  return out;
}
// act: show(화면에 띄움) · open(요청 알림을 누름) · skip(건너뜀) · answer(응답)
export async function actSurvey(uid, { survey: kind, act, round, answers }) {
  if (kind !== KIND || !['show', 'open', 'skip', 'answer'].includes(act)) throw fail(400, '잘못된 요청이에요');
  if (act === 'open') return logEvent(uid, 'survey_open', { survey: KIND });
  const now = roundAt(Date.now(), LATE_OK);
  if (!now || now !== round || !(await due(uid, now))) { // 다른 기기에서 이미 응답했거나 기간이 끝남
    if (act === 'answer') throw fail(409, '이미 답해 주셨거나 설문 기간이 끝났어요. 고마워요');
    return;
  }
  if (act !== 'answer') return logEvent(uid, act === 'show' ? 'survey_show' : 'survey_skip', { survey: KIND, round });
  const clean = checkAnswers(answers);
  // 답변을 먼저 저장. 실패하면 화면에 알려서 다시 보내게 함
  await logEvent(uid, 'survey_answer', { survey: KIND, round, answers: clean }, { must: true });
  await save(uid, { answered: round });
}
export async function addFeedback(uid, { kind, text }) {
  const t = tidy(text);
  if (!FEEDBACK_KINDS.includes(kind)) throw fail(400, '종류를 골라 주세요');
  if (!t) throw fail(400, '내용을 적어 주세요');
  await logEvent(uid, 'feedback', { kind, text: t }, { must: true });
}

// cron이 1분마다 부름. 설문 기간의 저녁 8시대에, 아직 응답하지 않은 사람에게 하루에 한 번만 요청
export async function askSurveys(now, devs) {
  const round = roundAt(now);
  if (!round || kstParts(now).h !== ASK_HOUR) return null;
  const today = kstDate(now), all = await db(`surveys?kind=eq.${KIND}`);
  let sent = 0;
  for (const { user_id: uid } of await db(`survey_stats?alerts=gte.${ROUNDS[round - 1].alerts}`)) {
    const mine = devs.filter(d => d.user_id === uid), s = all.find(x => x.user_id === uid);
    if (!mine.length || (s && (s.answered >= round || s.asked_on === today))) continue;
    try {
      // 실행이 겹쳐도 한 번만 보내도록 먼저 표시
      await db('surveys?on_conflict=user_id,kind', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { user_id: uid, kind: KIND } });
      const mark = await db(`surveys?user_id=eq.${q(uid)}&kind=eq.${KIND}&or=(asked_on.is.null,asked_on.lt.${today})`, { method: 'PATCH', prefer: 'return=representation', body: { asked_on: today } });
      if (!mark.length) continue;
      const msg = { title: '잠깐 의견을 들려주세요', body: '출발 알림이 도움이 됐는지 알려 주세요. 2분이면 끝나요.', url: `/?survey=${KIND}#plan`, tag: 'survey' };
      let ok = false;
      for (const d of mine) {
        try { if (await push(d.push, msg, 2 * 3600) === 'gone') await dropDevice(d, today); else ok = true; }
        catch (e) { console.error('survey push', d.id, e); }
      }
      if (ok) { sent++; await logEvent(uid, 'survey_ask', { survey: KIND, round }); }
    } catch (e) { console.error('survey', uid, e); }
  }
  return sent;
}

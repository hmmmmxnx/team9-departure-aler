// 설문: 언제 보여 주고 언제 알림으로 요청할지 계정마다 정함
// ① main: 출발 알림을 받은 약속이 2개가 되면. 응답하고 4일이 지나고 모두 5개가 되면 한 번 더
// ② route: 자주 가는 길의 교통을 3일 이상 확인하면. 응답하고 4일이 지나면 한 번 더
// 둘 다 해당하면 요청 알림은 하나만 보내고, ①에 응답하면 바로 이어서 ②를 보여 줌. ①을 건너뛰면 ②도 건너뛴 것으로 셈
// 둘 다 두 번 응답하면 끝. 연달아 3번 건너뛰거나 요청 알림을 3번 무시하면, 마지막으로 그런 날부터 3일 동안 쉼
// 답변은 events 표(survey_answer)에, 진행 상태는 surveys 표에 저장. 날짜는 모두 한국 날짜
import { db, fail, q, kstDate, kstParts, push, logEvent, dropDevice } from './_lib.js';

const ROUNDS = 2, REST_DAYS = 4, MAX_MISS = 3, PAUSE_DAYS = 3;
const ASK_HOUR = 20;           // 설문 요청 알림을 보내는 시각(한국 시간 저녁 8시)
const MAIN_ALERTS = [2, 5];    // ①의 첫 번째·두 번째 설문에 필요한 누적 출발 알림(약속 하나에 1번)
const ROUTE_DAYS = 3;          // ②에 필요한 확인한 날 수
const TEXT_MAX = 1000;
const KINDS = ['main', 'route']; // 둘 다 보여 줄 때가 됐으면 앞의 것부터

// 화면은 이 질문을 그대로 받아서 그림. free: 자유롭게 적기(선택), when: 앞 질문에 이렇게 답했을 때만 물음
export const SURVEYS = {
  main: {
    title: '출발 알림을 써 보니 어떠셨나요?',
    questions: [
      { key: 'alert', text: '이번 출발 알림은 어땠나요?', options: ['도움이 됐어요', '보통이에요', '도움이 안 됐어요'] },
      { key: 'alert_why', text: '어떤 점이 아쉬웠나요?', options: ['알림이 안 왔어요', '너무 일찍 왔어요', '너무 늦게 왔어요', '알림이 필요 없어요', '기타'], when: { key: 'alert', is: '도움이 안 됐어요' } },
      { key: 'before', text: '이 앱을 쓰기 전에는 출발 시각을 주로 어떻게 정했나요?', options: ['지도 앱에서 검색', '경험이나 감으로', '기타'] },
      { key: 'compare', text: '그 방법과 비교하면 이 앱으로 출발 시각을 정하는 것이 어땠나요?', options: ['훨씬 번거로웠어요', '조금 번거로웠어요', '비슷했어요', '조금 편했어요', '훨씬 편했어요'] },
      { key: 'next', text: '다음 약속 때는 출발 시각을 무엇으로 정할 것 같나요?', options: ['이 앱', '지도 앱', '기타'] },
      { key: 'opinion', text: '불편했거나 바뀌었으면 하는 점이 있나요?', free: true },
      { key: 'recommend', text: '주변 사람에게 이 앱 사용을 추천하실 의향이 있으신가요?', options: ['있어요', '없어요'] }
    ]
  },
  route: {
    title: '자주 가는 길을 써 보니 어떠셨나요?',
    questions: [
      { key: 'check', text: '출발 전에 교통 상황을 직접 확인하는 일이 어떻게 달라졌나요?', options: ['불편해졌어요', '비슷해요', '편해졌어요'] },
      { key: 'opinion', text: '불편했거나 바뀌었으면 하는 점이 있나요?', free: true }
    ]
  }
};
export const FEEDBACK_KINDS = ['알림', '화면·사용법', '기타'];
const tidy = v => String(v || '').normalize('NFC').trim().slice(0, TEXT_MAX);

const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const EMPTY = { answered: 0, answered_on: null, skips: 0, ignores: 0, missed_on: null, asked_on: null, ask_done: true };
const missed = s => s.skips >= MAX_MISS || s.ignores >= MAX_MISS;
const paused = (s, today) => missed(s) && today < addDays(s.missed_on, PAUSE_DAYS);
// 쉬는 기간이 끝났으면 횟수를 0부터 다시 셈
const counts = (s, today) => (missed(s) && !paused(s, today) ? { skips: 0, ignores: 0 } : { skips: s.skips, ignores: s.ignores });
// 물어볼 차례면 몇 번째 설문인지(1·2), 아니면 0. 쉬는 중인지는 따로 봄
function roundOf(kind, s, stat, today) {
  if (s.answered >= ROUNDS || (s.answered && today < addDays(s.answered_on, REST_DAYS))) return 0;
  const enough = kind === 'main' ? (stat.departs || 0) >= MAIN_ALERTS[s.answered] : (stat.watch_days || 0) >= ROUTE_DAYS;
  return enough ? s.answered + 1 : 0;
}
async function load(uid) {
  const [rows, [stat]] = await Promise.all([db(`surveys?user_id=eq.${q(uid)}`), db(`survey_stats?user_id=eq.${q(uid)}`)]);
  return { stat: stat || {}, of: kind => rows.find(r => r.kind === kind) || { ...EMPTY, kind } };
}
const save = (uid, kind, body) => db('surveys?on_conflict=user_id,kind', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: uid, kind, ...body } });

// 요청 알림에 담긴 설문. both: 둘 다
const wanted = want => (want === 'both' ? KINDS : KINDS.filter(k => k === want));
// 지금 보여 줄 설문. want: 요청 알림을 눌러 연 설문(main·route·both. 쉬는 중이어도 보여 줌)
export async function dueSurvey(uid, want) {
  const today = kstDate(), { stat, of } = await load(uid);
  const asked = wanted(want), list = [...asked, ...KINDS.filter(k => !asked.includes(k))];
  for (const kind of list) {
    const s = of(kind), round = roundOf(kind, s, stat, today);
    if (round && (asked.includes(kind) || !paused(s, today))) return { kind, round, ...SURVEYS[kind] };
  }
  return null;
}
function checkAnswers(kind, a) {
  if (!a || typeof a !== 'object') throw fail(400, '답변을 다시 확인해 주세요');
  const out = {};
  for (const x of SURVEYS[kind].questions) {
    if (x.when && out[x.when.key] !== x.when.is) continue;
    if (x.free) { const t = tidy(a[x.key]); if (t) out[x.key] = t; continue; }
    if (!x.options.includes(a[x.key])) throw fail(400, `답하지 않은 질문이 있어요: ${x.text}`);
    out[x.key] = a[x.key];
  }
  return out;
}
// act: show(화면에 띄움) · open(요청 알림을 누름) · skip(건너뜀) · answer(응답)
// ①에 응답했고 ②도 물어볼 차례면 바로 이어서 보여 줄 ②를 돌려줌. want: 누른 요청 알림에 담긴 설문
export async function actSurvey(uid, { survey: kind, act, round: seen, answers, want }) {
  if (act === 'open') {
    const today = kstDate(), { of } = await load(uid), list = wanted(kind);
    if (!list.length) throw fail(400, '잘못된 요청이에요');
    for (const k of list) if (of(k).asked_on) await save(uid, k, { ask_done: true, ...counts(of(k), today), ignores: 0 });
    return logEvent(uid, 'survey_open', { survey: kind });
  }
  if (!KINDS.includes(kind)) throw fail(400, '잘못된 요청이에요');
  const today = kstDate(), { stat, of } = await load(uid), s = of(kind), round = roundOf(kind, s, stat, today);
  if (!round || round !== seen) { // 다른 기기에서 이미 응답함
    if (act === 'answer') throw fail(409, '이미 답해 주신 설문이에요. 고마워요');
    return;
  }
  if (act === 'show') return logEvent(uid, 'survey_show', { survey: kind, round });
  if (act === 'skip') {
    const skip = async (k, n, more) => {
      const c = counts(of(k), today);
      await save(uid, k, { skips: c.skips + 1, ignores: c.ignores, missed_on: today });
      await logEvent(uid, 'survey_skip', { survey: k, round: n, ...more });
    };
    await skip(kind, round);
    const next = kind === 'main' ? roundOf('route', of('route'), stat, today) : 0;
    if (next && (want === 'both' || !paused(of('route'), today))) await skip('route', next, { unseen: true }); // unseen: ②는 화면에 나오지 않았음
    return;
  }
  if (act !== 'answer') throw fail(400, '잘못된 요청이에요');
  const clean = checkAnswers(kind, answers);
  // 답변을 먼저 저장. 실패하면 화면에 알려서 다시 보내게 함
  await logEvent(uid, 'survey_answer', { survey: kind, round, answers: clean }, { must: true });
  await save(uid, kind, { answered: round, answered_on: today, skips: 0, ignores: 0, missed_on: null, ask_done: true });
  if (kind !== 'main') return;
  const next = await dueSurvey(uid, want === 'both' ? 'route' : null);
  return next && next.kind === 'route' ? next : null;
}
export async function addFeedback(uid, { kind, text }) {
  const t = tidy(text);
  if (!FEEDBACK_KINDS.includes(kind)) throw fail(400, '종류를 골라 주세요');
  if (!t) throw fail(400, '내용을 적어 주세요');
  await logEvent(uid, 'feedback', { kind, text: t }, { must: true });
}

const ASK_TEXT = {
  main: '출발 알림이 도움이 됐는지 알려 주세요. 1분이면 끝나요.',
  route: "'자주 가는 길'이 도움이 됐는지 알려 주세요. 1분이면 끝나요.",
  both: "출발 알림과 '자주 가는 길'이 도움이 됐는지 알려 주세요. 2분이면 끝나요."
};
// cron이 1분마다 부름. 저녁 8시대에만 일하고, 한 사람에게 하루에 한 번만 요청. 둘 다 해당하면 알림 하나에 담음
export async function askSurveys(now, devs) {
  if (kstParts(now).h !== ASK_HOUR) return null;
  const today = kstDate(now), all = await db('surveys');
  // 어제까지 보낸 요청을 누르지 않았으면 무시한 것으로 셈
  for (const s of all.filter(x => !x.ask_done && x.asked_on && x.asked_on < today)) {
    const c = counts(s, today), body = { skips: c.skips, ignores: c.ignores + 1, missed_on: today, ask_done: true };
    const got = await db(`surveys?user_id=eq.${q(s.user_id)}&kind=eq.${s.kind}&ask_done=eq.false&asked_on=eq.${s.asked_on}`, { method: 'PATCH', prefer: 'return=representation', body });
    if (got.length) Object.assign(s, body);
  }
  let sent = 0;
  for (const stat of await db('survey_stats')) {
    const uid = stat.user_id, mine = devs.filter(d => d.user_id === uid), rows = all.filter(s => s.user_id === uid);
    if (!mine.length || rows.some(s => s.asked_on === today)) continue;
    const of = k => rows.find(s => s.kind === k) || EMPTY;
    const kinds = KINDS.filter(k => roundOf(k, of(k), stat, today) && !paused(of(k), today));
    if (!kinds.length) continue;
    try {
      // 실행이 겹쳐도 한 번만 보내도록 첫 번째 설문에 먼저 표시
      await db('surveys?on_conflict=user_id,kind', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { user_id: uid, kind: kinds[0] } });
      const mark = await db(`surveys?user_id=eq.${q(uid)}&kind=eq.${kinds[0]}&or=(asked_on.is.null,asked_on.lt.${today})`, { method: 'PATCH', prefer: 'return=representation', body: { asked_on: today, ask_done: false } });
      if (!mark.length) continue;
      if (kinds[1]) await save(uid, kinds[1], { asked_on: today, ask_done: false });
      const kind = kinds[1] ? 'both' : kinds[0];
      const msg = { title: '잠깐 의견을 들려주세요', body: ASK_TEXT[kind], url: `/?survey=${kind}#${kind === 'route' ? 'routine' : 'plan'}`, tag: 'survey' };
      let ok = false;
      for (const d of mine) {
        try { if (await push(d.push, msg, 4 * 3600) === 'gone') await dropDevice(d, today); else ok = true; }
        catch (e) { console.error('survey push', d.id, e); }
      }
      if (!ok) for (const k of kinds) await save(uid, k, { ask_done: true }); // 받지 못한 요청은 무시로 세지 않음
      else { sent++; await logEvent(uid, 'survey_ask', { survey: kind }); }
    } catch (e) { console.error('survey', uid, e); }
  }
  return sent;
}

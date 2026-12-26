// '자주 가는 길'의 알림 규칙과 문구. 조회와 저장은 cron.js, 출발 시각 앞당기기는 routes.js가 함
// - 지연 알림: 평소(앞당겼으면 앞당긴 시각 기준)보다 '지연 알림 기준' 이상 더 걸리면, 나가야 할 시각까지 25분 이내가 됐을 때
//   나가야 할 시각 = 평소 출발 시각 - 더 걸리는 시간. '일정'과 달리 여유 시간은 붙이지 않음
// - 출발 알림: 기준보다 적게 늘었거나 평소와 같으면, 나가야 할 시각 15분 전쯤(확인이 10분 간격이라 10~20분 전)
// - 하루에 둘 중 하나를 보냄. 그 뒤, 알려 준 시각이 되기 전에 10분 이상 더 일찍 나가야 할 만큼 막히면 지연 알림을 한 번만 더 보냄(하루 최대 2개)
// - 길이 풀려도 알리지 않음. 일찍 나오라고 했다가 늦게 나오라고 하면 헷갈리기 때문
// - 알림을 보낸 날마다 한 글자를 recent에, 평소보다 몇 분 더 걸렸는지를 delays에 남김. delays는 최근 3일(알림을 보낸 날)만 두고 그 전 것은 지움
//   앞당긴 시각(평소 출발 시각 - shift_min)을 새 평소 출발 시각으로 보고, 더 걸리는지도 이 시각에 맞춰 비교함
//   O: 기준 이상 더 걸림, M: 새 평소 출발 시각과 맞음, N: 기준 이상 덜 걸리거나 처음 등록한 평소 수준
//   O가 3일 이어지면 출발 시각을 (더) 앞당기라고 권하고(지난 3일 평균만큼 추천하고 사용자가 골라야 바뀜), 앞당긴 뒤 N이 2일 이어지면 실제 걸린 만큼 저절로 다시 늦춤(처음 등록한 시각까지만)
// - 어떤 경우에도 (새) 평소 출발 시각보다 늦게 나가라고 하지 않음
import { kstHM, kstParts } from './_lib.js';

const MIN = 60e3;
export const WATCH = 65 * MIN;       // 출발(앞당겼으면 앞당긴 시각) 1시간 5분 전부터 10분마다 확인(너무 일찍 보면 나중에 풀릴 정체로 일찍 나가게 할 수 있음). 65·55·…·25·15·5분 전이 되도록 맞춤
export const LAST_LOOK = 15 * MIN;   // 이때는 10분 간격을 기다리지 않고 한 번 더 확인
const DELAY_SOON = 25 * MIN;
const DEPART_SOON = 20 * MIN;
const SAME = 3;                      // 이보다 적게(분) 늘어나면 '평소만큼'으로 봄
export const OVER_DAYS = 3, CALM_DAYS = 2, MAX_SHIFT = 120, SHIFT_STEP = 5;
const KEEP = 7;                      // recent에 남기는 날 수

const tail = (s, c) => { let n = 0; while (n < s.length && s[s.length - 1 - n] === c) n++; return n; };
export const overDays = recent => tail(recent || '', 'O');
export const canShift = r => overDays(r.recent) >= OVER_DAYS && (r.shift_min || 0) < MAX_SHIFT;
// 몇 분 앞당기면 좋을지: 최근 3일 평균을 5분 단위로 올림(화면 app.js의 adviceOf와 같은 규칙)
export function shiftAdvice(delays) {
  const avg = Math.round(delays.reduce((a, x) => a + x.m, 0) / delays.length);
  return { avg, best: Math.min(MAX_SHIFT, Math.ceil(avg / SHIFT_STEP) * SHIFT_STEP) };
}
// 오늘 글자가 이미 있으면(출발 알림 뒤 지연 알림) 바꾸고, 없으면 붙임
export const addMark = (r, today, m) => ((r.recent_on === today ? (r.recent || '').slice(0, -1) : r.recent || '') + m).slice(-KEEP);

// 오늘 더 걸린 시간을 남기고 최근 3일만 둠. [{ d: 날짜, m: 분 }]
export const addDelay = (r, today, m) => [...(r.delays || []).filter(x => x.d !== today), { d: today, m }].slice(-OVER_DAYS);
// pred: 지금 확인한 소요시간(분), told: 오늘 출발 알림을 이미 보냈는지
export function decide(r, { now, dep, pred, threshold, told }) {
  const shift = r.shift_min || 0, delta = pred - r.baseline_min, extra = delta - shift; // extra: 새 평소 출발 시각에 나갈 때 더 걸리는 시간
  if (extra >= threshold) {
    const rec = dep - delta * MIN;
    return { mark: 'O', delta, rec, kind: rec - now <= DELAY_SOON ? 'delay' : null };
  }
  const more = extra >= SAME ? extra : 0, rec = dep - (shift + more) * MIN;
  return { mark: delta < threshold || -extra >= threshold ? 'N' : 'M', delta, more, rec, kind: !told && rec - now <= DEPART_SOON ? 'depart' : null };
}
// 덜 막히는 날이 이어질 때 새로 정할 앞당길 시간(분). 최근 이틀 중 더 걸린 날에 맞춤. 처음 등록한 평소 수준이면 0
export function easedShift(delays, threshold) {
  const m = Math.max(...delays.slice(-CALM_DAYS).map(x => x.m));
  return m < threshold ? 0 : Math.ceil(m / SHIFT_STEP) * SHIFT_STEP;
}

// 오늘 이미 알려 준 출발 시각(알린 적이 없으면 null)
export const WORSE = 10 * MIN; // 알려 준 시각보다 이만큼 이상 일찍 나가야 할 때만 지연 알림을 한 번 더
export function toldRec(r, today, dep) {
  const x = (r.delays || []).find(v => v.d === today);
  const shift = r.shift_min || 0;
  return x ? dep - (x.m - shift >= SAME ? x.m : shift) * MIN : null;
}

// 날마다 조금씩 다른 응원. 저녁에 출발하는 길(퇴근길 등)에는 하루를 마무리하는 말을 씀
const CHEER = {
  day: ['오늘 하루도 힘내세요. 응원할게요!', '오늘도 좋은 일이 가득하길 바라요. 힘내세요!', '오늘도 잘 해내실 거예요. 조심히 다녀오세요!'],
  evening: ['오늘 하루도 정말 수고 많으셨어요. 조심히 가세요!', '오늘도 고생 많으셨어요. 남은 하루는 편안하길 바라요!', '오늘도 애쓰셨어요. 천천히, 안전하게 가세요!']
};
export function cheer(dep) {
  const p = kstParts(dep), list = p.h >= 17 || p.h < 4 ? CHEER.evening : CHEER.day;
  return list[Math.floor((dep + 9 * 3600e3) / 864e5) % list.length];
}

// 알려 준 시각에 나가면 몇 시쯤 도착하는지. 앞당긴 사용자는 덜 막히는 날 평소보다 일찍 도착함
function arriveText(r, dep, rec, delta) {
  const usual = dep + r.baseline_min * MIN, early = Math.round((usual - rec) / MIN) - r.baseline_min - delta;
  return r.shift_min && early >= SAME ? `평소보다 ${early}분 이른 ${kstHM(usual - early * MIN)}쯤` : `평소처럼 ${kstHM(usual)}쯤`;
}
// 앞당긴 사용자에게는 '평소' 대신 쓰는 말
const USUAL = r => (r.shift_min ? '요즘 걸리던 시간' : '평소');

// name: 알림에 쓸 경로 이름
// was: 앞서 알려 준 출발 시각(오늘 두 번째 알림일 때만)
export function delayMessage(r, { now, dep, delta, rec, recent, delays, was }) {
  const shift = r.shift_min || 0, arrive = kstHM(dep + r.baseline_min * MIN), late = Math.round((now - rec) / MIN);
  const info = `${r.name} · 도로가 막혀서 ${USUAL(r)}보다 ${delta - shift}분 더 걸려요.`;
  const n = overDays(recent);
  const tip = shiftAdvice(delays);
  const offer = !(was && r.last_alert_date === r.recent_on) && (n === OVER_DAYS || n === OVER_DAYS * 2) && canShift({ ...r, recent })
    ? `\n요즘 ${n}일 연속으로 막혔어요. 지난 ${delays.length}일 평균 ${tip.avg - shift}분 더 걸렸으니, 앞으로는 ${tip.best - shift}분 ${shift ? '더 ' : ''}일찍 ${kstHM(dep - tip.best * MIN)}에 출발하도록 바꿔 둘까요? 이 알림을 누르면 바꿀 수 있어요.` : '';
  if (was && late <= 0) return { title: `지연 알림 · 길이 더 막혀요. ${now >= rec ? '지금 바로' : `${kstHM(rec)}에`} 출발하세요`, body: `${info} 앞서 알려 드린 ${kstHM(was)} 말고 ${now >= rec ? '지금 바로' : `${kstHM(rec)}에`} 나가시면 평소처럼 ${arrive}쯤 도착할 수 있어요. 조심히 다녀오세요!${offer}` };
  return late > 0
    ? { title: `지연 알림 · ${late}분쯤 늦을 것 같아요. 지금 바로 출발하세요`, body: `${r.name} · 도로가 많이 막혀서 평소보다 ${late}분쯤 늦을 것 같아요. 지금 바로 출발하세요! 마음이 급하셔도 안전하게 가세요.${offer}` }
    : { title: `지연 알림 · 도로가 막히니까 조금 더 일찍 ${kstHM(rec)}에 출발하세요`, body: `${info} ${kstHM(rec)}에 나가시면 평소처럼 ${arrive}쯤 도착할 수 있어요. 조심히 다녀오세요!${offer}` };
}
// back: 길이 덜 막혀서 오늘부터 평소 출발 시각을 다시 늦춤(r은 이미 바꾼 뒤의 경로)
export function departMessage(r, { now, dep, delta, more, rec, back }) {
  const go = now >= rec ? '지금 바로 출발하세요.' : `${kstHM(rec)}에 출발하시면 ${arriveText(r, dep, rec, delta)} 도착해요.`;
  const text = back ? `길이 전보다 덜 막혀서 평소 출발 시각을 다시 늦췄어요(${kstHM(dep - (r.shift_min || 0) * MIN)}). ${more ? `오늘은 ${more}분 더 걸려서 ` : ''}${go}`
    : more ? `큰 차이는 아니지만 ${USUAL(r)}보다 ${more}분 더 걸려요. ${go}`
    : r.shift_min && r.shift_min - delta >= SAME ? `오늘은 길이 덜 막혀요. ${go}` : `오늘은 길이 평소와 비슷해요. ${go}`;
  return { title: `출발 알림 · ${r.name}, 곧 나갈 시간이에요`, body: `${text}\n${cheer(dep)}` };
}
// 카카오 조회에 계속 실패했을 때
export const blindMessage = (r, dep) => ({
  title: `출발 알림 · ${r.name}, 곧 나갈 시간이에요`,
  body: `지금은 교통 상황을 확인하지 못했어요. 평소처럼 ${kstHM(dep - (r.shift_min || 0) * MIN)}에 출발하시되, 나가기 전에 지도 앱을 한 번 확인해 주세요.\n${cheer(dep)}`
});

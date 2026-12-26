// 1분마다 외부에서 호출
// '지금 약속'에서 예약한 출발 알림(reminders)도 이동 방식마다 '일정'과 똑같은 규칙으로 확인하고 알림. 아래의 '일정'에는 이 예약도 포함됨
// ① 출발 알림: 도보·자전거 일정은 추천 출발 시각 5분 전에 한 번 보냄
// ② 교통 확인(경로마다 10분 간격)
//    - 일정(자동차): 임시 추천 출발 1시간 전(먼 길은 2시간 전)부터 확인하고, 추천 출발까지 15분 이내가 되면 한 번 더 확인해서 출발 알림을 보냄
//      그 뒤 5분 이상 늘면 다시 알림. 추천 시간대가 끝나기 전에 10분 이상 줄면 '길이 풀렸어요'를 한 번 알림(대중교통도 같음). 출발 알림 전에 처음 예상보다 20분 이상 늘면 한 번만 미리 알림. 그 밖의 변화는 화면 숫자만 바뀜
//    - 일정(대중교통): 임시 추천 출발 1시간 전부터 최소 시간 경로를 확인하고, 추천 출발까지 15분 이내가 되면 출발 알림을 보냄. 그 뒤 5분 이상 늘면 다시 알림
//    - 일정(도보·자전거): 소요시간이 변하지 않으므로 확인하지 않고 ①만 보냄
//    - 자주 가는 길: 출발 1시간 전부터 확인. 기준 이상 더 걸리면 지연 알림, 아니면 출발 알림을 하루에 한 번 보냄(규칙과 문구는 _repeat.js)
//      평소 소요시간은 사용자가 적은 출발·도착 시각의 차이. 평소보다 더 걸린 시간은 앞당길 시간을 추천하려고 최근 3일만 저장함
//    - 자동차는 추천 출발(자주 가는 길은 출발) 30분 전부터 '지금 출발하면 걸리는 시간'도 함께 물어 더 긴 쪽을 씀. 갑자기 난 사고를 놓치지 않게(_lib.js의 etaNear)
// ③ 소요시간 지우기: 끝난(또는 삭제한) 일정의 소요시간과 약속 시각이 지난 '지금 약속' 예약을 바로 지움. 교통 확인 기록은 날짜가 바뀌면 모두 지움
// ④ 설문 요청 알림: 설문 기간에 저녁 8시마다 하루 한 번(_survey.js)
// 알림을 보내거나 '자주 가는 길'을 확인하면 이용 기록(alert_sent, route_check)을 날짜만 남김
// 장소의 좌표는 저장하지 않으므로 확인할 때마다 카카오에서 다시 찾아 씀(_lib.js의 finder)
// 호출 예: GET /api/cron  (헤더 Authorization: Bearer <CRON_SECRET>)
import { handle, db, eta, etaNear, etaBy, isFixed, transitBrief, isNight, NIGHT_NOTE, finder, locate, kmapUrl, MODE_BY, push, fail, q, kstParts, kstAt, kstDate, kstHM, cascade, partsOf, departPlan, plannedMin, DEFAULT_BUFFER, DEFAULT_THRESHOLD, logEvent, dropDevice } from './_lib.js';
import { askSurveys } from './_survey.js';
import { WATCH, LAST_LOOK, CALM_DAYS, decide, addMark, addDelay, toldRec, EASE, delayMessage, departMessage, easeMessage, blindMessage } from './_repeat.js';

const CHECK_EVERY = 9.5 * 60e3; // 10분 간격(실행이 몇 초 흔들려도 건너뛰지 않게 조금 짧게)
const TRANSIT_WATCH = 3600e3;   // 대중교통: 임시 추천 출발 시각의 1시간 전부터 확인
const TRANSIT_SOON = 15 * 60e3; // 대중교통: 추천 출발까지 이만큼 남으면 출발 알림
const CAR_SOON = 15 * 60e3;     // 자동차: 추천 출발까지 이만큼 남으면 출발 알림
const LIVE_WITHIN = 30 * 60e3;  // 자동차: 추천 출발(자주 가는 길은 출발)까지 이만큼 남았을 때부터 실시간 소요시간도 함께 확인
const CAR_FAR_MIN = 120;        // 자동차: 처음 예상이 이만큼(분) 이상인 먼 길은 2시간 전부터 확인(보통은 1시간 전)
const EARLY_MIN = 20;           // 자동차: 처음 예상보다 이만큼(분) 이상 늘면 출발 알림 전에 한 번만 미리 알림
const EARLY_GAP = 20 * 60e3;    // 추천 출발까지 이보다 적게 남았으면 곧 출발 알림이 가므로 미리 알리지 않음
const EASE_MIN = 10;            // 일정: 출발 알림 뒤 소요시간이 이만큼 줄면 '길이 풀렸어요'를 한 번 알림
const RENOTIFY_MIN = 5;         // 일정: 출발 알림 뒤 소요시간이 이만큼 더 늘면 다시 알림
// 알림 발송 기록. kind: depart(출발) · delay(지연) · ease·route_ease(길이 풀림) · route_depart·route_delay(자주 가는 길의 출발·지연. 약속만 세는 지표에 섞이지 않게 이름을 나눔), ok: 한 기기에라도 보냈는지
const logAlert = (r, kind, ok, day) => r.user_id && logEvent(r.user_id, 'alert_sent', { id: r.id, kind, ok }, { day });
// '자주 가는 길'을 확인한 날. 알림이 켜져 있을 때만, 경로마다 하루에 한 줄
async function logWatch(r, day) {
  try {
    const had = await db(`events?user_id=eq.${r.user_id}&type=eq.route_check&data->>id=eq.${r.id}&created_at=eq.${encodeURIComponent(day + 'T00:00:00+09:00')}&select=id&limit=1`);
    if (!had.length) await logEvent(r.user_id, 'route_check', { id: r.id }, { day });
  } catch (e) { console.error('logWatch', r.id, e); }
}
const iso = ms => encodeURIComponent(new Date(ms).toISOString());

/* '지금 약속' 예약을 일정과 같은 모양으로 바꿔서 같은 함수로 처리. 마지막으로 확인한 소요시간은 checks 대신 예약의 last_min에 저장 */
const asItem = m => { const appt = Date.parse(m.appt_at); return { ...m, now: true, kind: 'now', name: `${m.dest.name} 약속`, date: kstDate(appt), arrive_time: kstHM(appt) }; };
const rowOf = r => `${r.now ? 'reminders' : 'routes'}?id=eq.${r.id}`;
const linkOf = r => (r.now ? `/?now=${r.id}#late` : `/?route=${r.id}#plan`);
const record = (r, today, min, alerted) => r.now
  ? db(rowOf(r), { method: 'PATCH', body: { last_min: min } })
  : db('checks', { method: 'POST', body: { route_id: r.id, depart_date: today, predicted_min: min, delta_min: min - r.baseline_min, alerted } });
// late분 늦을 때 미뤄야 하는 바로 다음 일정. '지금 약속' 예약은 일정 목록에 없으므로 없음
function nextLate(r, routes, late, lastMin) {
  const day = routes.filter(x => x.kind === 'once' && x.user_id === r.user_id && x.date === r.date).sort((a, b) => a.arrive_time.localeCompare(b.arrive_time));
  const i = day.findIndex(x => x.id === r.id);
  const next = i < 0 ? undefined : cascade(day, i, late, x => plannedMin(x, lastMin.get(x.id)))[0];
  return next && !next.over ? next : undefined;
}

const departKey = r => `${r.date}-${r.arrive_time}`.replace(/\D/g, ''); // 일정 시각을 바꾸면 값이 달라져서 다시 알림

// 알림에 넣을 장소의 정식 이름과 카카오맵 버튼 주소. 장소를 바로 찾지 못해도 알림은 늦지 않게 저장된 이름으로, 버튼 없이 보냄
const spotOf = (r, where) => Promise.race([where(r).catch(() => undefined), new Promise(ok => setTimeout(ok, 3000).unref())]);

// 알림 제목에 쓸 이름. '지금 약속' 예약은 이름이 없어서 장소의 정식 이름을 씀
const titleOf = (r, spot) => r.now ? `${spot.to} 약속` : r.name;

// ① 출발 알림
// 자동차·대중교통은 보통 ②에서 알림. 카카오 조회가 실패해 그때까지 못 보냈을 때만 여기서 마지막으로 확인한 소요시간으로 알림
// list: 일정과 '지금 약속' 예약, lastMin: 자동차·대중교통 일정 id → 오늘 마지막으로 확인한 소요시간
async function departAlerts(now, list, devs, bufferOf, lastMin, where) {
  const hasDevice = uid => devs.some(d => d.user_id === uid);
  const items = [];

  for (const r of list) {
    if ((r.kind !== 'once' && !r.now) || !r.user_id || !hasDevice(r.user_id)) continue;
    const appt = kstAt(partsOf(r.date), r.arrive_time), min = plannedMin(r, lastMin.get(r.id)), latest = appt - min * 60e3;
    const key = departKey(r);
    if (latest <= now || latest - now > 4 * 3600e3 || r.depart_alert_key === key) continue;
    items.push({ route: r.id, r, user: r.user_id, name: r.name, place: r.dest.name, appt, latest, min, by: MODE_BY[r.mode], url: linkOf(r),
      claim: () => db(`${rowOf(r)}${r.now ? '' : '&active=eq.true'}&or=(depart_alert_key.is.null,depart_alert_key.neq.${key})`, { method: 'PATCH', prefer: 'return=representation', body: { depart_alert_key: key, ...(isFixed(r.mode) ? {} : { alerted_min: min }) } }) });
  }
  if (!items.length) return [];

  const out = [];
  for (const x of items) {
    try {
      const plan = departPlan(x.latest, bufferOf(x.user));
      if (now < plan.alertAt) continue;
      if (!(await x.claim()).length) continue; // 다른 실행이 이미 보냄

      const when = now >= x.latest ? '지금 바로 출발하세요.'
        : now >= plan.to ? `지금 출발하는 걸 추천해요. 늦어도 ${kstHM(x.latest)}에는 출발하세요.`
        : `${kstHM(plan.from)}~${kstHM(plan.to)}에 출발하는 걸 추천해요. 늦어도 ${kstHM(x.latest)}에는 출발하세요.`;
      const spot = await spotOf(x.r, where);
      const payload = { title: `곧 출발할 시간이에요 · ${spot ? titleOf(x.r, spot) : x.name}`, body: `${when} (${kstHM(x.appt)} ${spot ? spot.to : x.place}, ${x.by || '차로'} 약 ${x.min}분)${x.r.mode === 'transit' ? `\n가장 최근에 확인한 시간이에요. 눌러서 지금 경로를 확인해 주세요.${isNight(now, x.appt) ? `\n${NIGHT_NOTE}` : ''}` : !isFixed(x.r.mode) ? '\n지금 교통을 확인하지 못해서 마지막으로 계산한 시간으로 알려 드려요.' : ''}`, url: x.url, tag: `depart-${x.route}`, map: spot && kmapUrl(x.r, spot) };
      let sent = 0;
      for (const d of devs.filter(k => k.user_id === x.user)) {
        try {
          if (await push(d.push, { ...payload, id: x.route, dev: d.id }) === 'gone') await dropDevice(d, kstDate(now));
          else sent++;
        } catch (e) { console.error('push', d.id, e); }
      }
      await logAlert(x.r, 'depart', sent > 0, kstDate(now));
      out.push({ id: x.route, sent });
    } catch (e) {
      console.error('depart', x.route, e);
      out.push({ id: x.route, error: e.message });
    }
  }
  return out;
}

// ③ 끝난 일정의 소요시간 지우기. 끝나는 시각이 없으면 약속 시각 + 1시간을 끝으로 봄(일정·장소 정보는 남김)
async function purgeEnded(now, today) {
  await db(`reminders?appt_at=lte.${iso(now)}`, { method: 'DELETE' }); // '지금 약속' 예약은 약속 시각이 지나면 출발지·소요시간까지 통째로 지움
  await db(`checks?depart_date=lt.${today}`, { method: 'DELETE' }); // 앱은 오늘 기록만 씀
  // 자주 가는 길: 예전 방식(카카오 계산값)으로 저장된 평소 소요시간을 지움. 사용자가 직접 적을 때까지 확인을 쉼
  await db('routes?kind=neq.once&usual_by_user=eq.false&baseline_min=not.is.null', { method: 'PATCH', body: { baseline_min: null } });
  // 자주 가는 길: 3주 동안 알림을 보내지 않았으면 남아 있던 지연 기록도 지움(일주일에 한 번 가는 길도 3일은 모이게)
  await db(`routes?kind=neq.once&recent_on=lt.${kstDate(now - 21 * 864e5)}`, { method: 'PATCH', body: { recent: '', recent_on: null, delays: [] } });
  const rows = await db(`routes?kind=eq.once&baseline_min=not.is.null&or=(active.eq.false,date.lte.${today})&select=id,date,arrive_time,end_time,active&order=date&limit=500`);
  const ids = rows.filter(r => {
    if (!r.active) return true;
    const start = kstAt(partsOf(r.date), r.arrive_time);
    let end = r.end_time ? kstAt(partsOf(r.date), r.end_time) : start + 3600e3;
    if (end <= start) end += 864e5; // 자정을 넘겨 끝나는 일정
    return end <= now;
  }).map(r => r.id).slice(0, 100); // 많으면 다음 실행 때 이어서
  if (!ids.length) return 0;
  await db(`checks?route_id=in.(${ids.join(',')})`, { method: 'DELETE' });
  await db(`routes?id=in.(${ids.join(',')})`, { method: 'PATCH', body: { baseline_min: null, alerted_min: null, depart_time: null } });
  return ids.length;
}

/* ---------- 대중교통 일정 ---------- */
const leaveText = (now, plan, latest) => now >= latest ? '지금 바로 출발' : now >= plan.to ? '지금 출발 추천' : now >= plan.from ? `지금~${kstHM(plan.to)} 출발 추천` : `${kstHM(plan.from)}~${kstHM(plan.to)} 출발 추천`;
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const BODY_MAX = 2600; // 웹 푸시는 약 4KB까지만 보낼 수 있어서, 경로가 많으면 뒤쪽 경로의 타는 곳 안내부터 뺌(앱을 열면 모두 보임)
// opts: [최소 시간 경로, ...덜 힘든 경로들]
function transitMessage(r, { now, appt, opts, buffer, routes, again, ease, lastMin, place, name }) {
  const line = (o, label) => {
    const latest = appt - o.min * 60e3;
    return `${label} ${o.min}분(${o.transfers ? `환승 ${o.transfers}번` : '환승 없음'}·걷기 ${o.walkMin}분) ${leaveText(now, departPlan(latest, buffer), latest)}`;
  };
  const [fast, ...easy] = opts, latest = appt - fast.min * 60e3, late = Math.round((now - latest) / 60e3);
  let tail = `${r.arrive_time} ${place}`;
  if (late > 0) {
    const next = nextLate(r, routes, late, lastMin);
    tail += ` · 지금 출발해도 약 ${late}분 늦을 수 있어요.${next ? ` '${next.title}'은 ${next.to}로 미루는 걸 추천해요.` : ''}`;
  } else tail += ` · ${easy.length ? '빠른 길도 ' : ''}늦어도 ${kstHM(latest)}에는 출발하세요.`;
  if (isNight(now, appt)) tail += `\n${NIGHT_NOTE}`;
  const lines = opts.map((o, i) => line(o, !easy.length ? '대중교통' : !i ? '빠른 길' : easy.length > 1 ? `편한 길 ${i}` : '편한 길'));
  const size = () => Buffer.byteLength([tail, ...lines].join('\n'));
  while (size() > BODY_MAX && lines.length > 1) lines.pop();
  opts.slice(0, lines.length).forEach((o, i) => { const b = cut(transitBrief(o), 160); if (b && size() + Buffer.byteLength(b) + 1 <= BODY_MAX) lines[i] += `\n${b}`; });
  return {
    title: ease ? `대중교통 시간이 ${r.alerted_min - fast.min}분 줄었어요. 조금 더 있다 출발하셔도 돼요 · ${name}` : again ? `대중교통 시간이 ${fast.min - r.alerted_min}분 늘었어요 · ${name}` : `곧 출발할 시간이에요 · ${name}`,
    body: [tail, ...lines].join('\n')
  };
}
// 확인할 때가 됐으면 조회하고, 필요하면 출발 알림을 보냄. 확인하지 않았으면 null
async function checkTransit(r, { now, today, routes, targets, buffer, lastMin, where }) {
  const appt = kstAt(partsOf(r.date), r.arrive_time), key = departKey(r), told = r.depart_alert_key === key;
  const latest = appt - plannedMin(r, lastMin.get(r.id)) * 60e3;
  const from = departPlan(appt - r.baseline_min * 60e3, buffer).from - TRANSIT_WATCH;
  if (now < from || now >= (told ? departPlan(latest, buffer).to : latest)) return null; // 알린 뒤에는 추천 출발 시간대까지만
  if (r.last_checked_at && now - Date.parse(r.last_checked_at) < CHECK_EVERY) return null;
  if (!(await claimCheck(r, now))) return null;

  const spot = await where(r), { options } = await etaBy('transit', spot);
  const min = options[0].min;
  lastMin.set(r.id, min);
  // 여러 경로를 보여 줄 때는 가장 오래 걸리는(먼저 나가야 하는) 경로를 기준으로 알림
  const lead = options[options.length - 1].min;
  const first = !told && departPlan(appt - lead * 60e3, buffer).from - now <= TRANSIT_SOON;
  const again = told && r.alerted_min != null && min - r.alerted_min >= RENOTIFY_MIN;
  const ease = canEase(r, { now, appt, min, buffer, told, key });
  const to = targets(r);
  let alerted = false;
  if ((first || again || ease) && to.length) {
    const msg = transitMessage(r, { now, appt, opts: options, buffer, routes, again, ease, lastMin, place: spot.to, name: titleOf(r, spot) });
    for (const d of to) {
      try {
        if (await push(d.push, { ...msg, url: linkOf(r), tag: `depart-${r.id}`, map: kmapUrl(r, spot), id: r.id, dev: d.id }) === 'gone') await dropDevice(d, kstDate(now));
        else alerted = true;
      } catch (e) { console.error('push', d.id, e); }
    }
    await logAlert(r, first ? 'depart' : ease ? 'ease' : 'delay', alerted, today);
    if (alerted) {
      const body = { depart_alert_key: key, alerted_min: min, ...(ease ? { eased_key: key } : {}) };
      await db(rowOf(r), { method: 'PATCH', body });
      Object.assign(r, body);
    }
  }
  await record(r, today, min, alerted);
  return { id: r.id, kind: r.kind, alerted };
}
// 출발 알림 뒤 소요시간이 크게 줄었고, 앞서 알려 준 추천 시간대가 아직 끝나지 않았으면 true. 약속마다 한 번만
const canEase = (r, { now, appt, min, buffer, told, key }) => told && r.eased_key !== key && r.alerted_min != null && r.alerted_min - min >= EASE_MIN
  && now < departPlan(appt - r.alerted_min * 60e3, buffer).to + 60e3;
// 실행이 겹쳐도 한 번만 확인하도록 먼저 표시
async function claimCheck(r, now, gap = CHECK_EVERY) {
  const at = new Date(now).toISOString();
  const mine = await db(`${rowOf(r)}&or=(last_checked_at.is.null,last_checked_at.lt.${iso(now - gap)})`, { method: 'PATCH', prefer: 'return=representation', body: { last_checked_at: at } });
  if (mine.length) r.last_checked_at = at;
  return mine.length > 0;
}

/* ---------- 자동차 일정 ---------- */
// kind: first(출발 알림) · again(출발 알림 뒤 더 늘었을 때) · early(출발 알림 전에 크게 늘었을 때) · ease(출발 알림 뒤 길이 풀렸을 때)
function carMessage(r, { now, appt, min, buffer, routes, kind, lastMin, place, name }) {
  const latest = appt - min * 60e3, plan = departPlan(latest, buffer), late = Math.round((now - latest) / 60e3), more = min - r.baseline_min;
  const info = `(${r.arrive_time} ${place}, 차로 약 ${min}분${more >= RENOTIFY_MIN ? ` · 처음 예상보다 ${more}분 늘었어요` : ''})`;
  if (kind === 'early') return {
    title: `평소보다 일찍 나가야 할 것 같아요 · ${name}`,
    body: `지금 상황이면 ${kstHM(plan.from)}~${kstHM(plan.to)}에 출발하는 걸 추천해요. ${info}\n출발할 무렵 다시 확인해서 알려 드릴게요.`
  };
  if (kind === 'ease') {
    const was = departPlan(appt - r.alerted_min * 60e3, buffer);
    return {
      title: `길이 풀렸어요. 조금 더 있다 출발하셔도 돼요 · ${name}`,
      body: `${kstHM(was.from)}~${kstHM(was.to)} 말고 ${now >= plan.from ? '지금' : kstHM(plan.from)}~${kstHM(plan.to)}에 출발하셔도 돼요. 늦어도 ${kstHM(latest)}에는 출발하세요. ${info}\n이미 출발하셨다면 그대로 조심히 가세요!`
    };
  }
  const title = kind === 'again' ? `차로 가는 시간이 ${min - r.alerted_min}분 늘었어요 · ${name}` : `곧 출발할 시간이에요 · ${name}`;
  if (late > 0) {
    const next = nextLate(r, routes, late, lastMin);
    return { title, body: `지금 바로 출발하세요. 지금 출발해도 약 ${late}분 늦을 수 있어요. ${info}${next ? ` '${next.title}'은 ${next.to}로 미루는 걸 추천해요.` : ''}` };
  }
  const when = now >= latest ? '지금 바로 출발하세요.'
    : `${now >= plan.to ? '지금 출발하는' : now >= plan.from ? `지금~${kstHM(plan.to)}에 출발하는` : `${kstHM(plan.from)}~${kstHM(plan.to)}에 출발하는`} 걸 추천해요. 늦어도 ${kstHM(latest)}에는 출발하세요.`;
  return { title, body: `${when} ${info}` };
}
// 확인할 때가 됐으면 조회하고, 필요하면 알림을 보냄. 확인하지 않았으면 null
async function checkCar(r, { now, today, routes, targets, buffer, lastMin, where }) {
  const appt = kstAt(partsOf(r.date), r.arrive_time), key = departKey(r), told = r.depart_alert_key === key;
  const latest = appt - plannedMin(r, lastMin.get(r.id)) * 60e3, plan = departPlan(latest, buffer);
  const start = departPlan(appt - r.baseline_min * 60e3, buffer).from - (r.baseline_min >= CAR_FAR_MIN ? 2 : 1) * 3600e3;
  if (now < start || now >= (told ? plan.to + 60e3 : latest)) return null; // 알린 뒤에는 추천 출발 시간대가 끝날 때까지만(실행이 몇 초 늦어도 마지막 확인을 하게 1분 여유)
  // 추천 출발 15분 전이 되면 10분 간격을 기다리지 않고 한 번 더 확인. 그 뒤에 확인한 기록이 있으면 다시 10분 간격
  const last = r.last_checked_at ? Date.parse(r.last_checked_at) : 0, soonAt = plan.from - CAR_SOON;
  const gap = !told && now >= soonAt && last < soonAt ? 30e3 : CHECK_EVERY;
  if (now - last < gap || !(await claimCheck(r, now, gap))) return null;

  const spot = await where(r), { sec } = await (plan.from - now <= LIVE_WITHIN ? etaNear : eta)({ ...spot, departAt: latest });
  const min = Math.max(1, Math.round(sec / 60)), left = departPlan(appt - min * 60e3, buffer).from - now, to = targets(r);
  lastMin.set(r.id, min);
  const kind = told ? (r.alerted_min != null && min - r.alerted_min >= RENOTIFY_MIN ? 'again' : canEase(r, { now, appt, min, buffer, told, key }) ? 'ease' : null)
    : left <= CAR_SOON ? 'first'
    : r.alerted_min == null && min - r.baseline_min >= EARLY_MIN && left > EARLY_GAP ? 'early' : null; // 미리 알렸으면 alerted_min이 있음
  let alerted = false;
  if (kind) {
    const msg = carMessage(r, { now, appt, min, buffer, routes, kind, lastMin, place: spot.to, name: titleOf(r, spot) });
    for (const d of to) {
      try {
        if (await push(d.push, { ...msg, url: linkOf(r), tag: `depart-${r.id}`, map: kmapUrl(r, spot), id: r.id, dev: d.id }) === 'gone') await dropDevice(d, kstDate(now));
        else alerted = true;
      } catch (e) { console.error('push', d.id, e); }
    }
    if (to.length) await logAlert(r, kind === 'first' ? 'depart' : kind === 'ease' ? 'ease' : 'delay', alerted, today);
    if (alerted) {
      const body = { alerted_min: min, ...(kind === 'early' ? {} : { depart_alert_key: key }), ...(kind === 'ease' ? { eased_key: key } : {}) };
      await db(rowOf(r), { method: 'PATCH', body });
      Object.assign(r, body);
    }
  }
  await record(r, today, min, alerted);
  return { id: r.id, kind: r.kind, alerted };
}

/* ---------- 자주 가는 길 ---------- */
// 확인할 때가 됐으면 조회하고, 필요하면 알림을 보냄. 확인하지 않았으면 null
async function checkRepeat(r, { now, p, today, to, threshold, where }) {
  if (!to.length || !(r.days || []).includes(p.dow)) return null; // 알림을 껐거나 고르지 않은 요일
  const dep = kstAt(p, r.depart_time), end = dep - (r.shift_min || 0) * 60e3; // end: 앞당겼으면 앞당긴 출발 시각
  if (now < end - WATCH || now >= end) return null;
  // 지연 알림을 보낸 뒤에는, 알려 준 시각이 되기 전에 길이 풀리는지만 확인
  const was = toldRec(r, today, dep), delayed = r.last_alert_date === today, easable = was != null && now < was && r.eased_key !== today;
  if (delayed && !easable) return null;
  const told = delayed || r.depart_alert_key === today, last = r.last_checked_at ? Date.parse(r.last_checked_at) : 0, lastAt = end - LAST_LOOK;
  const gap = !told && now >= lastAt && last < lastAt ? 30e3 : CHECK_EVERY;
  if (now - last < gap || !(await claimCheck(r, now, gap))) return null;

  const save = body => db(`routes?id=eq.${r.id}`, { method: 'PATCH', body });
  const send = async (msg, kind) => {
    let ok = false;
    for (const d of to) {
      try {
        if (await push(d.push, { ...msg, url: `/?route=${r.id}#routine`, tag: r.id }) === 'gone') await dropDevice(d, today);
        else ok = true;
      } catch (e) { console.error('push', d.id, e); }
    }
    await logAlert(r, kind, ok, today);
    return ok;
  };

  let pred;
  try {
    const [spot, vias] = await Promise.all([where(r), Promise.all((r.vias || []).map(locate))]), at = { ...spot, vias, departAt: dep };
    const near = end - now <= LIVE_WITHIN;
    let { sec } = await (near ? etaNear : eta)(at);
    // 많이 막혀서 나가야 할 시각이 가까우면 실시간 교통도 확인
    if (!near && dep - (sec / 60 - r.baseline_min) * 60e3 - now <= LIVE_WITHIN) sec = Math.max(sec, (await eta({ ...at, departAt: null }).catch(() => ({ sec }))).sec);
    pred = Math.round(sec / 60);
  } catch (e) {
    // 출발이 가까운데 교통을 확인하지 못하면, 확인하지 못했다고 밝히고 출발 알림만 보냄
    if (!told && end - now <= LAST_LOOK && await send(blindMessage(r, dep), 'route_depart')) await save({ depart_alert_key: today });
    throw e;
  }

  const x = decide(r, { now, dep, pred, threshold, told });
  let alerted = false;
  if (delayed) x.kind = null;
  if (easable && x.rec - was >= EASE) x.kind = 'ease';
  if (x.kind === 'ease') {
    alerted = await send(easeMessage(r, { ...x, dep, was }), 'route_ease');
    // 다시 기준 이상 막히면 지연 알림을 보낼 수 있게, 풀렸으면 지연 알림 표시를 지움
    if (alerted) await save({ recent: addMark(r, today, x.mark), delays: addDelay(r, today, x.delta), recent_on: today, eased_key: today, depart_alert_key: today, ...(x.mark === 'O' ? {} : { last_alert_date: null }) });
  } else if (x.kind) {
    const recent = addMark(r, today, x.mark), delays = addDelay(r, today, x.delta), delay = x.kind === 'delay';
    const back = !delay && r.shift_min > 0 && recent.endsWith('N'.repeat(CALM_DAYS));
    const info = { ...x, now, dep, recent, delays, back };
    alerted = await send(delay ? delayMessage(r, info) : departMessage(r, info), delay ? 'route_delay' : 'route_depart');
    if (alerted) {
      await save({ recent: back ? '' : recent, delays: back ? [] : delays, recent_on: today, ...(delay ? { last_alert_date: today } : { depart_alert_key: today }), ...(back ? { shift_min: 0 } : {}) });
      if (back) await logEvent(r.user_id, 'route_shift', { id: r.id, on: false, by: 'auto' }, { day: today });
    }
  }
  await db('checks', { method: 'POST', body: { route_id: r.id, depart_date: today, alerted } });
  if (r.user_id) await logWatch(r, today);
  return { id: r.id, kind: r.kind, alerted }; // 호출 기록이 DB에 남을 수 있어 소요시간은 넣지 않음
}

export default handle(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) throw fail(401, 'unauthorized');

  const now = Date.now(), p = kstParts(now), today = kstDate(now);
  let purged;
  try { purged = await purgeEnded(now, today); }
  catch (e) { console.error('purgeEnded', e); purged = { error: e.message }; } // 지우기에 실패해도 알림은 보내고, 다음 실행 때 다시 지움
  const routes = (await db(`routes?active=eq.true&or=(kind.neq.once,date.gte.${today})`)).filter(r => r.baseline_min != null && r.origin && r.dest); // 장소를 다시 골라야 하는 예전 일정·경로는 쉼
  const devs = await db('devices?push=not.is.null&select=id,user_id,push');
  const sets = await db('user_settings?select=user_id,buffer_min,threshold_min');
  const bufferOf = uid => { const s = sets.find(k => k.user_id === uid); return s ? s.buffer_min : DEFAULT_BUFFER; };
  const thresholdOf = uid => { const s = sets.find(k => k.user_id === uid); return s ? s.threshold_min : DEFAULT_THRESHOLD; };
  const targets = r => devs.filter(d => (r.user_id ? d.user_id === r.user_id : d.id === r.device_id));
  const where = finder();
  const out = [], rems = (await db(`reminders?appt_at=gt.${iso(now)}`)).map(asItem);
  const watched = routes.filter(r => r.kind === 'once' && !isFixed(r.mode) && r.last_checked_at).map(r => r.id), lastMin = new Map();
  if (watched.length) for (const c of await db(`checks?route_id=in.(${watched.join(',')})&depart_date=eq.${today}&order=checked_at`)) lastMin.set(c.route_id, c.predicted_min);
  for (const m of rems) if (m.last_min != null) lastMin.set(m.id, m.last_min);

  // ② 교통 확인 (출발 알림이 최신 소요시간을 쓰도록 먼저 실행)
  for (const r of [...routes, ...rems]) {
    if (r.kind === 'once' || r.now) {
      if (isFixed(r.mode)) continue;
      try { const done = await (r.mode === 'transit' ? checkTransit : checkCar)(r, { now, today, routes, targets, buffer: bufferOf(r.user_id), lastMin, where }); if (done) out.push(done); }
      catch (e) { console.error(r.id, e); out.push({ id: r.id, error: e.message }); }
      continue;
    }
    try { const done = await checkRepeat(r, { now, p, today, to: targets(r), threshold: thresholdOf(r.user_id), where }); if (done) out.push(done); }
    catch (e) { console.error(r.id, e); out.push({ id: r.id, error: e.message }); }
  }

  // ① 출발 알림
  let departs;
  try { departs = await departAlerts(now, [...routes, ...rems], devs, bufferOf, lastMin, where); }
  catch (e) { console.error('departAlerts', e); departs = { error: e.message }; }

  // ④ 설문 요청
  let asked;
  try { asked = await askSurveys(now, devs); } catch (e) { console.error('askSurveys', e); asked = { error: e.message }; }

  res.json({ date: today, time: kstHM(now), checked: out.length, results: out, departs, purged, asked });
});

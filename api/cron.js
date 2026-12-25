// 1분마다 외부에서 호출
// '지금 약속'에서 예약한 출발 알림(reminders)도 이동 방식마다 '일정'과 똑같은 규칙으로 확인하고 알림. 아래의 '일정'에는 이 예약도 포함됨
// ① 출발 알림: 도보·자전거 일정은 추천 출발 시각 5분 전에 한 번 보냄
// ② 교통 확인(경로마다 10분 간격)
//    - 일정(자동차): 임시 추천 출발 1시간 전(먼 길은 2시간 전)부터 확인하고, 추천 출발까지 15분 이내가 되면 한 번 더 확인해서 출발 알림을 보냄
//      그 뒤 5분 이상 늘면 다시 알림. 출발 알림 전에 처음 예상보다 20분 이상 늘면 한 번만 미리 알림. 그 밖의 변화는 화면 숫자만 바뀜
//    - 일정(대중교통): 임시 추천 출발 1시간 전부터 최소 시간 경로를 확인하고, 추천 출발까지 15분 이내가 되면 출발 알림을 보냄. 그 뒤 5분 이상 늘면 다시 알림
//    - 일정(도보·자전거): 소요시간이 변하지 않으므로 확인하지 않고 ①만 보냄
//    - 자주 가는 길: 출발 1시간 전부터 확인하고, 평소보다 막히면(기준은 설정에서 고른 5·10·15·20분) 하루 한 번 알림
//      평소 소요시간은 사용자가 직접 적은 값이고, 카카오가 계산한 소요시간은 저장하지 않음
//    - 자동차는 추천 출발(자주 가는 길은 출발) 30분 전부터 '지금 출발하면 걸리는 시간'도 함께 물어 더 긴 쪽을 씀. 갑자기 난 사고를 놓치지 않게(_lib.js의 etaNear)
// ③ 소요시간 지우기: 끝난(또는 삭제한) 일정의 소요시간과 약속 시각이 지난 '지금 약속' 예약을 바로 지움. 교통 확인 기록은 날짜가 바뀌면 모두 지움
// ④ 설문 요청 알림: 저녁 8시대에 하루 한 번(_survey.js)
// 알림을 보내거나 '자주 가는 길'을 확인하면 이용 기록(alert_sent, route_check)을 날짜만 남김
// 장소의 좌표는 저장하지 않으므로 확인할 때마다 카카오에서 다시 찾아 씀(_lib.js의 finder)
// 호출 예: GET /api/cron  (헤더 Authorization: Bearer <CRON_SECRET>)
import { handle, db, eta, etaNear, etaBy, isFixed, transitBrief, isNight, NIGHT_NOTE, finder, locate, kmapUrl, MODE_BY, push, fail, q, kstParts, kstAt, kstDate, kstHM, cascade, partsOf, departPlan, plannedMin, DEFAULT_BUFFER, DEFAULT_THRESHOLD, logEvent, dropDevice } from './_lib.js';
import { askSurveys } from './_survey.js';

const CHECK_EVERY = 9.5 * 60e3; // 10분 간격(실행이 몇 초 흔들려도 건너뛰지 않게 조금 짧게)
const REPEAT_WATCH = 3600e3;    // 자주 가는 길: 평소 출발 시각의 1시간 전부터 확인(모든 경로 똑같이. routes.window_hours는 이제 쓰지 않음)
const TRANSIT_WATCH = 3600e3;   // 대중교통: 임시 추천 출발 시각의 1시간 전부터 확인
const TRANSIT_SOON = 15 * 60e3; // 대중교통: 추천 출발까지 이만큼 남으면 출발 알림
const CAR_SOON = 15 * 60e3;     // 자동차: 추천 출발까지 이만큼 남으면 출발 알림
const LIVE_WITHIN = 30 * 60e3;  // 자동차: 추천 출발(자주 가는 길은 출발)까지 이만큼 남았을 때부터 실시간 소요시간도 함께 확인
const CAR_FAR_MIN = 120;        // 자동차: 처음 예상이 이만큼(분) 이상인 먼 길은 2시간 전부터 확인(보통은 1시간 전)
const EARLY_MIN = 20;           // 자동차: 처음 예상보다 이만큼(분) 이상 늘면 출발 알림 전에 한 번만 미리 알림
const EARLY_GAP = 20 * 60e3;    // 추천 출발까지 이보다 적게 남았으면 곧 출발 알림이 가므로 미리 알리지 않음
const RENOTIFY_MIN = 5;         // 일정: 출발 알림 뒤 소요시간이 이만큼 더 늘면 다시 알림
// 알림 발송 기록. kind: depart(출발) · delay(지연) · jam(자주 가는 길의 막힘), ok: 한 기기에라도 보냈는지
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
function transitMessage(r, { now, appt, opts, buffer, routes, again, lastMin, place, name }) {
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
    title: again ? `대중교통 시간이 ${fast.min - r.alerted_min}분 늘었어요 · ${name}` : `곧 출발할 시간이에요 · ${name}`,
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
  const to = targets(r);
  let alerted = false;
  if ((first || again) && to.length) {
    const msg = transitMessage(r, { now, appt, opts: options, buffer, routes, again, lastMin, place: spot.to, name: titleOf(r, spot) });
    for (const d of to) {
      try {
        if (await push(d.push, { ...msg, url: linkOf(r), tag: `depart-${r.id}`, map: kmapUrl(r, spot), id: r.id, dev: d.id }) === 'gone') await dropDevice(d, kstDate(now));
        else alerted = true;
      } catch (e) { console.error('push', d.id, e); }
    }
    await logAlert(r, first ? 'depart' : 'delay', alerted, today);
    if (alerted) {
      const body = { depart_alert_key: key, alerted_min: min };
      await db(rowOf(r), { method: 'PATCH', body });
      Object.assign(r, body);
    }
  }
  await record(r, today, min, alerted);
  return { id: r.id, kind: r.kind, alerted };
}
// 실행이 겹쳐도 한 번만 확인하도록 먼저 표시
async function claimCheck(r, now, gap = CHECK_EVERY) {
  const at = new Date(now).toISOString();
  const mine = await db(`${rowOf(r)}&or=(last_checked_at.is.null,last_checked_at.lt.${iso(now - gap)})`, { method: 'PATCH', prefer: 'return=representation', body: { last_checked_at: at } });
  if (mine.length) r.last_checked_at = at;
  return mine.length > 0;
}

/* ---------- 자동차 일정 ---------- */
// kind: first(출발 알림) · again(출발 알림 뒤 더 늘었을 때) · early(출발 알림 전에 크게 늘었을 때)
function carMessage(r, { now, appt, min, buffer, routes, kind, lastMin, place, name }) {
  const latest = appt - min * 60e3, plan = departPlan(latest, buffer), late = Math.round((now - latest) / 60e3), more = min - r.baseline_min;
  const info = `(${r.arrive_time} ${place}, 차로 약 ${min}분${more >= RENOTIFY_MIN ? ` · 처음 예상보다 ${more}분 늘었어요` : ''})`;
  if (kind === 'early') return {
    title: `평소보다 일찍 나가야 할 것 같아요 · ${name}`,
    body: `지금 상황이면 ${kstHM(plan.from)}~${kstHM(plan.to)}에 출발하는 걸 추천해요. ${info}\n출발할 무렵 다시 확인해서 알려 드릴게요.`
  };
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
  const kind = told ? (r.alerted_min != null && min - r.alerted_min >= RENOTIFY_MIN ? 'again' : null)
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
    if (to.length) await logAlert(r, kind === 'first' ? 'depart' : 'delay', alerted, today);
    if (alerted) {
      const body = { alerted_min: min, ...(kind === 'early' ? {} : { depart_alert_key: key }) };
      await db(rowOf(r), { method: 'PATCH', body });
      Object.assign(r, body);
    }
  }
  await record(r, today, min, alerted);
  return { id: r.id, kind: r.kind, alerted };
}

// 자주 가는 길의 막힘 알림 문구
function repeatMessage(r, { now, dep, pred, delta }) {
  const rec = dep - delta * 60e3, late = Math.round((now - rec) / 60e3);
  const info = `${r.name} · ${r.depart_time} 출발 시 ${pred}분 예상(평소 ${r.baseline_min}분).`;
  return late > 0
    ? { title: '차가 평소보다 막혀요. 지금 바로 출발하세요', body: `${info} 지금 출발해도 평소보다 약 ${late}분 늦게 도착할 수 있어요.` }
    : { title: `차가 평소보다 막혀서 ${delta}분 일찍 나가세요`, body: `${info} ${kstHM(rec)}에 출발하면 평소 시각에 도착해요.` };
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
    // 자주 가는 길
    if (!(r.days || []).includes(p.dow)) continue;
    const dep = kstAt(p, r.depart_time);
    if (now < dep - REPEAT_WATCH || now >= dep) continue;
    if (r.last_checked_at && now - Date.parse(r.last_checked_at) < CHECK_EVERY) continue;

    try {
      if (!(await claimCheck(r, now))) continue;

      const [spot, vias] = await Promise.all([where(r), Promise.all((r.vias || []).map(locate))]);
      const { sec } = await (dep - now <= LIVE_WITHIN ? etaNear : eta)({ ...spot, vias, departAt: dep });
      const pred = Math.round(sec / 60), delta = pred - r.baseline_min;
      let alerted = false;
      const to = targets(r);

      if (delta >= thresholdOf(r.user_id) && r.last_alert_date !== today) {
        const msg = repeatMessage(r, { now, dep, pred, delta });
        for (const d of to) {
          try {
            const ok = await push(d.push, { ...msg, url: `/?route=${r.id}#routine`, tag: r.id });
            if (ok === 'gone') await dropDevice(d, kstDate(now));
            else alerted = true;
          } catch (e) { console.error('push', d.id, e); }
        }
        if (to.length) await logAlert(r, 'jam', alerted, today);
        if (alerted) {
          await db(`routes?id=eq.${r.id}`, { method: 'PATCH', body: { last_alert_date: today } });
          r.last_alert_date = today;
        }
      }

      await db('checks', { method: 'POST', body: { route_id: r.id, depart_date: today, alerted } });
      if (to.length && r.user_id) await logWatch(r, today);
      out.push({ id: r.id, kind: r.kind, alerted }); // 호출 기록이 DB에 남을 수 있어 소요시간은 넣지 않음
    } catch (e) {
      console.error(r.id, e);
      out.push({ id: r.id, error: e.message });
    }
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

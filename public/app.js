{
/* ---------- 공통 ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z = n => String(n).padStart(2, '0');
const hm = d => `${z(d.getHours())}:${z(d.getMinutes())}`;
const ko = d => { const h = d.getHours(); return `${h < 12 ? '오전' : '오후'} ${(h % 12) || 12}:${z(d.getMinutes())}`; };
const koHM = s => { const [h, m] = s.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return ko(d); };
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜 'YYYY-MM-DD'
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00`);
const toMin = s => { if (!s) return null; const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fromMin = m => { m = ((m % 1440) + 1440) % 1440; return `${z(Math.floor(m / 60))}:${z(m % 60)}`; };
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const isApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; // 홈 화면에 추가한 앱으로 열었는지
const OS = isIOS ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'pc';
const store = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

let device = store.get('device2') || (() => { let d = null; try { d = localStorage.getItem('device'); } catch (e) {} return d; })();
if (!device) device = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9-]/g, '');
store.set('device2', device);

/* ---------- 로그인 세션 ---------- */
let sess = store.get('sess');
const net = (path, opt) => fetch(path, opt).catch(() => { throw new Error('인터넷 연결을 확인해 주세요. 연결되면 다시 시도해 주세요.'); });
async function raw(path, body) {
  const r = await net(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `오류가 났어요 (${r.status})`), { status: r.status });
  return j;
}
// 로그인 연장. 여러 요청이 한꺼번에 불러도 한 번만 보냄. 서버가 로그인이 끝났다고 답할 때(400)만 로그아웃하고, 연결 문제나 서버의 일시적인 오류면 로그인을 유지함
let renewing = null;
async function renew() {
  const old = sess;
  try {
    const s = await raw('/api/auth', { action: 'refresh', refresh_token: old.refresh_token });
    if (sess === old) { sess = s; store.set('sess', sess); } // 기다리는 동안 로그아웃했으면 되살리지 않음
  } catch (e) {
    if (sess !== old) return;
    if (e.status === 400) { logout(); return; }
    if (old.expires_at * 1000 <= Date.now()) throw e.status ? new Error('로그인을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.') : e; // 아직 남아 있으면 그대로 씀
  }
}
async function token() {
  if (!sess) return null;
  if (sess.expires_at * 1000 - Date.now() < 60e3) await (renewing ||= renew().finally(() => { renewing = null; }));
  return sess && sess.access_token;
}
async function api(path, body, method, retry = true) {
  const t = await token();
  const h = {}; if (body) h['Content-Type'] = 'application/json'; if (t) h.Authorization = 'Bearer ' + t;
  const r = await net(path, { method: method || (body ? 'POST' : 'GET'), headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && sess && retry) { sess.expires_at = 0; return api(path, body, method, false); }
  if (r.status === 401 && sess) { logout(); }
  if (!r.ok) throw Object.assign(new Error(j.error || `오류가 났어요 (${r.status})`), { status: r.status });
  return j;
}
// 이용 기록. 일정·경로·예약의 등록·수정·삭제와 알림 켜기·끄기는 서버가 직접 남기므로 여기서 부르지 않음
const log = (type, data) => api('/api/log', { device, type, data }).catch(() => {});
// 하루에 한 번만 남기는 기록. key가 같으면 같은 기록
function logDaily(key, type, data) {
  const k = `${key}:${sess && sess.user ? sess.user.id : ''}`, seen = store.get('logDay') || {}, t = kstToday();
  if (seen.day === t && seen.keys.includes(k)) return;
  store.set('logDay', { day: t, keys: [...(seen.day === t ? seen.keys : []), k] });
  log(type, data);
}
// 창이 열려 있으면 창에 가려지지 않게 그 안에 넣음
function toast(t, ms = 2400) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; ([...document.querySelectorAll('dialog[open]')].pop() || document.body).appendChild(d); setTimeout(() => d.remove(), ms); }
function geo() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('위치를 지원하지 않아요'));
    navigator.geolocation.getCurrentPosition(p => ok({ name: '현재 위치', x: p.coords.longitude, y: p.coords.latitude, geo: true }), no, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
}
function chips(el, list, isOn, onTap) {
  el.innerHTML = list.map(([v, t]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${isOn(v)}">${esc(t)}</button>`).join('');
  el.onclick = e => { const b = e.target.closest('button'); if (b) { onTap(b.dataset.v); chips(el, list, isOn, onTap); } };
}

/* ---------- 추천 출발 시각 · 여유 시간 ---------- */
// 여유 시간이 10분이면 '늦어도' 시각보다 10~15분 일찍 출발을 추천하고, 추천 시간대 5분 전에 알림 (서버 _lib.js와 같은 규칙)
const BUFFERS = [5, 10, 15, 20], THRESHOLDS = [5, 10, 15, 20];
const AL = { buffer: 10, threshold: 10, reminders: [], loaded: false };
// fresh: 이미 불러왔어도 다시 받음(서버가 그사이 알림을 보냈을 수 있어서). 최신 값이면 true
async function loadAlerts(fresh) {
  if (!sess) return false;
  if (AL.loaded && !fresh) return true;
  try { Object.assign(AL, await api('/api/alerts'), { loaded: true }); showBell(); return true; } catch (e) { return false; }
}
function departPlan(latest) {
  const t = +latest;
  return { from: new Date(t - (AL.buffer + 5) * 60e3), to: new Date(t - AL.buffer * 60e3), alertAt: new Date(t - (AL.buffer + 10) * 60e3) };
}
const hi = t => `<b class="hi">${t}</b>`;
function departHTML(latest, fmt) {
  const p = departPlan(latest), now = Date.now();
  let rec = '';
  if (now < p.from) rec = `여유 있게 ${hi(`${fmt(p.from)}~${hm12(p.from, p.to, fmt)}`)}에 출발하는 걸 추천해요`;
  else if (now < p.to) rec = `여유 있게 ${hi(`지금~${fmt(p.to)}`)}에 출발하는 걸 추천해요`;
  else if (now < latest) rec = `여유 있게 가려면 ${hi('지금 바로')} 출발하는 걸 추천해요`;
  return `<p class="dep">늦어도 ${hi(fmt(latest))}까지는 출발하세요</p>${rec ? `<p class="dep">${rec}</p>` : ''}`;
}
// '오전 9:33~9:38'처럼 오전/오후가 같으면 한 번만 표시
const hm12 = (a, b, fmt) => (fmt === ko && (a.getHours() < 12) === (b.getHours() < 12) ? ko(b).slice(3) : fmt(b));
/* ---------- 여유 시간(오른쪽 위 톱니바퀴) · 지연 알림 기준('자주 가는 길' 탭) ---------- */
// 계정에 하나씩만 저장됨. 여유 시간은 '지금 약속'과 '일정'에, 지연 알림 기준은 '자주 가는 길'의 모든 경로에 똑같이 적용
const setDlg = $('#settings'), TH_NOTE = "그보다 적게 늘거나 평소와 같으면 '출발 알림'을 드려요. 모든 경로에 똑같이 적용돼요.";
const SETS = [
  { key: 'buffer', el: $('#set-buf'), msg: $('#set-msg'), list: BUFFERS, done: v => `여유 시간을 ${v}분으로 바꿨어요.` },
  { key: 'threshold', el: $('#b-th'), msg: $('#b-th-msg'), list: THRESHOLDS, done: v => `이제 모든 경로에서 평소보다 ${v}분 이상 더 걸리면 지연 알림을, 아니면 출발 알림을 드려요.` }
];
const [BUF, TH] = SETS;
const setMsg = (s, t, err) => { s.msg.className = err ? 'err' : 'muted'; s.msg.textContent = t; };
// 고른 값을 표시. 아직 불러오지 못했거나 저장하는 중이면 누를 수 없게 함
const markSet = s => { for (const b of s.el.children) { b.setAttribute('aria-pressed', String(AL.loaded && +b.dataset.set === AL[s.key])); b.disabled = !AL.loaded || !!s.busy; } };
$('#set-open').onclick = async () => {
  setDlg.showModal(); setDlg.scrollTop = 0; markSet(BUF); setMsg(BUF, ''); testMsg(''); pushState(); if (PLACES_LOADED) showPlaces(); else loadPlaces();
  if (AL.loaded) return;
  setMsg(BUF, '불러오는 중…');
  await loadAlerts();
  markSet(BUF);
  setMsg(BUF, AL.loaded ? '' : '설정을 불러오지 못했어요. 닫았다가 다시 열어 주세요.', !AL.loaded);
};
$('#set-close').onclick = () => setDlg.close();
setDlg.addEventListener('click', e => { if (e.target === setDlg) setDlg.close(); }); // 창 바깥을 누르면 닫기
for (const s of SETS) {
  s.el.innerHTML = s.list.map(v => `<button type="button" data-set="${v}" aria-pressed="false" disabled>${v}분</button>`).join('');
  s.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-set]'); if (!b || +b.dataset.set === AL[s.key]) return;
    const v = +b.dataset.set;
    s.busy = true; markSet(s); setMsg(s, '저장하는 중…');
    try {
      await api('/api/alerts', { [s.key]: v }, 'PUT');
      AL[s.key] = v; log(s.key + '_set', { [s.key]: v });
      setMsg(s, s.done(v));
      if (s.key === 'buffer' && A.last && A.last.late <= 0) renderA();
      if (S.routes.length) { renderPlan(); renderRoutine(); }
    } catch (err) { setMsg(s, err.message, true); }
    s.busy = false; markSet(s);
  });
}

/* ---------- ⋯ 메뉴 (일정·경로 카드 공용) ---------- */
// 자주 쓰지 않는 수정·캘린더·삭제를 모아 둠. 바깥을 누르거나 Esc를 누르면 닫힘
const menuHTML = (id, name, items) => `<button type="button" class="more" data-menu="${id}" aria-expanded="false" aria-label="${esc(name)} 더 보기">⋯</button><div class="menu hide" id="m-${id}">${items}</div>`;
const openedMenu = () => document.querySelector('.menu:not(.hide)');
const DEL = id => `<button type="button" data-del="${id}">삭제</button>`;
function closeMenu() {
  const m = openedMenu(); if (!m) return null;
  m.classList.add('hide');
  const b = m.previousElementSibling, d = m.querySelector('[data-del]');
  b.setAttribute('aria-expanded', 'false');
  if (d) { d.dataset.sure = ''; d.textContent = '삭제'; }
  return b;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-menu]'), m = openedMenu();
  if (m && !b && e.target.closest('.menu') === m && (e.target.closest('[data-del]') || !e.target.closest('button,a'))) return; // 삭제는 한 번 더 눌러야 해서 열어 둠
  closeMenu();
  if (b && (!m || m.id !== 'm-' + b.dataset.menu)) { $('#m-' + b.dataset.menu).classList.remove('hide'); b.setAttribute('aria-expanded', 'true'); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const b = closeMenu(); if (b) b.focus(); } });

/* ---------- 메시지 보내기 버튼 묶음 (지각·일정 미루기 공용) ---------- */
const smsHref = t => (isIOS ? 'sms:&body=' : 'sms:?body=') + encodeURIComponent(t);
function sendRow(id) {
  return `<div class="row">${navigator.share ? `<button class="pri" data-send="share" data-for="${id}">공유하기</button>` : ''}<a class="btn ${navigator.share ? '' : 'pri'}" data-send="sms" data-for="${id}" href="#">문자 바로 보내기</a><button data-send="copy" data-for="${id}">복사</button></div>`;
}
async function doSend(btn, text, onSent) {
  const via = btn.dataset.send;
  if (via === 'sms') { btn.href = smsHref(text); onSent(via); return; }
  if (via === 'copy') { try { await navigator.clipboard.writeText(text); toast('복사했어요. 카톡에 붙여 넣으세요'); } catch (e) { toast('글자를 길게 눌러 복사해 주세요'); } onSent(via); return; }
  if (via === 'share') { try { await navigator.share({ text }); onSent(via); } catch (e) {} }
}

/* ---------- 이동 방식 ---------- */
const MODES = [['car', '자동차'], ['transit', '대중교통'], ['walk', '도보'], ['bike', '자전거']];
const MODE_BY = { car: '차로', transit: '대중교통으로', walk: '걸어서', bike: '자전거로' };
const by = mode => MODE_BY[mode] || MODE_BY.car;
const isFixed = mode => mode === 'walk' || mode === 'bike'; // 소요시간이 변하지 않아 다시 확인하지 않음
const MODE_TIP = {
  car: '', transit: '출발하기 한 시간쯤 전부터 가장 빠른 경로를 다시 확인해서 알려 드려요.',
  walk: '이동 시간을 한 번 계산해서 그 시간에 맞춰 알려 드려요.', bike: '이동 시간을 한 번 계산해서 그 시간에 맞춰 알려 드려요.'
};
// k: 'p'(일정 추가) 또는 'e'(일정 수정), box.mode 에 고른 값을 저장. 확인 시작 시간은 자동차일 때만 고름
function modeChips(k, box) {
  const show = () => { const t = $(`#${k}-mode-t`); t.textContent = MODE_TIP[box.mode]; t.classList.toggle('hide', !MODE_TIP[box.mode]); };
  chips($(`#${k}-mode`), MODES, v => v === box.mode, v => { box.mode = v; show(); });
  show();
}

// 카카오는 대중교통 운행 시간을 알려 주지 않아서, 이동하는 시간(a~b)이 한국 시간 밤 11시~새벽 6시와 겹치면 안내 (서버 _lib.js와 같은 규칙)
function isNight(a, b) {
  const t = (+a + 10 * 3600e3) % 864e5; // 밤 11시부터 지난 시간
  return t < 7 * 3600e3 || b - a > 864e5 - t;
}
const nightHTML = (mode, ...spans) => (mode === 'transit' && spans.some(([a, b]) => isNight(a, b)) ? '<p class="err" style="margin:8px 0">이 시간에는 버스나 지하철이 다니지 않을 수 있어요. 카카오맵에서 운행 시간을 꼭 확인해 주세요.</p>' : '');

/* ---------- 캘린더 ---------- */
// 약속 → 캘린더 일정 하나. 이동시간은 설명에 적고, end가 없으면 1시간으로 가정
function calEvent({ id, name, appt, end, leave, arrive, from, place, dur, mode }) {
  return {
    id, title: name, start: appt, end: end || new Date(appt.getTime() + 3600e3), place, leave,
    details: `이동시간 ${hm(leave)}~${hm(arrive)}\n${from ? from + ' → ' : ''}${place} · ${by(mode)} 약 ${dur}분${mode === 'transit' ? '(출발 전 달라질 수 있음)' : ''}`
  };
}
function gcal({ title, start, end, place, details }) {
  const f = d => `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}T${z(d.getHours())}${z(d.getMinutes())}00`;
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) + '&dates=' + f(start) + '/' + f(end) + '&ctz=Asia/Seoul&location=' + encodeURIComponent(place || '') + '&details=' + encodeURIComponent(details || '');
}
// .ics 파일 하나에 일정을 여러 개 담을 수 있음. 알림은 출발 10분 전(이미 지났으면 생략)
function icsDownload(events) {
  const f = d => d.toISOString().slice(0, 16).replace(/[-:]/g, '') + '00Z';
  const e = s => String(s || '').replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const now = new Date();
  const alarm = ev => {
    const at = ev.leave - 10 * 60e3, before = Math.round((ev.start - at) / 60e3);
    return at > now && before > 0 ? ['BEGIN:VALARM', `TRIGGER:-PT${before}M`, 'ACTION:DISPLAY', `DESCRIPTION:${e(`10분 뒤 출발: ${ev.title}`)}`, 'END:VALARM'] : [];
  };
  // UID가 같으면 다시 추가해도 같은 일정으로 알아보는 캘린더가 많아서, 저장된 일정은 고정 id를 씀
  const vevent = ev => ['BEGIN:VEVENT', `UID:${ev.id || now.getTime()}@team9`, `DTSTAMP:${f(now)}`, `DTSTART:${f(ev.start)}`, `DTEND:${f(ev.end)}`,
    `SUMMARY:${e(ev.title)}`, `LOCATION:${e(ev.place)}`, `DESCRIPTION:${e(ev.details)}`, ...alarm(ev), 'END:VEVENT'];
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Team9//Departure//KO', ...events.flatMap(vevent), 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/calendar' }));
  a.download = 'departure.ics'; document.body.appendChild(a); a.click(); a.remove();
}
const CAL = {}; // 버튼 id → 캘린더 일정 목록
const gcalBtn = (id, ev) => { CAL[id] = [ev]; return `<a class="btn" target="_blank" rel="noopener" data-cal="g" data-id="${id}" href="${esc(gcal(ev))}">구글 캘린더에 추가</a>`; };
const icsBtn = (id, evs, label) => { CAL[id] = evs; return `<button type="button" data-cal="ics" data-id="${id}">${label}</button>`; };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cal]'); if (!b) return;
  const evs = CAL[b.dataset.id]; if (!evs) return;
  if (b.dataset.cal === 'ics') icsDownload(evs);
  log('calendar', { type: b.dataset.cal, count: evs.length });
});

/* ---------- 장소 ---------- */
// 카카오에서 받은 이름·좌표는 저장할 수 없어서, 사용자가 적은 글자와 장소 ID만 서버에 보냄(서버 _lib.js의 '장소'와 같은 모양)
// 검색한 장소: { name, word, id }, 현재 위치: { name, x, y }. 화면에서는 방금 찾은 x·y와 실제 이름(live)을 붙여 쓰고, 앱을 닫으면 사라짐
// name은 언제나 사용자가 적은 글자. 화면·메시지·캘린더에는 nameOf로 정식 이름을 보여 주고, 서버에는 name만 보낼 것(메시지는 forDB로 바꿔서 보냄)
const toSave = v => (v.id ? { name: v.name, word: v.word, id: v.id } : { name: v.name, x: v.x, y: v.y, gps: true }); // gps: 휴대폰으로 잰 위치라는 표시(서버는 저장하지 않고 확인만 함)
const samePlace = (a, b) => (a.id || b.id ? a.id === b.id : Math.abs(a.x - b.x) < 5e-5 && Math.abs(a.y - b.y) < 5e-5); // 좌표는 약 5m
const SPOTS = new Map(); // 이 화면을 켜 둔 동안만 기억(1시간). val: 찾은 결과 { x, y, live }
const GONE = new Map(); // 카카오에서 찾지 못한 장소. 10분 동안은 다시 묻지 않음
const spotKey = v => v.id + v.word;
const nameOf = v => { const s = v.id && v.name === v.word && SPOTS.get(spotKey(v)); return (v.id && v.name === v.word && (v.live || (s && s.val && s.val.live))) || v.name; };
const isGone = v => !!v && !!v.id && GONE.has(spotKey(v));
// 화면에 나온 장소의 정식 이름을 찾아서, 새로 알게 된 것이 있으면 다시 그림
async function learnNames(list, draw) {
  const know = v => isGone(v) || !!(SPOTS.get(spotKey(v)) || {}).val, need = list.filter(v => v && v.id && !know(v)); if (!need.length) return;
  await Promise.allSettled(need.map(locate));
  if (sess && need.some(know)) draw();
}
// 서버에 저장할 메시지: 정식 이름을 사용자가 적은 이름으로 바꿈. m.at: 메시지에 쓴 장소
function forDB({ at: p, ...m }) {
  const live = nameOf(p);
  return { ...m, text: live === p.name ? m.text : m.text.split(live).join(p.name), vars: { ...m.vars, place: p.name } };
}
async function locate(v) {
  if (v.x != null) return v;
  if (!v.id) throw new Error('장소를 다시 골라 주세요.');
  const key = spotKey(v), gone = GONE.get(key); let s = SPOTS.get(key);
  if (gone && Date.now() - gone.at < 600e3) throw gone.err;
  if (!s || Date.now() - s.at > 3600e3) {
    s = { at: Date.now(), val: s && s.val, got: api(`/api/search?id=${encodeURIComponent(v.id)}&word=${encodeURIComponent(v.word)}`) }; SPOTS.set(key, s);
    s.got.then(r => { s.val = r; GONE.delete(key); }, err => { if (SPOTS.get(key) === s) SPOTS.delete(key); if (err.status === 422) GONE.set(key, { at: Date.now(), err }); });
  }
  return Object.assign(v, await s.got);
}

/* ---------- 자주 쓰는 장소 ---------- */
// { id, label: 사용자가 붙인 이름('집'), place: { word, id } 또는 { x, y } }
let PLACES = [], PLACES_LOADED = false;
const PICKERS = []; // 저장한 장소가 바뀌면 '선택됨' 표시를 다시 그릴 장소 칸
async function loadPlaces(fresh) {
  if (!sess || (PLACES_LOADED && !fresh)) return;
  try { const { places } = await api('/api/search?saved=1'); if (!sess) return; PLACES = places; PLACES_LOADED = true; } catch (e) {}
  showPlaces();
}
const placeOf = v => PLACES.find(p => samePlace(p.place, v));
const placeText = p => (!p.place.id ? '내 위치로 저장' : p.place.word !== p.label ? p.place.word : '');
function showPlaces() {
  PICKERS.forEach(p => p.refresh());
  $('#pl-new').classList.toggle('hide', !PLACES_LOADED);
  $('#set-places').innerHTML = !PLACES_LOADED ? '<p class="err" style="margin:0">저장한 장소를 불러오지 못했어요. 닫았다가 다시 열어 주세요.</p>'
    : PLACES.map(p => `<div class="pl"><div><b>${esc(p.label)}</b> <span class="muted">${esc(placeText(p))}</span></div><button type="button" class="small" data-pe="${p.id}" aria-label="${esc(p.label)} 변경">변경</button><button type="button" class="small" data-pd="${p.id}" aria-label="${esc(p.label)} 삭제">삭제</button></div>`).join('') || '<p class="muted" style="margin:0">아직 저장한 장소가 없어요.</p>';
}

/* ---------- 장소 선택 ---------- */
// plain: 저장한 장소 목록과 저장 버튼을 보여 주지 않음(자주 쓰는 장소를 저장하는 창)
function picker(root, { withGeo, placeholder, plain: bare }) {
  root.innerHTML = `<div class="pick"><input type="search" placeholder="${placeholder}" enterkeyhint="search" autocomplete="off">${withGeo ? '<button type="button" class="geo">현재 위치</button>' : ''}</div><div class="sel"></div><ul class="res mine" aria-label="자주 쓰는 장소"></ul><ul class="res found"></ul>`;
  const inp = root.querySelector('input'), res = root.querySelector('.found'), sel = root.querySelector('.sel'), mine = root.querySelector('.mine');
  let timer, val = null, items = [], word = '', seq = 0; // word: 지금 보이는 결과를 찾은 검색어
  // seq: 장소를 고르거나 글자를 고친 뒤에 늦게 온 검색 결과를 버림
  const showSel = () => {
    const p = val && !bare && placeOf(val);
    const real = val && (val.live || (p ? placeText(p) : val.name));
    sel.innerHTML = !val ? '' : p ? `선택됨: <b>${esc(p.label)}</b>${real && real !== p.label ? ` (${esc(real)})` : ''}`
      : `선택됨: <b>${esc(real)}</b>${!bare && PLACES_LOADED ? ' <button type="button" class="keep">자주 쓰는 장소로 저장</button>' : ''}`;
  };
  const hideMine = () => { mine.innerHTML = ''; };
  const set = v => { seq++; clearTimeout(timer); val = v; showSel(); res.innerHTML = ''; hideMine();
    if (v && v.id && !v.live) locate(v).then(() => { if (val === v) showSel(); }, e => { if (val === v) sel.innerHTML = `<span class="err">${esc(e.message)}</span>`; }); // 실제 이름을 보여 주고, 없어진 장소면 알림
  };
  // 비어 있거나 이미 고른 칸을 누르면 모두, 글자를 적으면 맞는 장소만. 한 글자만 적어도 찾음
  function showMine() {
    if (bare) return;
    const key = val ? '' : jamo(plain(inp.value));
    mine.innerHTML = PLACES.filter(p => !key || matchAt(p.label, key) >= 0 || matchAt(p.place.word || '', key) >= 0)
      .map(p => `<li><button type="button" data-p="${p.id}"><b>${esc(p.label)}</b><span>${esc(placeText(p))}</span></button></li>`).join('');
  }
  async function search() {
    const q = inp.value.trim(), my = ++seq;
    if (q.length < 2) { res.innerHTML = ''; return; }
    let html;
    try {
      const r = (await api('/api/search?q=' + encodeURIComponent(q))).items;
      if (my !== seq) return;
      items = r; word = q;
      html = items.length
        ? items.map((p, i) => `<li><button type="button" data-i="${i}"><b>${esc(p.name)}</b><small>${esc(p.addr)}</small></button></li>`).join('')
        : mine.innerHTML ? '' : '<li class="muted">검색 결과가 없어요</li>';
    } catch (e) { html = `<li class="err">${esc(e.message)}</li>`; }
    if (my !== seq) return;
    res.innerHTML = html;
    // 다 적고도 결과가 없을 때만 남김(적는 중이거나 글자가 덜 만들어졌으면 제외). 검색어는 남기지 않음
    if (word === q && !items.length && !/[ㄱ-ㅎㅏ-ㅣ]$/.test(q)) setTimeout(() => { if (my === seq) log('search_none', {}); }, 2000);
  }
  res.onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { const p = items[+b.dataset.i], got = { x: p.x, y: p.y, live: p.name }; SPOTS.set(p.id + word, { at: Date.now(), val: got, got: Promise.resolve(got) }); GONE.delete(p.id + word); inp.value = word; set({ name: word, word, id: p.id, x: p.x, y: p.y, live: p.name }); } };
  mine.addEventListener('mousedown', e => e.preventDefault()); // 누르는 동안 입력칸과 키보드가 닫히지 않게
  mine.onclick = e => { const b = e.target.closest('[data-p]'), p = b && PLACES.find(x => x.id === b.dataset.p); if (p) { inp.value = p.label; set({ name: p.label, ...p.place }); } };
  sel.onclick = e => { if (e.target.closest('.keep') && val) openPlace({ place: val }); };
  inp.addEventListener('focus', async () => { showMine(); if (!bare && !PLACES_LOADED) { await loadPlaces(); if (document.activeElement === inp) showMine(); } });
  inp.addEventListener('click', showMine);
  inp.addEventListener('input', () => { seq++; val = null; sel.innerHTML = ''; showMine(); clearTimeout(timer); timer = setTimeout(search, 350); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); search(); }
    if (e.key === 'Escape' && mine.innerHTML) { e.preventDefault(); hideMine(); }
  });
  // 다른 곳을 누르거나 다른 칸으로 옮기면 저장한 장소 목록을 닫음. 누르는 도중에 닫으면 아래 버튼이 움직여 안 눌리므로 누른 다음에 닫음
  document.addEventListener('click', e => { if (!root.contains(e.target)) hideMine(); });
  root.addEventListener('keydown', e => { if (e.key === 'Tab') setTimeout(() => { if (!root.contains(document.activeElement)) hideMine(); }); });
  if (withGeo) root.querySelector('.geo').onclick = async () => {
    hideMine(); sel.textContent = '위치 확인 중…';
    try { const p = await geo(); inp.value = '현재 위치'; set(p); }
    catch (e) { sel.innerHTML = '<span class="err">위치를 가져오지 못했어요. 주소나 장소 이름으로 검색해 주세요.</span>'; }
  };
  if (!bare) PICKERS.push({ refresh: () => { if (val) showSel(); } });
  return { get: () => val, typed: () => !val && !!inp.value.trim(), set: v => { inp.value = v ? v.name : ''; set(v); } };
}

/* ---------- 자주 쓰는 장소 저장·변경 창 ---------- */
const plDlg = $('#pl'), plPick = picker($('#pl-pick'), { withGeo: true, placeholder: '예: 아파트, 건물 이름', plain: true });
const PL = { id: null, place: null, asked: '' }; // id: 변경하는 장소, place: 장소 칸에서 고른 장소(설정에서 열면 창 안에서 고름), asked: 바꿀지 이미 물어본 내용
const plMsg = (t, err) => { $('#pl-msg').className = err ? 'err' : 'muted'; $('#pl-msg').textContent = t; };
const plReset = () => { PL.asked = ''; $('#pl-yes').textContent = '저장'; plMsg(''); };
function openPlace({ place = null, edit = null }) {
  PL.id = edit ? edit.id : null; PL.place = place; plReset(); $('#pl-yes').disabled = false;
  $('#pl-title').textContent = edit ? '장소 변경' : '자주 쓰는 장소로 저장';
  $('#pl-place').innerHTML = place ? `<b>${esc(place.live || place.name)}</b>` : edit ? '<span class="muted">이미 등록한 일정과 경로의 장소는 바뀌지 않아요.</span>' : '';
  $('#pl-pick-wrap').classList.toggle('hide', !!place);
  $('#pl-label').value = edit ? edit.label : ''; plPick.set(edit ? { name: edit.place.word || '저장한 위치', ...edit.place } : null);
  plDlg.showModal(); plDlg.scrollTop = 0;
}
for (const ev of ['input', 'click']) $('#pl-pick').addEventListener(ev, () => { if (PL.asked) plReset(); });
$('#pl-label').addEventListener('input', plReset);
$('#pl-no').onclick = () => plDlg.close();
$('#pl-form').onsubmit = async e => {
  e.preventDefault(); if ($('#pl-yes').disabled) return;
  const label = cleanName($('#pl-label').value).slice(0, 20), v = PL.place || plPick.get(), id = PL.id;
  if (!label) return plMsg('이름을 적어 주세요.', true);
  if (!v) return plMsg('장소를 검색해서 목록에서 골라 주세요.', true);
  const key = JSON.stringify([label, toSave(v)]);
  $('#pl-yes').disabled = true; plMsg('저장하는 중…');
  try {
    const { exists } = await api('/api/search', { ...(id ? { id } : { sure: PL.asked === key }), label, place: toSave(v) }, id ? 'PATCH' : 'POST');
    if (exists) { PL.asked = key; $('#pl-yes').textContent = '바꾸기'; plMsg(`'${label}' 이름으로 저장한 장소가 이미 있어요${placeText(exists) ? `(${placeText(exists)})` : ''}. 이 장소로 바꿀까요?`); }
    else { plDlg.close(); toast(`'${label}' 장소를 저장했어요`); log('place_save', {}); await loadPlaces(true); }
  } catch (err) { plMsg(err.message, true); }
  $('#pl-yes').disabled = false;
};
$('#pl-new').onclick = () => openPlace({});
$('#set-places').onclick = async e => {
  const b = e.target.closest('button'), p = b && PLACES.find(x => x.id === (b.dataset.pe || b.dataset.pd)); if (!p) return;
  if (b.dataset.pe) return openPlace({ edit: p });
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 삭제'; b.removeAttribute('aria-label'); return; }
  b.disabled = true;
  try { await api('/api/search?id=' + p.id, null, 'DELETE'); toast(`'${p.label}' 장소를 지웠어요`); await loadPlaces(true); }
  catch (err) { toast(err.message); b.disabled = false; }
};

/* ---------- 카카오맵 길찾기 링크 ---------- */
// 공식 링크 형식: /link/by/car/이름,위도,경도/이름,위도,경도 (y가 위도, x가 경도). 쉼표와 슬래시는 구분 기호라서 이름에서 뺌
const kmapPt = (p, fallback) => `${encodeURIComponent(String(nameOf(p) || '').replace(/[,/\\]+/g, ' ').trim() || fallback)},${p.y},${p.x}`;
const KMAP_BY = { car: 'car', transit: 'traffic', walk: 'walk', bike: 'bicycle' };
const kmapHref = (o, d, mode) => `https://map.kakao.com/link/by/${KMAP_BY[mode] || 'car'}/${kmapPt(o, '출발지')}/${kmapPt(d, '도착지')}`;
// id: 이용 기록에 남길 약속 번호(없으면 빈칸)
const kmapBtn = (o, d, mode, id, label = '카카오맵에서 경로 보기') => `<a class="btn" data-map="${id || ''}" role="link" tabindex="0" target="_blank" rel="noopener noreferrer" ${o.x != null && d.x != null ? `href="${esc(kmapHref(o, d, mode))}"` : `data-km="${esc(JSON.stringify([toSave(o), toSave(d), mode]))}"`}>${label}</a>`;
// 저장한 장소는 좌표가 없으므로, 화면을 그린 뒤 좌표를 찾아 링크를 채움
function fillMaps(root) {
  for (const a of root.querySelectorAll('[data-km]')) {
    const [o, d, mode] = JSON.parse(a.dataset.km);
    Promise.all([locate(o), locate(d)]).then(() => { a.href = kmapHref(o, d, mode); }, e => { a.dataset.err = e.message; });
  }
}
document.addEventListener('click', e => { const a = e.target.closest('a[data-map][href]'); if (a) log('map_open', { id: a.dataset.map || null, from: 'app' }); });
document.addEventListener('click', e => { const a = e.target.closest('[data-km]:not([href])'); if (a) toast(a.dataset.err || '장소를 찾는 중이에요. 잠시 뒤 다시 눌러 주세요.'); });
const KROUTE = '<span class="tiny">카카오 추천 경로 기준</span>';
const KDIFF = '<p class="tiny">카카오맵은 여는 시점을 기준으로 다시 계산해서 경로와 시간이 조금 다를 수 있어요.</p>';

/* ---------- 화면 전환 ---------- */
const VIEWS = ['late', 'plan', 'routine'];
function route() {
  const loggedIn = !!sess;
  $('#v-auth').classList.toggle('hide', loggedIn);
  $('#nav').classList.toggle('hide', !loggedIn);
  $('#who').classList.toggle('hide', !loggedIn);
  $('#set-open').classList.toggle('hide', !loggedIn); $('#rem-open').classList.toggle('hide', !loggedIn); showBell();
  if (!loggedIn && setDlg.open) setDlg.close();
  const v = location.hash.slice(1);
  const view = VIEWS.includes(v) ? v : 'late';
  for (const [d, v] of [[ttDlg, 'plan'], [edDlg, 'plan'], [adDlg, 'plan'], [bdDlg, 'routine'], [ldDlg, 'plan']]) if (d.open && (!loggedIn || view !== v)) d.close();
  if (ctDlg.open) ctDlg.close();
  if (plDlg.open) plDlg.close();
  if (rdDlg.open) rdDlg.close();
  for (const x of VIEWS) {
    $('#v-' + x).classList.toggle('hide', !loggedIn || x !== view);
    const t = $('#t-' + x); t.removeAttribute('aria-current'); if (x === view) t.setAttribute('aria-current', 'page');
  }
  showPush();
  if (!loggedIn) return;
  $('#who-email').textContent = sess.user && sess.user.email ? sess.user.email : '';
  loadPlaces();
  if (view !== 'late') { pushState(); loadAll(); }
}
addEventListener('hashchange', route);

/* ---------- 로그인 화면 ---------- */
async function doAuth(action) {
  const msg = $('#au-msg'), email = $('#au-email').value.trim(), password = $('#au-pw').value;
  msg.className = 'muted'; msg.textContent = action === 'signup' ? '가입하는 중…' : '로그인하는 중…';
  try {
    const r = await raw('/api/auth', { action, email, password, ...(action === 'signup' ? { consent: true } : {}) });
    if (r.confirm) { msg.textContent = '가입 확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인해 주세요.'; return; }
    sess = r; store.set('sess', sess); msg.textContent = '';
    await api('/api/routes', { action: 'claim', device }, 'PUT').catch(() => {});
    log(action, action === 'signup' ? { os: OS, app: isApp() } : {});
    TONES_LOADED = false; loadTones();
    route(); pushState(); // 알림을 켜 둔 채 로그아웃했던 기기면 다시 받게 함
    firstGuide();
    appOpened();
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
}
$('#auth-form').addEventListener('submit', e => { e.preventDefault(); doAuth('login'); });
$('#au-signup').onclick = () => { if (!$('#auth-form').reportValidity()) return; askConsent(false); };
function logout() { sess = null; SPOTS.clear(); GONE.clear(); PLACES = []; PLACES_LOADED = false; showPlaces(); pushOn = null; TONES = []; CONTACTS = []; TONES_LOADED = false; Object.assign(A, { tone: null, pick: null, who: null }); Object.assign(AL, { buffer: 10, threshold: 10, reminders: [], loaded: false }); A.last = null; $('#a-out').classList.add('hide'); store.set('sess', null); route(); }
// 로그아웃 버튼을 누르면 이 기기의 알림도 멈춤(로그인이 만료돼 저절로 로그아웃된 때는 그대로). 다시 로그인하면 pushState가 다시 등록함
$('#logout').onclick = async e => {
  const b = e.currentTarget; b.disabled = true; b.textContent = '로그아웃 중…';
  try {
    const s = await mySub();
    if (s) { // 서버에서 지우지 못하면(연결 끊김 등) 브라우저의 구독을 없애서라도 멈춤
      const done = await Promise.race([stopPush('logout').then(() => true, () => false), new Promise(ok => setTimeout(ok, 5000))]);
      if (!done) await s.unsubscribe();
    }
  } catch (err) {}
  b.disabled = false; b.textContent = '로그아웃';
  if (sess) logout();
};

/* ---------- 말투 ---------- */
const BUILTIN = [
  ['polite', '정중하게', '{이름}님, 죄송해요. 길이 막혀서 약속 시간보다 {분}분 정도 늦을 것 같아요. {도착}쯤 {장소}에 도착할 예정이에요. 조금만 기다려 주세요.'],
  ['friend', '친구에게', '{이름} 미안해 ㅠㅠ 차가 막혀서 {분}분 정도 늦을 것 같아! {도착}쯤 {장소} 도착해. 먼저 들어가 있어~'],
  ['short', '짧게', '{분}분 정도 늦어요. {도착}쯤 도착해요.']
];
let TONES = [], CONTACTS = [], TONES_LOADED = false; // CONTACTS: 저장한 이름과 마지막으로 쓴 말투(최근에 쓴 순서)
async function loadTones() {
  if (!sess || TONES_LOADED) return;
  try { const r = await api('/api/tones'); TONES = r.tones; CONTACTS = r.contacts; TONES_LOADED = true; A.who = null; } catch (e) {}
}
const reloadTones = () => { TONES_LOADED = false; return loadTones(); };
const cleanName = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 30); // 서버 tones.js와 같은 규칙
const contactOf = name => CONTACTS.find(c => c.name === name);
const nim = name => /님$/.test(name) ? name : name + '님'; // '팀장님'이 '팀장님님'이 되지 않게
// 이름을 안 적었으면 부르는 말('{이름}님, ')을 뺌
const noName = tpl => tpl.replace(/^[ \t]*\{이름\}(?:님)?[,!~.]*[ \t]*/gm, '').replace(/[ \t]*\{이름\}(?:님)?,?/g, '');
const fill = (tpl, v) => (v.name ? tpl : noName(tpl)).split('{이름}님').join(nim(v.name)).split('{이름}').join(v.name).split('{장소}').join(v.place).split('{분}').join(String(v.late)).split('{도착}').join(v.eta).split('{이동}').join(String(v.dur)).split('{약속}').join(v.appt);
function toneList(contact, car = byCar()) {
  const mine = TONES.filter(t => contact && t.contact_name === contact);
  const global = TONES.filter(t => !t.contact_name);
  const base = car ? BUILTIN : BUILTIN.map(([k, l, t]) => [k, l, t.replace(/(길이|차가) 막혀서/, '이동이 늦어져서')]);
  return [...mine.map(t => ['t:' + t.id, t.label, t.template]), ...base, ['custom', '직접 작성', ''], ...global.map(t => ['t:' + t.id, t.label, t.template])];
}

/* ---------- 만날 사람 이름 자동완성 ---------- */
// 한글은 자모로 풀어서 비교. '김미'까지만 쳐도 '김민지'가 계속 보이고, '민지'로도 '김민지'를 찾음
const LEAD = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const VOWEL = 'ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ'.split(' ');
const TAIL = ['', ...'ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ'.split(' ')];
const jamo = s => [...s].map(c => { const n = c.charCodeAt(0) - 0xac00; return n < 0 || n > 11171 ? c : LEAD[Math.floor(n / 588)] + VOWEL[Math.floor(n % 588 / 28)] + TAIL[n % 28]; }).join('');
const plain = s => cleanName(s).replace(/ /g, '').toLowerCase();
// 이름의 몇 번째 글자부터 맞는지(앞에서 맞을수록 위에 보여 줌). 없으면 -1
const matchAt = (name, key) => [...plain(name)].findIndex((c, i, a) => jamo(a.slice(i).join('')).startsWith(key));
function suggest(inp) {
  const box = document.createElement('ul'); box.className = 'res'; box.setAttribute('aria-label', '저장한 이름'); inp.after(box);
  const close = () => { box.innerHTML = ''; };
  const show = () => {
    const key = jamo(plain(inp.value));
    const list = key ? CONTACTS.map(c => [matchAt(c.name, key), c]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).slice(0, 5) : [];
    box.innerHTML = list.map(([, c]) => `<li class="nm"><button type="button" data-pick="${c.id}">${esc(c.name)}</button><button type="button" class="x" data-x="${c.id}" aria-label="저장한 이름 ${esc(c.name)} 지우기">×</button></li>`).join('');
  };
  inp.addEventListener('focus', () => loadTones());
  inp.addEventListener('input', show);
  inp.addEventListener('keydown', e => { if (e.key === 'Escape' && box.innerHTML) { e.preventDefault(); close(); } });
  box.addEventListener('mousedown', e => e.preventDefault()); // 누르는 동안 입력칸과 키보드가 닫히지 않게
  box.onclick = async e => {
    const b = e.target.closest('button'), c = b && CONTACTS.find(x => x.id === (b.dataset.pick || b.dataset.x)); if (!c) return;
    if (b.dataset.pick) { inp.value = c.name; inp.dispatchEvent(new Event('input')); close(); return; }
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 삭제'; b.removeAttribute('aria-label'); return; }
    b.disabled = true;
    try { await api('/api/tones?contact=' + c.id, null, 'DELETE'); await reloadTones(); toast(`'${c.name}' 이름과 말투 기억을 지웠어요`); if (A.last && !A.edited) renderA(); if (ldDlg.open && !D.edited) renderDMsg(); }
    catch (err) { toast(err.message); }
    show();
  };
  for (const ev of ['pointerdown', 'focusin']) document.addEventListener(ev, e => { if (e.target !== inp && !box.contains(e.target)) close(); });
}
for (const id of ['#a-name', '#p-contact', '#e-contact', '#d-name']) suggest($(id));

/* ---------- A: 지금 약속 ---------- */
const aDest = picker($('#a-dest'), { placeholder: '예: 강남역, 카페 이름' });
const aOrigin = picker($('#a-origin'), { withGeo: true, placeholder: '비워 두면 현재 위치' });
// draft: '직접 작성'에 적던 글(다른 말투를 눌러 봐도 이번 확인 동안 남김), pick: 직접 누른 말투, who: 말투를 맞춰 둔 사람(바뀌면 다시 고름), asked: 이번 확인에서 저장할지 이미 물어본 이름
const A = { tone: null, pick: null, who: null, asked: null, draft: '', last: null, edited: false, mode: 'car' };
const showAMode = () => chips($('#a-mode'), MODES, v => v === A.mode, v => { A.mode = v; });
showAMode();
const byCar = () => !A.last || A.last.mode === 'car';
{ const t = new Date(Date.now() + 40 * 60e3); t.setMinutes(Math.ceil(t.getMinutes() / 10) * 10, 0, 0); $('#a-time').value = hm(t); }

function apptDate() {
  const [h, m] = ($('#a-time').value || '00:00').split(':').map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d - Date.now() < -6 * 3600e3) d.setDate(d.getDate() + 1);
  return d;
}
async function checkA() {
  const out = $('#a-out'); out.classList.remove('hide');
  const d = aDest.get();
  if (!d) { out.innerHTML = '<p class="err">약속 장소를 검색해서 목록에서 골라 주세요.</p>'; return; }
  if (aOrigin.typed()) { out.innerHTML = '<p class="err">출발지를 목록에서 골라 주세요. 현재 위치에서 출발하면 출발지 칸을 비워 주세요.</p>'; return; }
  let o = aOrigin.get(); const { mode } = A;
  out.innerHTML = '<p class="muted">경로 확인 중…</p>';
  if (!o || o.geo) {
    try { o = await geo(); aOrigin.set(o); }
    catch (e) { if (!o) { out.innerHTML = '<p class="err">현재 위치를 쓸 수 없어요. 출발지를 검색해서 골라 주세요.</p>'; return; } }
  }
  try {
    await Promise.all([locate(o), locate(d)]);
    const r = await api(`/api/eta?ox=${o.x}&oy=${o.y}&dx=${d.x}&dy=${d.y}&mode=${mode}`);
    const now = new Date(), dur = Math.round(r.sec / 60), eta = new Date(now.getTime() + r.sec * 1000), appt = apptDate();
    const late = Math.ceil((eta - appt) / 60e3);
    A.last = { mode, dur, eta, appt, late, origin: o, dest: d, at: now, options: r.options || [] }; A.edited = false; A.asked = null; A.draft = '';
    log('check', { late: late > 0, appt: hm(appt) });
    const [, fresh] = await Promise.all([loadTones(), loadAlerts(true)]);
    const old = findReminder();
    // 예약해 둔 약속의 소요시간이 바뀌었으면 예약도 맞춤. 출발 알림을 이미 보냈으면 두 번 보내지 않게 그대로 둠
    if (fresh && old && !old.told && old.min !== minA() && latestA() > Date.now()) await reserve().catch(() => {});
    renderA();
  } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
function vars() { const L = A.last; return { name: cleanName($('#a-name').value), place: nameOf(L.dest), late: L.late, eta: ko(L.eta), dur: L.dur, appt: ko(L.appt) }; }
const latestA = () => new Date(A.last.appt - A.last.dur * 60e3); // 늦어도 출발해야 하는 시각
const minA = () => Math.max(1, A.last.dur);
const sameAppt = () => AL.reminders.find(x => x.appt === +A.last.appt && x.appt > Date.now()); // 같은 시각의 예약은 하나만 둠
const findReminder = () => { const x = sameAppt(); return x && x.mode === A.last.mode && samePlace(x.dest, A.last.dest) ? x : undefined; };
async function reserve() {
  const L = A.last;
  const { reminder } = await api('/api/alerts', { origin: toSave(L.origin), dest: toSave(L.dest), mode: L.mode, appt: +L.appt, min: minA() });
  AL.reminders = AL.reminders.filter(x => x.appt !== reminder.appt).concat(reminder); showBell();
}
async function unreserve(id) {
  await api('/api/alerts?id=' + id, null, 'DELETE');
  AL.reminders = AL.reminders.filter(x => x.id !== id); showBell();
}
// 알림 시각은 '일정'과 같음(서버 cron.js): 도보·자전거는 추천 출발 5분 전, 자동차·대중교통은 15분 전 무렵
const alertTime = (mode, p) => (isFixed(mode) ? p.alertAt : new Date(p.from - 15 * 60e3));
function reminderHTML() {
  const L = A.last, fixed = isFixed(L.mode), alertOf = p => alertTime(L.mode, p);
  const say = (t, sub) => `<p style="margin:12px 0 0"><b class="good">${t}</b></p>${sub ? `<p class="muted" style="margin:4px 0 0">${sub}</p>` : ''}`;
  const off = '<div class="row"><button type="button" class="ghost" data-remind="off">알림 취소</button></div>';
  const AGAIN = '그 뒤 길이 막혀서 늦을 것 같으면 한 번 더 알려 드려요.';
  const rem = findReminder();
  if (rem && rem.told) return say('출발 알림을 보냈어요', fixed ? '' : '길이 막혀서 늦을 것 같으면 한 번 더 알려 드려요.') + (fixed ? '' : off);
  if (rem) {
    const t = alertOf(departPlan(rem.appt - rem.min * 60e3));
    return say(t <= Date.now() ? '곧 출발 알림을 보내 드려요' : `${ko(t)}${fixed ? '에' : '쯤'} 출발 알림을 보내 드려요`, fixed ? '' : `출발 무렵 이동 시간을 다시 확인해서 알려 드려요. ${AGAIN}`) + off;
  }
  const p = departPlan(latestA()), t = alertOf(p), other = sameAppt();
  if (p.alertAt <= Date.now()) return '<p class="muted" style="margin:12px 0 0">출발할 시간이 가까워서 알림은 따로 보내지 않아요. 지금 준비해 주세요.</p>';
  const note = [
    fixed ? '' : t <= Date.now() ? `추천 출발 시각이 얼마 남지 않아서, 누르면 1~2분 안에 알림이 와요. ${AGAIN}` : `출발 무렵 이동 시간을 다시 확인해서 알려 드려요. ${AGAIN}`,
    other ? `같은 시각에 '${esc(nameOf(other.dest))}'까지 ${by(other.mode)} 가는 알림이 예약돼 있어요. 누르면 이 알림으로 바뀌어요.` : ''
  ].filter(Boolean).join('<br>');
  return `<div class="row"><button type="button" class="pri" data-remind="on">${t <= Date.now() ? '' : ko(t) + (fixed ? '에 ' : '쯤 ')}출발 알림 받기</button></div>${note ? `<p class="muted" style="margin:8px 0 0">${note}</p>` : ''}`;
}
$('#a-out').addEventListener('click', async e => {
  const b = e.target.closest('[data-remind]'); if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.remind === 'on') { await enablePush(); await reserve(); toast('출발 알림을 예약했어요. 오른쪽 위 종 모양 버튼에서 볼 수 있어요', 4000); pushState(); }
    else {
      const rem = findReminder();
      if (rem) await unreserve(rem.id);
      toast('출발 알림을 취소했어요');
    }
    renderA();
  } catch (err) { b.disabled = false; toast(err.message); }
});
/* 예약한 알림 창(오른쪽 위 종 버튼) */
const rdDlg = $('#rd');
const booked = () => AL.reminders.filter(x => x.appt > Date.now()).sort((a, b) => a.appt - b.appt);
function showBell() {
  const n = booked().length;
  $('#rem-n').textContent = n; $('#rem-n').classList.toggle('hide', !n);
  $('#rem-open').setAttribute('aria-label', n ? `예약한 알림 ${n}개` : '예약한 알림');
}
function bookedText(r) {
  if (r.told) return '<span class="good">출발 알림을 보냈어요</span>';
  const latest = r.appt - r.min * 60e3, t = alertTime(r.mode, departPlan(latest));
  return latest <= Date.now() ? '출발할 시각이 지났어요' : t <= Date.now() ? '곧 출발 알림을 보내 드려요' : `${ko(t)}${isFixed(r.mode) ? '에' : '쯤'} 출발 알림`;
}
function renderBooked() {
  const day = r => { const d = new Date(r.appt + 9 * 3600e3).toISOString().slice(0, 10), t = kstToday(); return d === t ? '오늘' : d === addDays(t, 1) ? '내일' : shortDay(d); };
  $('#rd-list').innerHTML = (pushOn === false ? '<p class="err" style="margin:0 0 8px">이 기기의 알림이 꺼져 있어요. 설정(톱니바퀴)에서 켜야 이 기기로 알림이 와요.</p>' : '')
    + (booked().map(r => `<div class="rm"><div><b>${esc(nameOf(r.dest))}</b> · ${day(r)} ${ko(new Date(r.appt))} 약속<p class="muted">${MODES.find(m => m[0] === r.mode)[1]} · ${bookedText(r)}</p></div><button type="button" class="small" data-off="${r.id}" aria-label="${esc(nameOf(r.dest))} 알림 취소">취소</button></div>`).join('')
    || (AL.loaded ? '<p class="muted" style="margin:0">예약한 알림이 없어요.</p>' : '<p class="muted" style="margin:0">불러오는 중…</p>'));
  learnNames(booked().map(r => r.dest), () => { if (rdDlg.open && !rdDlg.querySelector('[data-sure]')) renderBooked(); });
}
// 서버가 그사이 알림을 보냈을 수 있어서 열 때마다, 열어 둔 동안은 1분마다 다시 받음. 취소를 누르는 중이면 그대로 둠
async function loadBooked() {
  const got = await loadAlerts(true);
  if (!rdDlg.open || rdDlg.querySelector('[data-sure]')) return;
  if (got || AL.loaded) renderBooked(); else $('#rd-list').innerHTML = '';
  $('#rd-msg').textContent = got ? '' : '최신 내용을 불러오지 못했어요. 닫았다가 다시 열어 주세요.';
}
$('#rem-open').onclick = () => { rdDlg.showModal(); rdDlg.scrollTop = 0; $('#rd-msg').textContent = ''; renderBooked(); loadBooked(); pushState().then(() => { if (rdDlg.open && !rdDlg.querySelector('[data-sure]')) renderBooked(); }); };
$('#rd-close').onclick = () => rdDlg.close();
rdDlg.addEventListener('click', e => { if (e.target === rdDlg) rdDlg.close(); });
$('#rd-list').onclick = async e => {
  const b = e.target.closest('[data-off]'); if (!b) return;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 취소'; b.removeAttribute('aria-label'); return; }
  b.disabled = true;
  try { await unreserve(b.dataset.off); toast('출발 알림을 취소했어요'); if (A.last && A.last.late <= 0) renderA(); renderBooked(); }
  catch (err) { toast(err.message); b.disabled = false; }
};
function renderA() {
  const L = A.last; if (!L) return;
  const contact = cleanName($('#a-name').value);
  const v = vars();
  let h = `<p class="muted">${esc(v.place)} · ${ko(L.appt)} 약속</p>
    <div class="big ${L.late > 0 ? 'late' : 'good'}">${L.late > 0 ? `약 ${L.late}분 늦어요` : L.late === 0 ? '딱 맞게 도착해요' : `${-L.late}분 여유 있어요`}</div>
    <p class="muted">지금 출발하면 ${ko(L.eta)} 도착 · ${by(L.mode)} ${L.dur}분 (${ko(L.at)} 기준)<br>${L.mode === 'transit' ? '<span class="tiny">카카오 최소 시간 경로 기준</span>' : KROUTE}</p>
    ${nightHTML(L.mode, [L.at, L.eta], ...(L.late > 0 ? [] : [[departPlan(latestA()).from, L.appt]]))}
    ${optionsHTML(L.options)}
    <div class="row">${kmapBtn(L.origin, L.dest, L.mode, (findReminder() || {}).id)}</div>${KDIFF}`;
  const leave = L.late > 0 ? L.at : latestA();
  if (L.late > 0) {
    const list = toneList(contact), known = contactOf(contact), has = k => list.some(t => t[0] === k);
    // 사람이 바뀌면 그 사람에게 마지막으로 쓴 말투 → 직접 누른 말투 → 맨 앞 말투 순서로 고름
    if (A.who !== contact || !has(A.tone)) A.tone = known && has(known.tone) ? known.tone : has(A.pick) ? A.pick : list[0][0];
    A.who = contact;
    const custom = A.tone === 'custom', text = custom ? A.draft : fill(list.find(t => t[0] === A.tone)[2], v);
    if (custom) A.edited = !!A.draft;
    h += `<div class="box"><b>상대에게 미리 알리기</b>
      <div class="chips" id="a-tone" style="margin-top:10px"></div>
      <textarea id="a-text" aria-label="보낼 메시지" style="margin-top:10px"${custom ? ' placeholder="보낼 메시지를 편하게 적어 주세요"' : ''}>${esc(text)}</textarea>
      ${sendRow('late')}
      <div class="inline"><input type="text" id="a-tlabel" placeholder="이 문장을 말투로 저장 (예: 회사용)" maxlength="20"><button id="a-tsave" type="button">저장</button></div>
      <p class="muted" style="font-size:13px;margin:6px 0 0">${known ? `'${esc(contact)}'에게 마지막으로 쓴 말투를 기억해요. 문장을 고쳐서 보내면 고친 문장도 기억해요.` : contact ? `보낸 뒤 이름을 저장하면 다음에 '${esc(contact)}'에게 보낼 때 이 말투로 준비해 드려요.` : '만날 사람 이름을 넣고 저장하면 그 사람에게 쓴 말투를 기억해요.'}</p></div>`;
  } else {
    h += `<div class="box">${departHTML(leave, ko)}${reminderHTML()}</div>`;
  }
  const ev = calEvent({ name: `${contact || v.place} 약속`, appt: L.appt, leave, arrive: L.late > 0 ? L.eta : L.appt, from: nameOf(L.origin), place: v.place, dur: L.dur, mode: L.mode });
  h += `<div class="box"><b>약속을 캘린더에 추가</b><div class="row">${gcalBtn('a', ev)}${icsBtn('a', [ev], '다른 캘린더(.ics)')}</div></div>`;
  h += '<button class="ghost full" id="a-again">다시 확인</button>';
  $('#a-out').innerHTML = h;
  $('#a-again').onclick = checkA;
  if (L.late <= 0) return;
  chips($('#a-tone'), toneList(contact).map(t => [t[0], t[1]]), x => x === A.tone, x => { A.tone = A.pick = x; A.edited = false; renderA(); });
  const ta = $('#a-text');
  ta.oninput = () => { A.edited = true; if (A.tone === 'custom') A.draft = ta.value; };
  $('#a-tsave').onclick = async () => {
    const label = $('#a-tlabel').value.trim(); if (!label) { toast('말투 이름을 적어 주세요'); return; }
    if (!ta.value.trim()) { toast('메시지를 먼저 적어 주세요'); ta.focus(); return; }
    const text = ta.value;
    try { const r = await api('/api/tones', { action: 'save', label, ...forDB({ at: A.last.dest, text, vars: vars() }) }); await reloadTones(); A.who = cleanName($('#a-name').value); A.tone = A.pick = 't:' + r.tone.id; keepText(text); toast(`'${label}' 말투를 저장했어요`); } catch (e) { toast(e.message); }
  };
}
$('#a-out').addEventListener('click', e => {
  const b = e.target.closest('[data-send][data-for="late"]'); if (!b) return;
  if (!$('#a-text').value.trim()) { e.preventDefault(); toast('메시지를 먼저 적어 주세요'); $('#a-text').focus(); return; }
  if (b.dataset.send !== 'sms') e.preventDefault();
  const m = { contact: cleanName($('#a-name').value), tone: A.tone, text: $('#a-text').value, edited: A.edited, vars: vars(), at: A.last.dest };
  doSend(b, m.text, async via => {
    log('send', { id: (sameAppt() || {}).id || null, via, tone: m.tone, edited: m.edited });
    await loadTones();
    if (m.contact && TONES_LOADED && !contactOf(m.contact) && A.asked !== m.contact) { A.asked = m.contact; askContact(m, showRemembered); }
    try {
      const r = await api('/api/tones', { action: 'sent', ...forDB(m), via });
      if (r.saved) await showRemembered(m);
      if (r.remembered) toast(`'${r.remembered}'를 기억했어요`);
    } catch (err) {}
  });
});
// 말투를 저장한 뒤 화면을 새로 그려도 방금 쓴 글은 그대로 둠(저장된 틀로 채우면 '20분쯤'이 '23분쯤'으로 바뀌므로)
function keepText(text) { A.edited = false; A.draft = ''; renderA(); $('#a-text').value = text; }
// 기억한 말투를 화면에도 표시. 그사이 이름이나 문장을 바꿨으면 그대로 둠
async function showRemembered(m) {
  await reloadTones();
  const ta = $('#a-text');
  if (TONES_LOADED && ta && ta.value === m.text && cleanName($('#a-name').value) === m.contact) { keepText(m.text); }
}
/* 새 이름 저장 창: 저장하지 않은 이름으로 메시지를 보냈을 때. 취소하면 다음 확인 때 다시 물어봄 */
const ctDlg = $('#ct');
let ctMsg = null, ctDone = null; // ctDone: 저장한 뒤 메시지 화면에 말투를 표시하는 함수
function askContact(m, done) {
  ctMsg = m; ctDone = done;
  $('#ct-title').textContent = `'${m.contact}' 이름을 저장할까요?`; $('#ct-msg').textContent = '';
  if (!ctDlg.open) ctDlg.showModal();
}
$('#ct-no').onclick = () => ctDlg.close();
$('#ct-yes').onclick = async () => {
  const m = ctMsg, done = ctDone; $('#ct-yes').disabled = true; $('#ct-msg').textContent = '';
  try {
    await api('/api/tones', { action: 'contact', ...forDB(m) });
    ctDlg.close(); toast(`'${m.contact}' 이름과 말투를 저장했어요`);
    await done(m);
  } catch (err) { $('#ct-msg').textContent = err.message; }
  $('#ct-yes').disabled = false;
};
$('#a-check').onclick = checkA;
$('#a-name').addEventListener('input', () => { if (A.last && !A.edited) renderA(); });
function openLate({ dest, time, name, mode }) {
  A.mode = mode || 'car'; showAMode();
  aDest.set(dest); $('#a-time').value = time; if (name !== undefined) $('#a-name').value = name || '';
  location.hash = 'late'; checkA();
}
// '지금 약속' 알림을 눌러 열었을 때: 예약한 약속을 채우고 지금 시간을 바로 보여 줌
async function openReminder(id) {
  await loadAlerts(true);
  const r = AL.reminders.find(x => x.id === id); if (!r) return;
  aOrigin.set(r.origin);
  openLate({ dest: r.dest, time: hm(new Date(r.appt)), mode: r.mode });
}

/* ---------- 알림 ---------- */
function b64ToU8(b64) { const p = '='.repeat((4 - b64.length % 4) % 4); const r = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); }
// 알림 권한을 받고 이 기기를 등록. 버튼을 눌렀을 때만 불러야 함(브라우저 규칙)
async function enablePush() {
  try { await turnOn(); } catch (e) { pushFail(e.why || 'error'); throw e; }
}
// 알림을 켜지 못한 이유(이유마다 하루 한 번만 남김). ios: 홈 화면에 추가해야 함, none: 지원하지 않는 브라우저, denied: 권한 거부, closed: 고르지 않고 닫음
const pushFail = why => logDaily('push_fail:' + why, 'push_fail', { why, os: OS, app: isApp() });
async function turnOn() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    throw Object.assign(new Error(isIOS ? "아이폰은 홈 화면에 추가한 앱에서만 알림이 와요. '일정' 탭의 안내를 봐 주세요" : '이 브라우저에서는 알림을 쓸 수 없어요'), { why: isIOS && !isApp() ? 'ios' : 'none' });
  const ask = await Notification.requestPermission();
  if (ask !== 'granted') throw Object.assign(new Error('알림이 허용되지 않았어요. 휴대폰이나 브라우저 설정에서 허용해 주세요'), { why: ask === 'denied' ? 'denied' : 'closed' });
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  let s = await reg.pushManager.getSubscription();
  if (!s) {
    const { vapid } = await api('/api/config');
    if (!vapid) throw new Error('서버에 알림 키가 설정되지 않았어요');
    s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid) });
  }
  await api('/api/subscribe', { device, sub: s.toJSON(), os: OS, app: isApp() });
  store.set('pushOff', null);
}
// 이 브라우저의 알림 구독. 없으면 null
async function mySub() {
  const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
  return (reg && reg.pushManager && await reg.pushManager.getSubscription()) || null;
}
// 서버에서 이 기기만 지움. 등록하는 요청이 남아 있으면 끝난 뒤에 지워야 다시 켜지지 않음
let joining = Promise.resolve();
async function stopPush(how) { await joining; await api(`/api/subscribe?device=${device}&how=${how}`, null, 'DELETE'); }
async function disablePush() {
  await stopPush('user');
  store.set('pushOff', true); // 구독을 없애지 못했더라도 앱을 다시 열 때 저절로 켜지지 않게
  try { const s = await mySub(); if (s) await s.unsubscribe(); } catch (e) {}
}
// 탭 맨 위의 알림 카드는 알림을 켜기 전에만 '일정'과 '자주 가는 길'에 보임. 켠 뒤의 상태와 테스트 버튼은 설정 창에 있음
let pushOn = null; // null: 아직 확인 전, true: 켜져 있음, false: 꺼져 있거나 쓸 수 없음
let pushWhy = ''; // 꺼져 있는 이유: off(켤 수 있음) · blocked(휴대폰 설정에서 차단) · ios(홈 화면에 추가해야 함) · none(쓸 수 없음)
const PUSH_OFF = {
  off: '이 기기의 알림이 꺼져 있어요. 일정과 예약은 지워지지 않아요.',
  blocked: "휴대폰(또는 브라우저) 설정에서 알림이 차단돼 있어요. 설정에서 이 앱의 알림을 '허용'으로 바꾼 뒤 다시 열어 주세요.",
  ios: "아이폰은 홈 화면에 추가한 앱에서만 알림을 켤 수 있어요. 방법은 '일정' 탭 맨 위에 있어요.",
  none: '이 브라우저에서는 알림을 쓸 수 없어요. 크롬이나 사파리 최신 버전에서 열어 주세요.'
};
function showPush() {
  const card = !!sess && pushOn === false && ['plan', 'routine'].includes(location.hash.slice(1));
  $('#push').classList.toggle('hide', !card);
  if (card && pushWhy !== 'off') pushFail(pushWhy === 'blocked' ? 'denied' : pushWhy); // 켤 수 없다는 안내를 본 것도 켜지 못한 것으로 봄
  $('#push-test').classList.toggle('hide', !pushOn);
  $('#set-push').textContent = pushOn === null ? '알림 상태 확인 중…' : pushOn ? '이 기기의 알림이 켜져 있어요.' : PUSH_OFF[pushWhy];
  const t = $('#push-toggle'); t.classList.toggle('hide', pushOn === null || (!pushOn && pushWhy !== 'off'));
  t.classList.toggle('pri', !pushOn); t.textContent = pushOn ? '이 기기 알림 끄기' : '알림 켜기';
}
$('#push-toggle').onclick = async e => {
  const b = e.currentTarget, on = !pushOn; b.disabled = true; testMsg(on ? '알림을 켜는 중…' : '알림을 끄는 중…');
  try { await (on ? enablePush() : disablePush()); testMsg(on ? '알림을 켰어요.' : '이 기기의 알림을 껐어요. 다른 기기의 알림은 그대로예요.'); }
  catch (err) { testMsg(err.message, true); }
  await pushState(); b.disabled = false;
};
const testMsg = (t, err) => { $('#push-test-msg').className = err ? 'err' : 'muted'; $('#push-test-msg').textContent = t; };
$('#push-test').onclick = async e => {
  const b = e.currentTarget; b.disabled = true; testMsg('보내는 중…');
  try { await api('/api/test-push', {}); testMsg('테스트 알림을 보냈어요.'); } catch (err) { testMsg(err.message, true); }
  b.disabled = false;
};
async function pushState() { pushOn = await drawPush(); showPush(); }
// 알림이 켜져 있으면 true. 아니면 탭의 알림 카드에 켜는 방법을 채우고 false
async function drawPush() {
  const box = $('#push');
  const standalone = isApp();
  pushWhy = 'off';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    pushWhy = isIOS && !standalone ? 'ios' : 'none';
    box.innerHTML = isIOS && !standalone
      ? '<h2>알림을 받으려면</h2><p>아이폰은 홈 화면에 추가한 앱에서만 알림을 받을 수 있어요.</p><ol class="muted"><li>사파리 아래쪽 공유 버튼을 누르세요</li><li>\'홈 화면에 추가\'를 고르세요</li><li>홈 화면의 \'출발 알림\' 아이콘으로 다시 열어 주세요</li></ol>'
      : '<h2>알림을 쓸 수 없어요</h2><p class="muted">크롬이나 사파리 최신 버전에서 열어 주세요.</p>';
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted' && !store.get('pushOff')) {
      joining = api('/api/subscribe', { device, sub: sub.toJSON(), os: OS, app: isApp(), auto: true }).catch(() => {});
      return true;
    }
    if (Notification.permission === 'denied') {
      pushWhy = 'blocked';
      box.innerHTML = '<h2>알림이 차단되어 있어요</h2><p class="muted">휴대폰 설정에서 이 앱(또는 브라우저)의 알림을 허용해 주세요.</p>';
    } else {
      box.innerHTML = '<h2>알림 켜기</h2><p class="muted">일정의 출발 시각이 다가오거나, 자주 가는 길로 나설 때가 되면 알림으로 알려 드려요.</p><button class="pri full" id="push-on">알림 켜기</button>';
      $('#push-on').onclick = async () => {
        try { await enablePush(); toast('알림을 켰어요. 테스트 알림과 알림 끄기는 오른쪽 위 설정에 있어요', 4000); } catch (e) { toast(e.message); }
        pushState();
      };
    }
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  return false;
}

/* ---------- 데이터 ---------- */
const S = { routes: [], checks: [], today: kstToday(), loaded: false };
// 예전 방식으로 저장해서 장소가 지워진 일정·경로(lost)는 사용자가 장소를 다시 골라야 함
const fixPlaces = r => { for (const x of r.routes) { x.lost = !x.origin || !x.dest; x.origin ||= { name: '장소 없음' }; x.dest ||= { name: '장소 없음' }; } return r; };
const LOST = '<p class="err" style="margin:4px 0 6px">장소를 저장하는 방식이 바뀌었어요. ⋯ 버튼의 \'수정\'에서 장소를 다시 골라야 알림이 와요.</p>';
let loadSeq = 0, loading = 0; // 늦게 온 예전 응답이 새 화면을 덮지 않게
async function loadAll() {
  const seq = ++loadSeq; loading++;
  try {
    const [r] = await Promise.all([api('/api/routes'), loadAlerts()]);
    if (seq !== loadSeq) return;
    Object.assign(S, fixPlaces(r), { loaded: true });
    const f = S.routes.find(x => x.id === P.focus && x.kind === 'once'); // 알림을 눌러 열었으면 그 일정이 있는 날을 보여 줌
    P.focus = null; if (f) setDay(f.date);
    if (!TH.busy) setMsg(TH, AL.loaded ? TH_NOTE : '알림 기준을 불러오지 못했어요. 화면을 새로고침해 주세요.', !AL.loaded);
    renderPlan(); renderRoutine();
    if (f && f.mode === 'transit' && f.date === S.today && f.baseline_min != null) openDelay(f, true); // 대중교통 알림을 눌러 열었으면 지금 경로를 바로 보여 줌
  } catch (e) {
    if (seq !== loadSeq) return;
    $('#p-list').innerHTML = $('#b-list').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  } finally { loading--; }
}
// 화면을 켜 둔 동안 1분마다, 그리고 앱으로 돌아왔을 때 최신 소요시간으로 다시 그림(추천 출발·소요시간·캘린더 내용이 함께 바뀜)
// 글을 쓰는 중이면 다음 차례로 미룸
const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !!a.closest('#p-list,#b-list'); };
async function refresh() {
  if (!sess || document.hidden || !['plan', 'routine'].includes(location.hash.slice(1)) || loading || typing() || openedMenu()) return;
  const seq = loadSeq;
  try {
    const r = await api('/api/routes');
    if (seq !== loadSeq || !sess || typing() || openedMenu()) return;
    Object.assign(S, fixPlaces(r));
    renderPlan();
    renderRoutine();
  } catch (e) {} // 잠깐 연결이 안 되면 보던 화면을 유지
}
const tick = () => { rollDay(); renderTable(); refresh(); showBell(); if (rdDlg.open && !document.hidden) loadBooked(); };
setInterval(tick, 60e3);
document.addEventListener('visibilitychange', tick);

function bars(r) {
  const cs = S.checks.filter(c => c.route_id === r.id);
  if (!cs.length) return '';
  const mx = Math.max(r.baseline_min * 1.8, ...cs.map(c => c.predicted_min));
  return cs.map(c => `<div class="br"><span class="muted">${hm(new Date(c.checked_at))}</span><div class="track"><div class="fill ${c.delta_min >= 10 ? 'hot' : ''}" style="width:${Math.min(100, c.predicted_min / mx * 100)}%"></div><div class="base" style="left:${r.baseline_min / mx * 100}%"></div></div><span>${c.predicted_min}분</span></div>`).join('') + '<p class="muted" style="font-size:12px;margin:4px 0 0">오늘 확인 기록 · 세로선은 처음 예상한 소요시간</p>';
}

/* ---------- C: 일정 ---------- */
// 끝나는 시각(그날 0시부터 센 분). 안 적었으면 1시간 뒤, 약속 시각보다 이르면 다음 날(1440분 이상). 서버 _lib.js와 같은 규칙
const endMin = r => r.end_time ? toMin(r.end_time) + (toMin(r.end_time) <= toMin(r.arrive_time) ? 1440 : 0) : toMin(r.arrive_time) + 60;
const endText = (arrive, end) => (toMin(end) <= toMin(arrive) ? '다음 날 ' : '') + end;
// 끝나는 시각 칸 아래의 안내. k: 'p'(일정 추가) 또는 'e'(일정 수정)
function endHint(k) {
  const a = $(`#${k}-arrive`).value, b = $(`#${k}-end`).value, t = $(`#${k}-end-t`), len = a && b ? toMin(b) - toMin(a) : 1;
  t.classList.toggle('hide', len > 0); t.className = t.className.replace(/muted|err/, len ? 'muted' : 'err');
  t.textContent = len > 0 ? '' : !len ? '끝나는 시각이 약속 시각과 같아요.' : `다음 날 ${koHM(b)}에 끝나요.${len + 1440 > 720 ? ' 오전·오후가 맞는지 확인해 주세요.' : ''}`;
}
for (const k of ['p', 'e']) for (const x of ['arrive', 'end']) $(`#${k}-${x}`).addEventListener('input', () => endHint(k));
function cascade(list, idx, delay, minOf) {
  const out = []; let shift = delay;
  for (let i = idx + 1; i < list.length && shift > 0; i++) {
    const prev = list[i - 1], cur = list[i];
    if (!cur.from_prev || cur.baseline_min == null) break; // 끝난 일정은 소요시간을 지웠음
    const assumed = !prev.end_time;
    const late = endMin(prev) + shift + minOf(cur) - toMin(cur.arrive_time);
    if (late <= 0) break;
    const to = Math.ceil((toMin(cur.arrive_time) + late) / 5) * 5;
    out.push({ id: cur.id, title: cur.name, from: cur.arrive_time, to: fromMin(to), over: to >= 1440, late, assumed, contact: cur.contact_name || '' });
    shift = to - toMin(cur.arrive_time);
  }
  return out;
}
const pDest = picker($('#p-dest'), { placeholder: '예: 회사, 식당 이름' });
const pOrigin = picker($('#p-origin'), { withGeo: true, placeholder: '예: 집, 현재 위치' });
const P = { mode: 'car', today: kstToday(), start: kstToday(), date: kstToday(), focus: null }; // start: 날짜 버튼의 첫날, date: 고른 날
{ const t = new Date(Date.now() + 90 * 60e3); t.setMinutes(Math.ceil(t.getMinutes() / 10) * 10, 0, 0); $('#p-arrive').value = hm(t); }
modeChips('p', P);
const showOrigin = () => $('#p-origin-wrap').classList.toggle('hide', $('#p-fromprev').checked);
$('#p-fromprev').onchange = showOrigin;

/* 날짜 버튼: 한국 날짜로 오늘부터 5일 + '다른 날짜'. 그보다 먼 날을 고르면 그날부터 5일을 보여 줌 */
const DAY_COUNT = 5;
const dow = d => '일월화수목금토'[at(d, '12:00').getDay()];
const shortDay = d => `${+d.slice(5, 7)}월 ${+d.slice(8)}일 (${dow(d)})`;
const lastFrom = d => addDays(d, DAY_COUNT - 1);
const dayLabel = d => (d === P.today ? '오늘 · ' : d === addDays(P.today, 1) ? '내일 · ' : '') + shortDay(d);
function renderDays() {
  const days = Array.from({ length: DAY_COUNT }, (_, i) => addDays(P.start, i));
  const box = $('#p-days'), focused = box.contains(document.activeElement) && document.activeElement.dataset.day;
  box.innerHTML = days.map(d => {
    const n = dayList(d).length;
    return `<button type="button" data-day="${d}" aria-pressed="${d === P.date}" aria-label="${dayLabel(d)}${n ? `, 일정 ${n}개` : ''}"><small>${d === P.today ? '오늘' : dow(d)}</small>${+d.slice(8)}<i class="${n ? 'on' : ''}"></i></button>`;
  }).join('');
  if (focused) { const b = box.querySelector(`[data-day="${focused}"]`); if (b) b.focus(); }
  const s = P.start, e = lastFrom(s), away = s !== P.today;
  $('#p-range').classList.toggle('hide', !away);
  $('#p-range-t').textContent = away ? `${s.slice(0, 4) !== P.today.slice(0, 4) ? s.slice(0, 4) + '년 ' : ''}${+s.slice(5, 7)}월 ${+s.slice(8)}일 ~ ${+e.slice(5, 7)}월 ${+e.slice(8)}일` : '';
  const inp = $('#p-date'); inp.min = P.today; if (inp.value !== P.date) inp.value = P.date;
  // 먼 날에 등록해 둔 일정이 있으면 바로 갈 수 있게 보여 줌
  const later = [...new Set(S.routes.filter(r => r.kind === 'once' && r.date > lastFrom(P.today) && !days.includes(r.date)).map(r => r.date))].sort();
  $('#p-far').innerHTML = later.length ? `<p class="muted" style="margin:0 0 6px">먼 날에 등록한 일정</p><div class="chips" style="margin-bottom:16px">${later.map(d => `<button type="button" data-day="${d}">${shortDay(d)} · ${dayList(d).length}개</button>`).join('')}</div>` : '';
  $('#p-day').textContent = dayLabel(P.date);
}
const startAt = d => { P.start = d > lastFrom(P.today) ? d : P.today; }; // 오늘부터 5일 안의 날이면 오늘부터 보여 줌
function setDay(d) {
  if (d < P.start || d > lastFrom(P.start)) startAt(d);
  if (d === P.date) return;
  P.date = d; $('#p-msg').textContent = '';
  if (!dayList(d).length) { $('#p-fromprev').checked = false; showOrigin(); } // 이어 갈 앞 일정이 없는 날
}
function pickDay(d) { setDay(d); if (S.loaded) renderPlan(); else renderDays(); }
// 한국 시간으로 자정이 지나면 버튼을 하루씩 옮김. 보던 날이 지난 날이 되면 새 오늘로 바꿈
function rollDay() {
  const t = kstToday();
  if (t === P.today || typing()) return;
  if (P.start === P.today || P.start < t) P.start = t;
  P.today = t; pickDay(P.date < t ? t : P.date);
}
for (const id of ['#p-days', '#p-far']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-day]'); if (b) pickDay(b.dataset.day); });
$('#p-date').addEventListener('click', e => { try { e.target.showPicker(); } catch (err) {} }); // PC에서도 누르면 바로 달력이 열리게
$('#p-date').addEventListener('change', e => { const v = e.target.value; if (/^\d{4}-\d\d-\d\d$/.test(v) && v >= P.today) { startAt(v); pickDay(v); } });
$('#p-today').onclick = () => { startAt(P.today); pickDay(P.today); $('#p-days button').focus(); };
$('#p-date').addEventListener('blur', e => { const v = e.target.value; if (v && v < P.today) toast('지난 날짜는 고를 수 없어요'); e.target.value = P.date; });
function dayList(date) { return S.routes.filter(r => r.kind === 'once' && r.date === date).sort((a, b) => a.arrive_time.localeCompare(b.arrive_time)); }
// 화면과 캘린더에 쓸 소요시간(서버 _lib.js의 plannedMin과 같은 규칙)
// 자동차·대중교통은 늘든 줄든 최신 값을 씀. 오늘 기록이 없으면 알림으로 마지막에 알려 준 값, 그것도 없으면 등록할 때 계산한 값
// 도보·자전거는 등록할 때 계산한 값을 그대로 씀
const lastCheck = r => (r.last_checked_at && S.checks.filter(x => x.route_id === r.id).pop()) || null;
function currentMin(r) {
  if (isFixed(r.mode)) return r.baseline_min;
  const c = lastCheck(r);
  return c ? c.predicted_min : r.alerted_min || r.baseline_min;
}
// 늦어도 출발해야 하는 시각이 지났을 때의 문구. 아직 안 지났으면 빈 글자
function lateText(latest, appt) {
  const now = Date.now(), late = Math.round((now - latest) / 60e3);
  if (now < latest) return '';
  return now >= appt ? '약속 시각이 지났어요.' : `아직 출발하지 않았다면 지금 바로 출발하세요.${late > 0 ? ` 지금 출발하면 약 ${late}분 늦을 수 있어요.` : ''}`;
}
// 일정 카드의 출발 시각 한 줄
function departLine(latest, appt) {
  const p = departPlan(latest), now = Date.now(), last = hm(latest), over = lateText(latest, appt);
  if (over) return `<p class="${now >= appt ? 'muted' : 'err'}" style="margin:4px 0">${over}</p>`;
  const rec = now < p.from ? `${hi(`${hm(p.from)}~${hm(p.to)}`)} 출발 추천` : now < p.to ? `${hi(`지금~${hm(p.to)}`)} 출발 추천` : `${hi('지금 바로')} 출발 추천`;
  return `<p class="dep">${rec} <span class="muted">(늦어도 ${last})</span></p>`;
}
// 끝나는 시각. 안 적었으면 null
function endAt(r) {
  const start = at(r.date, r.arrive_time), end = r.end_time ? at(r.date, r.end_time) : null;
  return end && end <= start ? new Date(end.getTime() + 864e5) : end; // 자정을 넘겨 끝나는 일정
}

/* 시간표: 저장해 두지 않고 그릴 때마다 목록과 같은 값(currentMin, departPlan)으로 새로 계산 */
const ttDlg = $('#tt'), TT_PX = 1.4; // 1분 = 1.4px
const TT_COLORS = ['#2f62c9', '#1c7a4a', '#8440b8', '#b8336f', '#0f7480', '#8a5a1c', '#4f4fb5', '#61701a'];
function renderTable() {
  if (!ttDlg.open) return;
  const list = dayList(P.date);
  if (!list.length) { ttDlg.close(); return; }
  const H = 3600e3, now = Date.now();
  const items = list.map((r, i) => {
    const start = +at(r.date, r.arrive_time), end = endAt(r), min = r.baseline_min == null ? null : currentMin(r); // 끝난 일정은 소요시간을 지웠음
    const go = min == null ? start : +departPlan(start - min * 60e3).from;
    return { r, start, end: +end || start + H, open: !end, min, go, color: TT_COLORS[i % TT_COLORS.length] };
  }).sort((a, b) => a.go - b.go || a.start - b.start);
  // 표시 범위: 첫 출발부터 마지막 끝까지. 오늘이면 현재 시각도 들어가게
  const pts = items.flatMap(x => [x.go, x.end]); if (P.date === P.today) pts.push(now);
  const top = new Date(Math.min(...pts)); top.setMinutes(0, 0, 0);
  const t0 = +top, hours = Math.max(1, Math.ceil((Math.max(...pts) - t0) / H)), px = ms => ms / 60e3 * TT_PX;
  // 시간이 겹치면 옆으로 나란히 놓음
  let group = [], groupEnd = -Infinity;
  const close = () => { const n = Math.max(0, ...group.map(x => x.lane + 1)); for (const x of group) x.lanes = n; group = []; };
  for (const x of items) {
    x.y = px(x.start - t0); x.h = Math.max(20, px(x.end - x.start)); x.y0 = px(x.go - t0); // 아주 짧은 일정도 글자가 보이게
    if (x.y0 >= groupEnd - .01) { close(); groupEnd = -Infinity; }
    x.lane = 0; while (group.some(g => g.lane === x.lane && g.y + g.h > x.y0 + .01)) x.lane++;
    group.push(x); groupEnd = Math.max(groupEnd, x.y + x.h);
  }
  close();
  const block = (x, cls, y, h, from, to, html, bg) => {
    const done = Math.min(1, Math.max(0, (now - from) / (to - from))), w = 100 / x.lanes;
    return `<div class="tt-b ${cls}${done === 1 ? ' past' : ''}" style="top:${y}px;height:${h}px;left:${x.lane * w}%;width:calc(${w}% - 3px);${bg}">${done ? `<i style="height:${done * 100}%"></i>` : ''}<span>${html}</span></div>`;
  };
  const body = items.map(x => {
    const s = hm(new Date(x.start)), time = x.open ? `${s}~ (끝나는 시각 없음, 1시간으로 표시)` : `${s}~${endText(s, hm(new Date(x.end)))}`, mh = x.y - x.y0;
    return (x.min == null ? '' : block(x, 'mv' + (mh < 30 ? ' one' : ''), x.y0, mh, x.go, x.start, `<b style="font-size:inherit">${hm(new Date(x.go))} 출발</b> · ${by(x.r.mode)} 약 ${x.min}분`, `--c:${x.color}`))
      + block(x, x.h < 40 ? 'one' : '', x.y, x.h, x.start, x.end, `<b>${esc(x.r.name)}</b>${x.h < 40 ? ' ' : '<br>'}${time}${x.h < 40 ? '' : `<br>${esc(nameOf(x.r.dest))}`}`, `background:${x.color}`);
  }).join('');
  let grid = ''; for (let i = 0; i <= hours; i++) grid += `<div class="tt-h" style="top:${px(i * H)}px"><span>${hm(new Date(t0 + i * H))}</span></div>`;
  const showNow = now >= t0 && now <= t0 + hours * H;
  $('#tt-title').textContent = `시간표 · ${dayLabel(P.date)}`;
  $('#tt-grid').style.height = px(hours * H) + 'px';
  $('#tt-grid').innerHTML = `${grid}<div class="tt-lane">${body}</div>${showNow ? `<div class="tt-now" id="tt-now" style="top:${px(now - t0)}px"><span aria-label="현재 시각 ${hm(new Date(now))}">${hm(new Date(now))}</span></div>` : ''}`;
}
function openTable() {
  log('feature', { name: '시간표' });
  ttDlg.showModal(); renderTable();
  const line = $('#tt-now'), box = $('#tt-scroll'); box.scrollTop = line ? line.offsetTop - box.clientHeight / 3 : 0; // 현재 시각이 보이게
  refresh(); // 열 때마다 최신 값을 다시 받아 그림
}
$('#tt-close').onclick = () => ttDlg.close();
ttDlg.addEventListener('click', e => { if (e.target === ttDlg) ttDlg.close(); });

// 자동차 일정을 등록했을 때와 아직 교통을 확인하기 전에 보여 주는 문구
const ROUGH = m => `대략 ${m}분 걸릴 것으로 예상돼요. 출발 무렵 더 정확히 알려드릴게요.`;
// 일정 카드의 소요시간 설명
function moveText(r, cur, leave) {
  if (isFixed(r.mode)) {
    const alertAt = departPlan(leave).alertAt;
    return `${by(r.mode)} 약 ${cur}분${alertAt > Date.now() ? ` · ${hm(alertAt)}에 출발 알림` : ''}<br>${KROUTE}`;
  }
  const c = lastCheck(r), told = r.depart_alert_key ? ' · 출발 알림을 보냈어요' : '';
  if (r.mode === 'transit') return `${c ? `대중교통으로 약 ${cur}분 (${hm(new Date(c.checked_at))} 확인)${told}` : `대중교통으로 ${cur}분 정도 걸려요${Date.now() < leave ? '. 출발해야 할 무렵 다시 정확히 알려드릴게요' : ''}`}<br><span class="tiny">카카오 최소 시간 경로 기준</span>`;
  if (!c && !told && Date.now() < leave) return `차로 ${ROUGH(cur)}<br>${KROUTE}`;
  const diff = cur - r.baseline_min, soon = new Date(departPlan(leave).from - 15 * 60e3); // 출발 알림은 추천 출발 15분 전(서버 cron.js의 CAR_SOON)
  return `차로 약 ${cur}분${c ? ` (${hm(new Date(c.checked_at))} 확인)` : ''}${diff ? ` · 처음 예상보다 ${Math.abs(diff)}분 ${diff > 0 ? '늘었어요' : '줄었어요'}` : ''}${told || (soon > Date.now() ? ` · ${hm(soon)}쯤 출발 알림` : '')}<br>${KROUTE}`;
}
const cardHead = (r, items) => `<div class="head"><div><b>${esc(r.name)}</b> <span class="muted">${esc(r.arrive_time)}${r.end_time ? '~' + esc(endText(r.arrive_time, r.end_time)) : ''}</span></div>${menuHTML(r.id, r.name, items)}</div>`;
function renderPlan() {
  renderDays(); renderTable();
  $('#p-table').classList.toggle('hide', !dayList(P.date).length);
  const list = dayList(P.date), evs = [], head = `<div class="day">${dayLabel(P.date)}</div>`;
  if (!list.length) { $('#p-list').innerHTML = head + '<p class="muted">이날은 아직 일정이 없어요. \'+ 일정 추가\'를 눌러 추가해 주세요.</p>'; return; }
  $('#p-list').innerHTML = head + list.map((r, i) => {
    if (r.baseline_min == null) return `<div class="route" id="s-${r.id}">${cardHead(r, DEL(r.id))}
      <p class="muted" style="margin:0 0 6px">${esc(nameOf(r.dest))}${r.contact_name ? ' · ' + esc(r.contact_name) : ''} · 끝난 일정이에요</p>${r.date === S.today && list[i + 1] && list[i + 1].from_prev && !endedOf(list[i + 1]) ? `<div class="row"><button data-delay="${r.id}">늦게 끝났어요</button></div>` : ''}</div>`;
    const prev = list[i - 1], cur = currentMin(r);
    let warn = '';
    if (r.from_prev && prev) {
      const gap = endMin(prev) + cur - toMin(r.arrive_time);
      if (gap > 0) warn = `<p class="err" style="margin:4px 0">앞 일정이 끝나고 바로 가도 약 ${gap}분 늦어요${prev.end_time ? '' : ' (앞 일정 1시간 가정)'}. 시간을 조정해 보세요.</p>`;
    }
    const arrive = at(r.date, r.arrive_time), leave = new Date(arrive - cur * 60e3);
    const ev = calEvent({ id: r.id, name: r.name, appt: arrive, end: endAt(r), leave, arrive, from: nameOf(r.origin), place: nameOf(r.dest), dur: cur, mode: r.mode });
    evs.push(ev);
    return `<div class="route" id="s-${r.id}">${cardHead(r, `<button type="button" data-edit="${r.id}">수정</button>${gcalBtn('s' + r.id, ev)}${DEL(r.id)}`)}
      <p class="muted" style="margin:0 0 6px">${esc(nameOf(r.origin))}${r.from_prev ? ' (앞 일정 장소)' : ''} → ${esc(nameOf(r.dest))}${r.contact_name ? ' · ' + esc(r.contact_name) : ''}</p>
      ${goneHTML([r.origin, r.dest], '최신 이동 시간을 확인할 수 없어요')}${r.lost ? LOST : `${departLine(leave, arrive)}
      <p class="muted" style="margin:2px 0 6px">${moveText(r, cur, leave)}</p>`}
      ${nightHTML(r.mode, [departPlan(leave).from, arrive])}${warn}${r.mode === 'transit' ? '' : bars(r)}
      <div class="row">${r.date === S.today ? `<button data-delay="${r.id}">늦을 것 같아요</button>` : ''}${r.lost ? '' : kmapBtn(r.origin, r.dest, r.mode, r.id, '경로 보기')}</div></div>`;
  }).join('') + (!evs.length ? '' : `<div class="quiet">${icsBtn('all', evs, `이날 일정을 모두 캘린더에 추가 (${evs.length}개)`)}<p class="muted">캘린더 파일(.ics)이 저장돼요. 파일을 열면 일정이 한꺼번에 추가돼요.</p></div>${KDIFF}`);
  fillMaps($('#p-list'));
  learnNames(list.flatMap(r => r.baseline_min == null ? [r.dest] : [r.origin, r.dest]), () => { if (!typing() && !openedMenu()) renderPlan(); });
}
// 카카오에서 장소를 찾지 못했을 때의 안내. why: 그래서 안 되는 일
function goneHTML(list, why) {
  const p = list.find(isGone);
  return p ? `<p class="err" style="margin:4px 0 6px">'${esc(p.name)}' 장소를 카카오에서 찾지 못해서 ${why}. ⋯ 버튼의 '수정'에서 장소를 다시 골라 주세요.</p>` : '';
}
// 방금 저장한 일정의 출발 시각이 이미 지났으면 알려 줄 문구
const lateNow = r => { const appt = at(r.date, r.arrive_time); return r.baseline_min == null ? '' : lateText(new Date(appt - r.baseline_min * 60e3), appt); };
/* 일정 수정 창 */
// 추가·수정·삭제 때문에 함께 바뀐 뒤 일정을 알려 주는 문구
const changedText = list => (list || []).map(c => c.relinked ? `'${c.name}'도 ${nameOf(c.origin || {})}에서 출발하는 것으로 다시 계산했어요.` : `'${c.name}'의 출발지는 그대로 뒀어요(${nameOf(c.origin || {})}).`).join(' ');
const edDlg = $('#ed'), E = { id: null, mode: 'car' };
const eDest = picker($('#e-dest'), { placeholder: '예: 회사, 식당 이름' });
const eOrigin = picker($('#e-origin'), { withGeo: true, placeholder: '예: 집, 현재 위치' });
const eShowOrigin = () => $('#e-origin-wrap').classList.toggle('hide', $('#e-fromprev').checked);
const eMsg = (t, err) => { $('#e-msg').className = err ? 'err' : 'muted'; $('#e-msg').textContent = t; };
$('#e-fromprev').onchange = eShowOrigin;
$('#e-cancel').onclick = () => edDlg.close();
function openEdit(r) {
  E.id = r.id;
  $('#e-title').value = r.name; $('#e-date').min = P.today; $('#e-date').value = r.date; $('#e-arrive').value = r.arrive_time; $('#e-end').value = r.end_time || ''; $('#e-contact').value = r.contact_name || '';
  eDest.set(r.lost ? null : r.dest); eOrigin.set(r.lost ? null : r.origin);
  $('#e-fromprev').checked = !!r.from_prev; eShowOrigin(); endHint('e'); eMsg(''); $('#e-save').disabled = false;
  E.mode = r.mode || 'car'; modeChips('e', E);
  edDlg.showModal(); edDlg.scrollTop = 0;
}
$('#e-form').onsubmit = async e => {
  e.preventDefault(); if ($('#e-save').disabled) return;
  const id = E.id, d = eDest.get(), o = eOrigin.get(), fromPrev = $('#e-fromprev').checked, date = $('#e-date').value;
  if (!d) return eMsg('일정 장소를 검색해서 목록에서 골라 주세요.', true);
  if (!fromPrev && !o) return eMsg('출발지를 검색해서 목록에서 골라 주세요.', true);
  if (!date || !$('#e-arrive').value) return eMsg('날짜와 약속 시각을 넣어 주세요.', true);
  $('#e-save').disabled = true; eMsg('이동 시간을 다시 계산하는 중…');
  try {
    const { route: r, changed } = await api('/api/routes', {
      id, name: $('#e-title').value.trim() || '약속', date, arrive: $('#e-arrive').value, end: $('#e-end').value || null, contact: $('#e-contact').value.trim(),
      from_prev: fromPrev, origin: fromPrev ? null : toSave(o), dest: toSave(d), mode: E.mode
    }, 'PATCH');
    if (edDlg.open && E.id === id) edDlg.close();
    const over = lateNow(r);
    toast(`수정했어요. ${over} ${changedText(changed)}`, over || changed.length ? 5000 : 2400);
    await loadAll();
    if (date !== P.date) pickDay(date); // 다른 날로 옮겼으면 그날을 보여 줌
  } catch (err) { if (E.id === id) eMsg(err.message, true); }
  if (E.id === id) $('#e-save').disabled = false;
};

// 대중교통 단계별 안내. 조회할 때마다 새로 받고 저장하지 않음
function optionHTML(o, label) {
  const step = s => s.type === 'WALKING' ? `걷기 ${s.min}분` : `<b>${esc(s.line)}</b> ${s.from && s.to ? `${esc(s.from)} 승차 → ${esc(s.to)} 하차` : esc(s.guide)} (${s.min}분)`;
  return `<div class="opt"><p><b>${label} · ${o.min}분</b> <span class="muted">${o.transfers ? `환승 ${o.transfers}번` : '환승 없음'} · 걷기 ${o.walkMin}분</span></p>${o.steps.length ? `<ol>${o.steps.map(s => `<li>${step(s)}</li>`).join('')}</ol>` : ''}</div>`;
}
const optionsHTML = opts => opts.map((x, i) => optionHTML(x, opts.length < 2 ? '추천 경로' : !i ? '빠른 길' : opts.length > 2 ? `편한 길 ${i}` : '편한 길')).join('');
/* '늦을 것 같아요' 창: 얼마나 늦는지 고르고, 상대에게 알리고, 뒤 일정을 미루는 것까지 한 곳에서 */
const ldDlg = $('#ld');
// r·list·mins: 창을 열 때의 일정과 그날 목록, 일정마다 최신 이동 시간, kind: arrive(늦게 도착)·end(늦게 끝남), pick: auto·10·20·30·custom, res: 현재 위치로 계산한 결과, moved: 이 창에서 바꾼 뒤 일정의 새 시각, end: 지금 저장된 이 일정의 끝나는 시각
const D = { r: null, list: [], seq: 0 };
const endedOf = r => r.baseline_min == null; // 끝난 일정
const dMin = () => { // 늦는 시간(분). 아직 모르면 null
  if (D.pick === 'auto') return D.res ? D.res.late : null;
  const n = D.pick === 'custom' ? Number($('#d-min').value) : Number(D.pick);
  return Number.isInteger(n) && n >= 1 && n <= 300 ? n : null;
};
function dChips() {
  $('#d-kind').classList.toggle('hide', endedOf(D.r));
  chips($('#d-kind'), [['arrive', '늦게 도착해요'], ['end', '늦게 끝나요']], v => v === D.kind, v => { if (v !== D.kind) setKind(v); });
  chips($('#d-pick'), [...(D.kind === 'arrive' ? [['auto', '현재 위치로 계산']] : []), ['10', '10분'], ['20', '20분'], ['30', '30분'], ['custom', '직접 입력']], v => v === D.pick, v => {
    D.pick = v; D.edited = false;
    $('#d-min-wrap').classList.toggle('hide', v !== 'custom');
    if (v === 'custom') $('#d-min').focus();
    if (v === 'auto') checkD(); else { D.seq++; renderD(); }
  });
  $('#d-min-wrap').classList.toggle('hide', D.pick !== 'custom');
}
function setKind(kind, fromOrigin) {
  D.kind = kind; D.edited = false; D.seq++;
  D.pick = kind === 'arrive' ? 'auto' : null;
  $('#d-q').textContent = kind === 'arrive' ? '얼마나 늦을 것 같나요?' : '얼마나 늦게 끝날 것 같나요?';
  dChips();
  if (kind === 'arrive') checkD(fromOrigin); else renderD();
}
const dSub = () => { const r = D.r; $('#d-sub').textContent = `${r.arrive_time}${r.end_time ? '~' + endText(r.arrive_time, r.end_time) : ''} · ${nameOf(r.dest)}${r.contact_name ? ' · ' + r.contact_name : ''}`; };
// fromOrigin: 현재 위치를 묻지 않고 일정의 출발지에서 계산(알림을 눌러 열었을 때)
function openDelay(r, fromOrigin) {
  if (!fromOrigin) log('feature', { name: '늦을 것 같아요', id: r.id }); // 알림을 눌러 저절로 열린 때는 제외
  const list = dayList(r.date);
  Object.assign(D, { r, list, mins: new Map(list.map(x => [x.id, currentMin(x)])), res: null, err: '', moved: {}, end: r.end_time || null, logged: null, tone: null, tpick: null, who: null, draft: '', asked: null });
  $('#d-title').textContent = r.name;
  dSub();
  $('#d-name').value = r.contact_name || ''; $('#d-min').value = '';
  ldDlg.showModal(); ldDlg.scrollTop = 0;
  // 약속 시각이 지났으면 이미 만나는 중일 때가 많아서 '늦게 끝나요'부터 보여 줌
  setKind(endedOf(r) || at(r.date, r.arrive_time) <= Date.now() ? 'end' : 'arrive', fromOrigin);
  loadTones().then(() => { if (ldDlg.open && !D.edited) renderDMsg(); });
}
async function checkD(fromOrigin) {
  const r = D.r, seq = ++D.seq, origin = r.origin;
  D.res = null; D.err = ''; D.wait = fromOrigin ? '지금 경로를 확인 중…' : '현재 위치에서 확인 중…'; renderD();
  let o = origin; if (!fromOrigin) try { o = await geo(); } catch (err) {}
  try {
    const d = r.dest; await Promise.all([locate(o), locate(d)]);
    const t = await api(`/api/eta?ox=${o.x}&oy=${o.y}&dx=${d.x}&dy=${d.y}&mode=${r.mode || 'car'}`);
    if (seq !== D.seq) return;
    const now = Date.now(), eta = new Date(now + t.sec * 1000);
    D.res = { o, now, eta, dur: Math.round(t.sec / 60), late: Math.ceil((eta - at(r.date, r.arrive_time)) / 60e3), options: t.options || [] };
  } catch (err) { if (seq !== D.seq) return; D.err = err.message; }
  renderD();
}
function renderD() { dSub(); renderDOut(); renderDMsg(); renderDNext(); }
// '늦게 끝나요': 이 일정의 끝나는 시각도 바꿔서 시간표와 뒤 일정 경고가 실제와 맞게 함. 창을 열 때의 시각(없으면 1시간으로 계산)에 늦는 시간을 더함
function endHTML() {
  const late = dMin(), r = D.r; if (D.kind !== 'end' || !(late > 0)) return '';
  const to = endMin(r) + late, t = fromMin(to), show = endText(r.arrive_time, t);
  if (to - toMin(r.arrive_time) >= 1440) return '<div class="box"><b>이 일정</b><p class="muted" style="margin:6px 0 0">하루를 넘는 일정은 끝나는 시각을 바꿀 수 없어요.</p></div>';
  if (D.end === t) return `<div class="box"><b>이 일정</b><p class="good" style="margin:6px 0 0"><b>끝나는 시각을 ${show}로 바꿨어요</b></p></div>`;
  return `<div class="box"><b>이 일정</b><p class="muted" style="margin:4px 0 0">${D.end ? `지금은 ${esc(endText(r.arrive_time, D.end))}에 끝나는 것으로 돼 있어요.` : '끝나는 시각이 없어서 1시간으로 계산했어요.'} 바꾸면 시간표에도 보여요.</p>
    <button type="button" class="full" style="margin-top:10px" data-end="${t}">끝나는 시각을 ${show}로 ${D.end ? '바꾸기' : '정하기'}</button></div>`;
}
function renderDOut() {
  const r = D.r, out = $('#d-out');
  if (D.pick !== 'auto') { out.innerHTML = D.pick === 'custom' && $('#d-min').value && dMin() == null ? '<p class="err">1~300분 사이 숫자로 넣어 주세요.</p>' : endHTML(); return; }
  if (D.err) { out.innerHTML = `<p class="err">${esc(D.err)}</p><p class="muted">위에서 늦는 시간을 직접 골라도 돼요.</p>`; return; }
  const x = D.res; if (!x) { out.innerHTML = `<p class="muted">${D.wait}</p>`; return; }
  out.innerHTML = `<div class="big ${x.late > 0 ? 'late' : 'good'}" style="font-size:30px;margin-top:14px">${x.late > 0 ? `약 ${x.late}분 늦어요` : x.late === 0 ? '딱 맞게 도착해요' : `${-x.late}분 여유 있어요`}</div>
    <p class="muted" style="margin:0">${esc(nameOf(x.o))}에서 지금 출발하면 ${ko(x.eta)} 도착 · ${by(r.mode)} ${x.dur}분<br>${r.mode === 'transit' ? '<span class="tiny">카카오 최소 시간 경로 기준</span>' : KROUTE}</p>
    ${nightHTML(r.mode, [x.now, x.eta])}${optionsHTML(x.options)}
    <div class="row">${kmapBtn(x.o, r.dest, r.mode, r.id)}</div>
    ${x.late > 0 ? '' : '<p class="muted" style="margin:10px 0 0">다른 이유로 늦을 것 같으면 위에서 늦는 시간을 골라 주세요.</p>'}`;
}
/* 이번 약속 상대에게 알리기. 말투 규칙은 '지금 약속'과 같음 */
const dName = () => cleanName($('#d-name').value);
function dVars() {
  const r = D.r, late = dMin(), appt = at(r.date, r.arrive_time), auto = D.pick === 'auto';
  return { name: dName(), place: nameOf(r.dest), late, eta: ko(auto ? D.res.eta : new Date(+appt + late * 60e3)), dur: auto ? D.res.dur : currentMin(r), appt: ko(appt) };
}
function renderDMsg() {
  const show = D.kind === 'arrive' && dMin() > 0; $('#d-msg').classList.toggle('hide', !show); if (!show) return;
  // 시간을 직접 골랐으면 왜 늦는지 모르므로 '길이 막혀서'라고 하지 않음
  const contact = dName(), known = contactOf(contact), list = toneList(contact, D.pick === 'auto' && D.r.mode === 'car'), has = k => list.some(t => t[0] === k);
  if (D.who !== contact || !has(D.tone)) D.tone = known && has(known.tone) ? known.tone : has(D.tpick) ? D.tpick : list[0][0];
  D.who = contact;
  const custom = D.tone === 'custom', ta = $('#d-text');
  ta.value = custom ? D.draft : fill(list.find(t => t[0] === D.tone)[2], dVars());
  ta.placeholder = custom ? '보낼 메시지를 편하게 적어 주세요' : '';
  if (custom) D.edited = !!D.draft;
  chips($('#d-tone'), list.map(t => [t[0], t[1]]), v => v === D.tone, v => { D.tone = D.tpick = v; D.edited = false; renderDMsg(); });
}
/* 뒤 일정 미루기. 창을 열 때의 시각으로 계산해서, 하나를 바꿔도 그다음 일정 안내가 사라지지 않음 */
function renderDNext() {
  const box = $('#d-next'), late = dMin(), i = D.list.findIndex(x => x.id === D.r.id), after = D.list.slice(i + 1);
  if (!(late > 0)) { box.innerHTML = ''; return; }
  const head = '<b>뒤 일정</b>';
  if (!after.length) { box.innerHTML = D.kind === 'end' ? `<div class="box">${head}<p class="muted" style="margin:6px 0 0">이날은 뒤에 일정이 없어요.</p></div>` : ''; return; }
  const cs = cascade(D.list, i, late, x => D.mins.get(x.id)), cut = after[cs.length]; // cut: 여기서부터는 미루지 않음
  if (cs.length && D.logged !== late) { D.logged = late; log('cascade', { count: cs.length }); }
  let h = cs.map(c => {
    if (c.over) return `<div class="nx"><p><b>${esc(c.title)}</b></p><p class="err">밤 12시를 넘겨야 해서 시각을 추천할 수 없어요. 상대와 다시 정해 주세요.</p></div>`;
    const cur = D.moved[c.id] || c.from, done = !!D.moved[c.id] && toMin(cur) >= toMin(c.to); // 이미 충분히 미뤘으면 다시 앞당기라고 하지 않음
    if (done) return `<div class="nx"><p><b>${esc(c.title)}</b> <span class="good"><b>${esc(cur)}로 바꿨어요</b></span></p></div>`;
    const text = `${c.contact ? nim(c.contact) + ', ' : ''}앞 일정이 늦어져서 ${c.title} 약속을 ${koHM(cur)}에서 ${koHM(c.to)}로 미뤄도 괜찮을까요? 죄송해요.`;
    const msg = `<textarea id="pp-${c.id}" aria-label="${esc(c.title)} 미루기 메시지" style="min-height:104px;margin-top:8px">${esc(text)}</textarea>${sendRow('pp-' + c.id)}`;
    return `<div class="nx"><p><b>${esc(c.title)}</b> ${esc(cur)} → <b class="late">${esc(c.to)}</b></p><p class="muted">그대로 두면 약 ${c.late}분 늦어요${c.assumed ? ' (앞 일정을 1시간으로 계산)' : ''}</p>
      ${c.contact ? msg : `<details><summary>미뤄도 되는지 메시지로 물어보기</summary>${msg}</details>`}
      <button type="button" class="full" style="margin-top:8px" data-move="${c.id}" data-to="${c.to}">내 일정을 ${esc(c.to)}로 바꾸기</button></div>`;
  }).join('');
  if (cut && !cut.from_prev && !endedOf(cut)) h += `<p class="muted" style="margin:10px 0 0">'${esc(cut.name)}' 일정${after.length - cs.length > 1 ? '부터는' : '은'} 출발지를 따로 정한 일정이라 계산하지 않았어요. 앞 일정 장소에서 바로 간다면 일정 수정에서 '앞 일정 장소에서 출발해요'를 켜 주세요.</p>`;
  else if (!cs.length) h += '<p class="good" style="margin:6px 0 0"><b>그대로 둬도 괜찮아요.</b></p>';
  box.innerHTML = `<div class="box">${head}${cs.length ? '<p class="muted" style="margin:4px 0 0">먼저 상대에게 물어보고, 괜찮다고 하면 바꿔 주세요. 자동으로 바뀌지 않아요.</p>' : ''}${h}</div>`;
}
$('#d-send').innerHTML = sendRow('d-text');
$('#d-close').onclick = () => ldDlg.close();
ldDlg.addEventListener('close', () => { D.seq++; });
$('#d-min').oninput = () => { D.edited = false; renderD(); };
$('#d-name').addEventListener('input', () => { if (!D.edited) renderDMsg(); });
$('#d-text').oninput = e => { D.edited = true; if (D.tone === 'custom') D.draft = e.target.value; };
// 말투를 기억한 뒤에도 방금 보낸 글은 그대로 둠
async function rememberedD(m) {
  await reloadTones();
  if (!TONES_LOADED || !ldDlg.open || $('#d-text').value !== m.text || dName() !== m.contact) return;
  D.edited = false; D.draft = ''; D.who = null; renderDMsg(); $('#d-text').value = m.text;
}
function sendLate(b, e) {
  const text = $('#d-text').value;
  if (!text.trim()) { e.preventDefault(); toast('메시지를 먼저 적어 주세요'); $('#d-text').focus(); return; }
  const id = D.r.id, m = { contact: dName(), tone: D.tone, text, edited: D.edited, vars: dVars(), at: D.r.dest };
  doSend(b, text, async via => {
    log('send', { id, via, tone: m.tone, edited: m.edited, plan: true });
    await loadTones();
    if (m.contact && TONES_LOADED && !contactOf(m.contact) && D.asked !== m.contact) { D.asked = m.contact; askContact(m, rememberedD); }
    try {
      const r = await api('/api/tones', { action: 'sent', ...forDB(m), via });
      if (r.saved) await rememberedD(m);
      if (r.remembered) toast(`'${r.remembered}'를 기억했어요`);
    } catch (err) {}
  });
}
ldDlg.addEventListener('click', async e => {
  const mv = e.target.closest('[data-move]'), en = e.target.closest('[data-end]'), snd = e.target.closest('[data-send]');
  if (snd) {
    if (snd.dataset.send !== 'sms') e.preventDefault();
    if (snd.dataset.for === 'd-text') return sendLate(snd, e);
    const id = snd.dataset.for.slice(3), text = $('#pp-' + id).value, r = D.list.find(x => x.id === id);
    doSend(snd, text, via => { log('send', { id, via, tone: 'postpone' }); api('/api/tones', { action: 'sent', contact: r.contact_name || '', tone: 'postpone', text, via, edited: false }).catch(() => {}); });
  }
  if (en) {
    const r = D.r, t = en.dataset.end; en.disabled = true;
    try {
      await api('/api/routes', { id: r.id, end_time: t }, 'PATCH');
      toast(`${r.name} 끝나는 시각을 ${endText(r.arrive_time, t)}로 바꿨어요`);
      if (D.r === r) { D.end = t; renderDOut(); }
      loadAll();
    } catch (err) { en.disabled = false; toast(err.message); }
  }
  if (mv) {
    const { move: id, to } = mv.dataset, r = D.r; mv.disabled = true;
    try {
      const { changed } = await api('/api/routes', { id, arrive_time: to }, 'PATCH');
      toast(`${to}로 바꿨어요. ${changedText(changed)}`, changed && changed.length ? 5000 : 2400);
      if (D.r === r) {
        D.moved[id] = to;
        const box = mv.closest('.nx'); box.innerHTML = `<p><b>${esc(D.list.find(x => x.id === id).name)}</b> <span class="good"><b>${esc(to)}로 바꿨어요</b></span></p>`; // 다른 일정에 적던 메시지는 그대로 둠
      }
      loadAll();
    } catch (err) { mv.disabled = false; toast(err.message); }
  }
});
$('#p-list').addEventListener('click', async e => {
  const dl = e.target.closest('[data-delay]'), del = e.target.closest('[data-del]');
  const ed = e.target.closest('[data-edit]'); if (ed) openEdit(S.routes.find(x => x.id === ed.dataset.edit));
  if (dl) openDelay(S.routes.find(x => x.id === dl.dataset.delay));
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '한 번 더 누르면 삭제'; return; }
    try { const { changed } = await api(`/api/routes?id=${del.dataset.del}`, null, 'DELETE'); if (changed && changed.length) toast(`삭제했어요. ${changedText(changed)}`, 5000); loadAll(); } catch (err) { toast(err.message); }
  }
});
/* 일정 추가 창 */
const adDlg = $('#ad');
$('#p-table').onclick = openTable;
// 등록 창을 열고 등록하지 않으면 남김. 창을 연 채 앱을 끈 경우는 다음에 열 때 남김(시작 부분의 leftForm). form: schedule(일정) · route(자주 가는 길)
const formOpen = form => store.set('form', form), formDone = () => store.set('form', null);
function leftForm() { const form = store.get('form'); formDone(); if (form && sess) log('form_leave', { form }); }
adDlg.addEventListener('close', () => { if (!$('#p-add').disabled) leftForm(); });
$('#p-open').onclick = () => { formOpen('schedule'); $('#p-msg').className = 'muted'; $('#p-msg').textContent = ''; adDlg.showModal(); adDlg.scrollTop = 0; };
$('#p-cancel').onclick = () => adDlg.close();
$('#p-form').onsubmit = async e => {
  e.preventDefault(); if ($('#p-add').disabled) return;
  const msg = $('#p-msg'), d = pDest.get(), fromPrev = $('#p-fromprev').checked, o = pOrigin.get();
  const fail = t => { msg.className = 'err'; msg.textContent = t; };
  if (!d) return fail('일정 장소를 검색해서 목록에서 골라 주세요.');
  if (!fromPrev && !o) return fail('출발지를 골라 주세요. 앞 일정에서 이어진다면 체크박스를 켜 주세요.');
  if (!$('#p-arrive').value) return fail('약속 시각을 넣어 주세요.');
  msg.className = 'muted'; msg.textContent = '이동 시간을 계산하는 중…'; $('#p-add').disabled = true;
  try {
    const { route: r, changed } = await api('/api/routes', {
      kind: 'once', name: $('#p-title').value.trim() || '약속', date: P.date, arrive: $('#p-arrive').value, end: $('#p-end').value || null,
      contact: $('#p-contact').value.trim(), from_prev: fromPrev, origin: o ? toSave(o) : null, dest: toSave(d),
      mode: P.mode
    });
    formDone();
    const over = lateNow(r), how = over ? `${over} (${by(r.mode)} 약 ${r.baseline_min}분)` : r.mode === 'transit' ? `대중교통으로 ${r.baseline_min}분 정도 걸려요. 출발해야 할 무렵 다시 정확히 알려드릴게요.` : r.mode === 'car' ? `차로 ${ROUGH(r.baseline_min)}` : `늦어도 ${r.depart_time}까지는 출발하세요(${by(r.mode)} 약 ${r.baseline_min}분).`;
    adDlg.close(); toast(`${shortDay(r.date)} 일정에 추가했어요. ${how} ${changedText(changed)}`, 5000);
    // 다음 일정 입력 준비: 끝나는 시각 이후로, 앞 일정 장소에서 출발
    $('#p-title').value = ''; $('#p-contact').value = ''; pDest.set(null); P.mode = 'car'; modeChips('p', P);
    const next = endMin(r) + 60; // 밤 12시를 넘기면 그날 이어질 일정이 없음
    if (r.end_time && next < 1440) $('#p-arrive').value = fromMin(next);
    $('#p-end').value = ''; endHint('p'); if (r.date === P.date) { $('#p-fromprev').checked = endMin(r) < 1440; showOrigin(); }
    await loadAll();
    const card = document.getElementById('s-' + r.id); if (card) card.scrollIntoView({ block: 'center' });
  } catch (e) { fail(e.message); }
  $('#p-add').disabled = false;
};

/* ---------- B: 자주 가는 길 ---------- */
const DAYS = [['1', '월'], ['2', '화'], ['3', '수'], ['4', '목'], ['5', '금'], ['6', '토'], ['0', '일']];
const WEEK = ['1', '2', '3', '4', '5'];
const B = { days: new Set(WEEK), id: null }; // id: 수정하는 경로(새로 등록하면 null)
const showBDays = () => chips($('#b-days'), DAYS, v => B.days.has(v), v => { B.days.has(v) ? B.days.delete(v) : B.days.add(v); });
showBDays();
const bOrigin = picker($('#b-origin'), { withGeo: true, placeholder: '예: 집 주소, 아파트 이름' });
const bDest = picker($('#b-dest'), { placeholder: '예: 회사, 학교' });
const bVias = [picker($('#b-via1'), { placeholder: '예: 성수대교' }), picker($('#b-via2'), { placeholder: '두 번째로 지나는 곳 (선택)' })];
// 첫 번째 칸에 글자를 넣으면 두 번째 칸을 보여 줌
const showVia2 = () => $('#b-via2-wrap').classList.toggle('hide', !bVias[0].get() && !bVias[0].typed() && !bVias[1].get() && !bVias[1].typed());
for (const ev of ['input', 'click']) { $('#b-via1').addEventListener(ev, showVia2); $('#b-via2').addEventListener(ev, showVia2); }
/* 경로 등록·수정 창: 같은 창에 새로 적거나, 등록한 내용을 채워서 고침 */
const bdDlg = $('#bd');
function fillRoutine(r) {
  $('#b-name').value = r ? r.name : ''; $('#b-time').value = r ? r.depart_time : '08:00'; $('#b-arrive').value = r && r.baseline_min != null ? fromMin(toMin(r.depart_time) + r.baseline_min) : ''; showUsual();
  bOrigin.set(r && !r.lost ? r.origin : null); bDest.set(r && !r.lost ? r.dest : null);
  bVias.forEach((v, i) => v.set((r && r.vias && r.vias[i]) || null)); showVia2();
  B.days = new Set(r ? (r.days || []).map(String) : WEEK); showBDays();
}
function openRoutine(r) {
  if (r || B.id) fillRoutine(r); // 새로 등록할 때는 수정하던 경로의 내용만 비움
  B.id = r ? r.id : null; bAsked = '';
  $('#bd-title').textContent = r ? '자동차 경로 수정' : '자동차 경로 등록'; $('#b-add').textContent = r ? '저장' : '등록';
  $('#b-msg').className = 'muted'; $('#b-add').disabled = false;
  $('#b-msg').textContent = r && r.shift_min ? `위에는 처음 등록한 시각이 보여요. 지금은 ${r.shift_min}분 앞당긴 ${goAt(r)}에 맞춰 알려 드리고 있어요. 장소나 시각을 바꾸면 앞당긴 시간은 없어져요.` : '';
  if (!r) formOpen('route');
  bdDlg.showModal(); bdDlg.scrollTop = 0;
}
bdDlg.addEventListener('close', () => { if (!$('#b-add').disabled) leftForm(); });
$('#b-open').onclick = () => openRoutine(null);
$('#b-cancel').onclick = () => bdDlg.close();
// 평소 소요시간(분) = 도착 시각 - 출발 시각. 도착이 출발보다 이르면 다음 날 도착으로 봄. 10시간이 넘으면 잘못 넣은 것으로 보고 null
const usualOf = () => { const a = $('#b-time').value, z = $('#b-arrive').value, m = a && z ? (toMin(z) - toMin(a) + 1440) % 1440 : 0; return m >= 1 && m <= 600 ? m : null; };
const USUAL_ERR = '출발 시각과 도착 시각을 다시 확인해 주세요. 오전·오후가 바뀌지 않았나요?';
const goAt = r => fromMin(toMin(r.depart_time) - (r.shift_min || 0)); // 앞당겼으면 앞당긴 시각이 새 평소 출발 시각
const arriveOf = r => fromMin(toMin(r.depart_time) + r.baseline_min);
function showUsual() {
  const both = $('#b-time').value && $('#b-arrive').value, u = usualOf(), t = $('#b-arrive-t');
  t.className = both && !u ? 'err' : 'muted';
  t.textContent = !both ? '이 시각에 맞춰 도착할 수 있게 알려 드려요.' : u ? `평소 ${u}분 걸리는 길이에요. 이 시각에 맞춰 도착할 수 있게 알려 드려요.` : USUAL_ERR;
}
$('#b-time').oninput = $('#b-arrive').oninput = showUsual; showUsual();
// 며칠 계속 막혔을 때 출발 시각을 앞당기는 안내(서버 _repeat.js의 canShift와 같은 규칙)
const OVER_DAYS = 3, MAX_SHIFT = 120;
const PICK = {}; // 경로 id → 고르던 분. 화면을 다시 그려도 유지
// 최근 3일 평균을 5분 단위로 올려서 추천하고, 앞뒤 10분까지 고를 수 있게 함
function adviceOf(r) {
  const a = r.delays || [], now = r.shift_min || 0;
  if (!a.length) return null;
  const avg = Math.round(a.reduce((s, x) => s + x.m, 0) / a.length), best = Math.min(MAX_SHIFT, Math.ceil(avg / 5) * 5);
  return { avg, best, list: [-10, -5, 0, 5, 10].map(x => best + x).filter(x => x > now && x > 0 && x <= MAX_SHIFT) };
}
function shiftHTML(r) {
  const n = /O*$/.exec(r.recent || '')[0].length, now = r.shift_min || 0, at = m => fromMin(toMin(r.depart_time) - m), ask = n >= OVER_DAYS && now < MAX_SHIFT, v = adviceOf(r);
  const on = now ? `<p style="margin:0 0 6px;font-size:15px">처음 등록한 ${esc(r.depart_time)}보다 <b>${now}분 앞당긴</b> 시각이에요. 길이 덜 막히면 다시 늦춰 드려요.</p>` : '';
  const min = v && (v.list.includes(PICK[r.id]) ? PICK[r.id] : v.best);
  const box = !ask || !v ? '' : `<div class="safe" style="margin:8px 0"><b>요즘 ${n}일 연속으로 막혔어요</b><br>지난 ${r.delays.length}일 동안 ${now ? '전' : '평소'}보다 평균 ${v.avg - now}분 더 걸렸어요. <b>${v.best - now}분</b> ${now ? '더 ' : ''}앞당기는 걸 추천해요.
      <div class="chips" role="group" aria-label="앞당길 시간" style="margin-top:10px">${v.list.map(m => `<button type="button" data-pick="${r.id}" data-min="${m}" aria-pressed="${m === min}">${m - now}분</button>`).join('')}</div>
      <button type="button" class="pri full" data-shift="${min}" data-rid="${r.id}" style="margin-top:10px">${at(min)}에 출발하도록 바꾸기</button></div>`;
  return on + box + (now ? `<div class="row"><button type="button" data-shift="0" data-rid="${r.id}">원래 시각(${esc(r.depart_time)})으로 되돌리기</button></div>` : '');
}
// 오늘 확인 기록. 카카오가 계산한 소요시간은 저장하지 않아서 시각과 알림 종류만 보여 줌
function checkedText(r) {
  const cs = S.checks.filter(c => c.route_id === r.id), last = cs[cs.length - 1], kind = r.last_alert_date === S.today ? '지연 알림' : r.depart_alert_key === S.today ? '출발 알림' : '';
  if (!last) return '오늘 확인 기록이 아직 없어요.';
  return `오늘 ${hm(new Date(last.checked_at))}에 마지막으로 확인했어요. ${kind ? `오늘은 ${kind}을 보냈어요.` : '알림은 나갈 때가 되면 보내 드려요.'}`;
}
const dayText = ds => DAYS.filter(([v]) => (ds || []).includes(+v)).map(([, t]) => t).join('·');

function renderRoutine() {
  markSet(TH);
  const routes = S.routes.filter(r => r.kind !== 'once');
  const list = $('#b-list');
  if (!routes.length) { list.innerHTML = '<p class="muted">아직 등록한 경로가 없어요. \'+ 경로 등록\'을 눌러 등록해 주세요.</p>'; return; }
  list.innerHTML = routes.map(r => `<div class="route" id="s-${r.id}"><div class="head"><div><b>${esc(r.name)}</b> <span class="muted">${dayText(r.days)} · ${goAt(r)} 출발</span></div>${menuHTML(r.id, r.name, `<button type="button" data-redit="${r.id}">수정</button>${DEL(r.id)}`)}</div>
      <p class="muted" style="margin:0 0 6px">${[r.origin, ...(r.vias || []), r.dest].map(v => esc(nameOf(v))).join(' → ')}</p>
      ${goneHTML([r.origin, ...(r.vias || []), r.dest], '알림을 보낼 수 없어요')}
      ${r.baseline_min == null ? '<p class="err" style="margin:0 0 6px">평소 도착 시각을 넣는 방식으로 바뀌었어요. ⋯ 버튼의 \'수정\'에서 넣어야 알림이 다시 와요.</p>' : `<p style="margin:0 0 6px;font-size:15px">평소 ${goAt(r)} 출발 → ${arriveOf(r)} 도착 (${r.baseline_min + (r.shift_min || 0)}분)</p>
      ${shiftHTML(r)}
      <p class="muted" style="margin:6px 0 0">${checkedText(r)}</p>`}
      ${r.baseline_min == null
        ? ''
        : r.lost ? LOST : `<div class="row"><button data-late="${r.id}">늦으면 메시지 보내기</button></div>`}</div>`).join('');
  if (location.hash === '#routine') learnNames(routes.flatMap(r => [r.origin, ...(r.vias || []), r.dest]), () => { if (!typing() && !openedMenu()) renderRoutine(); });
}
$('#b-list').onclick = async e => {
  const late = e.target.closest('[data-late]'), del = e.target.closest('[data-del]');
  const red = e.target.closest('[data-redit]'), sh = e.target.closest('[data-shift]');
  if (red) openRoutine(S.routes.find(x => x.id === red.dataset.redit));
  const pick = e.target.closest('[data-pick]');
  if (pick) { PICK[pick.dataset.pick] = +pick.dataset.min; renderRoutine(); }
  if (sh) {
    const min = +sh.dataset.shift; sh.disabled = true;
    try {
      const { route: r } = await api('/api/routes', { id: sh.dataset.rid, shift: min }, 'PATCH');
      toast(min ? `이제 평소 출발 시각은 ${goAt(r)}이에요` : `평소 출발 시각을 되돌렸어요(${r.depart_time})`, 4000);
    } catch (err) { toast(err.message, 4000); sh.disabled = false; }
    delete PICK[sh.dataset.rid];
    loadAll();
  }
  if (late) {
    const r = S.routes.find(x => x.id === late.dataset.late);
    aOrigin.set(null); // '지금 약속'에 남아 있던 출발지 대신 현재 위치에서 계산
    openLate({ dest: r.dest, time: arriveOf(r) });
  }
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '한 번 더 누르면 삭제'; return; }
    try { await api(`/api/routes?id=${del.dataset.del}`, null, 'DELETE'); loadAll(); } catch (err) { toast(err.message); }
  }
};
let bAsked = ''; // '그래도 저장할지'를 물어본 입력 내용. 그 뒤 하나라도 바꾸면 다시 확인
$('#b-form').onsubmit = async e => {
  e.preventDefault(); if ($('#b-add').disabled) return;
  const msg = $('#b-msg'), o = bOrigin.get(), d = bDest.get(), id = B.id, name = id ? '저장' : '등록';
  if (!o || !d) { msg.className = 'err'; msg.textContent = '출발지와 도착지를 검색해서 목록에서 골라 주세요.'; return; }
  if (!B.days.size) { msg.className = 'err'; msg.textContent = '요일을 하나 이상 골라 주세요.'; return; }
  const no = t => { msg.className = 'err'; msg.textContent = t; };
  if (bVias.some(v => v.typed())) return no("'꼭 지나는 곳'은 검색해서 목록에서 골라 주세요. 필요 없으면 비워 주세요.");
  if (!$('#b-time').value) return no('평소 출발 시각을 넣어 주세요.');
  if (!$('#b-arrive').value) return no('평소 도착 시각을 넣어 주세요.');
  const usual = usualOf();
  if (!usual) return no(USUAL_ERR);
  const body = {
    kind: 'repeat', name: $('#b-name').value.trim() || '자주 가는 길',
    origin: toSave(o), dest: toSave(d),
    vias: bVias.map(v => v.get()).filter(Boolean).map(toSave),
    depart: $('#b-time').value, days: [...B.days].map(Number), usual
  };
  const key = JSON.stringify(body);
  msg.className = 'muted'; msg.textContent = '갈 수 있는 길인지 확인하는 중…';
  $('#b-add').disabled = true;
  try {
    const { route: r, confirm: c } = await api('/api/routes', { ...body, ...(id ? { id } : {}), sure: bAsked === key }, id ? 'PATCH' : 'POST');
    if (B.id !== id || !bdDlg.open) { if (r) loadAll(); $('#b-add').disabled = false; return; } // 기다리는 동안 창을 닫거나 다른 경로를 열었음
    if (c) {
      bAsked = key;
      no(`카카오 예상은 ${c.est}분인데, 넣으신 시각으로는 ${c.usual}분이에요. ${c.est > c.usual ? '이대로면 막히지 않는 날에도 지연 알림이 올 수 있어요.' : '이대로면 막혀도 지연 알림이 안 올 수 있어요.'} '꼭 지나는 곳'과 시간을 확인해 주세요. 맞다면 한 번 더 '${name}'을 눌러 주세요.`);
      $('#b-add').disabled = false;
      return;
    }
    bAsked = ''; formDone();
    bdDlg.close(); fillRoutine(null); B.id = null;
    toast(`${id ? '수정' : '등록'}했어요. ${r.depart_time} 출발, ${arriveOf(r)} 도착을 기준으로 나갈 때를 알려 드려요.`, 4000);
    loadAll();
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
  $('#b-add').disabled = false;
};

/* ---------- 설문 · 불편한 점 보내기 ---------- */
// 언제 보여 줄지는 서버(api/_survey.js)가 정하고, 화면은 앱을 열 때마다 물어봄
const svDlg = $('#sv'), SV = { cur: null, ans: {}, busy: false };
const survey = (act, x, more) => api('/api/log', { survey: x.kind, act, round: x.round, ...more });
// want: 요청 알림을 눌러 열었으면 있음
async function checkSurvey(want) {
  if (!sess || SV.busy || svDlg.open) return;
  SV.busy = true;
  try {
    // 설문을 띄운 채 앱을 껐으면 건너뛴 것으로 셈
    const left = store.get('sv');
    if (left) { store.set('sv', null); if (left.user === sess.user.id && !want) await survey('skip', left); }
    if (want) await survey('open', { kind: 'main' });
    const { survey: x } = await api('/api/log?survey=1');
    if (!x) { if (want) toast('이미 답해 주셨거나 설문 기간이 끝났어요. 고마워요'); }
    else if (sess && !document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) openSurvey(x); // 다른 일을 하는 중이면 다음에 열 때 보여 줌
  } catch (e) {} // 설문을 못 불러와도 앱은 그대로 씀
  SV.busy = false;
}
function openSurvey(x) {
  SV.cur = x; SV.ans = {};
  $('#sv-title').textContent = x.title; $('#sv-msg').textContent = ''; $('#sv-send').disabled = false;
  $('#sv-list').innerHTML = x.questions.map((k, i) => `<div data-q="${k.key}"><label id="sv-q${i}"${k.free ? ` for="sv-a${i}"` : ''}>${esc(k.text)}${k.free ? ' <span class="muted">(선택)</span>' : k.multi ? ' <span class="muted">(중복 선택 가능)</span>' : ''}</label>${k.free ? `<textarea id="sv-a${i}" maxlength="1000" style="min-height:84px"></textarea>` : `<div class="chips" role="group" aria-labelledby="sv-q${i}"></div>${k.write ? `<textarea class="hide" maxlength="1000" aria-label="직접 작성" placeholder="직접 적어 주세요 (선택)" style="min-height:64px;margin-top:8px"></textarea>` : ''}`}</div>`).join('');
  x.questions.forEach(k => { const box = $(`#sv-list [data-q="${k.key}"] .chips`); if (box) chips(box, k.options.map(o => [o, o]), v => k.multi ? (SV.ans[k.key] || []).includes(v) : SV.ans[k.key] === v, v => { const a = SV.ans[k.key] || []; SV.ans[k.key] = !k.multi ? v : a.includes(v) ? a.filter(o => o !== v) : [...a, v]; $('#sv-msg').textContent = ''; showAsked(); }); });
  showAsked();
  store.set('sv', { kind: x.kind, round: x.round, user: sess.user.id });
  if (!svDlg.open) svDlg.showModal();
  svDlg.scrollTop = 0; $('#sv-title').focus();
  survey('show', x).catch(() => {});
}
const isAsked = k => !k.when || k.when.in.includes(SV.ans[k.when.key]);
const writes = k => !!k.write && (SV.ans[k.key] || []).includes(k.write); // '기타(직접 작성)'을 골랐는지
const showAsked = () => SV.cur.questions.forEach(k => {
  const box = $(`#sv-list [data-q="${k.key}"]`); box.classList.toggle('hide', !isAsked(k));
  if (k.write) box.querySelector('textarea').classList.toggle('hide', !writes(k));
});
$('#sv-skip').onclick = () => svDlg.close();
// 보내지 않고 닫으면(건너뛰기, 뒤로 가기, Esc) 건너뛴 것
svDlg.addEventListener('close', () => {
  const x = SV.cur; SV.cur = null; if (!x) return;
  store.set('sv', null); if (sess) survey('skip', x).catch(() => {});
});
$('#sv-form').onsubmit = async e => {
  e.preventDefault(); const x = SV.cur; if (!x || $('#sv-send').disabled) return;
  const none = x.questions.find(k => !k.free && isAsked(k) && !(SV.ans[k.key] || []).length);
  if (none) { $('#sv-msg').textContent = '답하지 않은 질문이 있어요.'; $(`#sv-list [data-q="${none.key}"]`).scrollIntoView({ block: 'center' }); return; }
  const answers = {};
  for (const k of x.questions) if (isAsked(k)) {
    const text = () => $(`#sv-list [data-q="${k.key}"] textarea`).value;
    answers[k.key] = k.free ? text() : SV.ans[k.key];
    if (writes(k)) answers[k.key + '_etc'] = text();
  }
  $('#sv-send').disabled = true; $('#sv-msg').textContent = '';
  const end = t => { if (SV.cur !== x) return; SV.cur = null; store.set('sv', null); svDlg.close(); toast(t); };
  try {
    await survey('answer', x, { answers });
    end('답변을 보냈어요. 고마워요!');
  } catch (err) { if (err.status === 409) end(err.message); else $('#sv-msg').textContent = err.message; }
  $('#sv-send').disabled = false;
};

const fbDlg = $('#fb'), FB = { kind: null };
$('#fb-open').onclick = () => {
  FB.kind = null; $('#fb-msg').textContent = ''; $('#fb-send').disabled = false;
  chips($('#fb-kind'), ['알림', '화면·사용법', '기타'].map(k => [k, k]), v => v === FB.kind, v => { FB.kind = v; $('#fb-msg').textContent = ''; });
  fbDlg.showModal(); fbDlg.scrollTop = 0;
};
$('#fb-no').onclick = () => fbDlg.close();
$('#fb-form').onsubmit = async e => {
  e.preventDefault(); if ($('#fb-send').disabled) return;
  const text = $('#fb-text').value.trim(), msg = $('#fb-msg');
  if (!FB.kind) { msg.textContent = '어떤 점인지 골라 주세요.'; return; }
  if (!text) { msg.textContent = '내용을 적어 주세요.'; return; }
  $('#fb-send').disabled = true; msg.textContent = '';
  try { await api('/api/log', { feedback: { kind: FB.kind, text } }); $('#fb-text').value = ''; fbDlg.close(); toast('보냈어요. 알려 주셔서 고마워요!'); }
  catch (err) { msg.textContent = err.message; }
  $('#fb-send').disabled = false;
};

/* ---------- 앱을 열었을 때 ---------- */
// 처음 열 때, 로그인할 때, 30분 넘게 다른 앱에 있다가 돌아올 때. 잠깐 카톡에 다녀온 것은 새로 연 것으로 보지 않음
const REOPEN = 30 * 60e3;
let hiddenAt = 0, busy = false; // busy: 출발·지연 알림을 눌러 열었으면 바쁠 수 있어서 설문을 띄우지 않음
let wantSurvey = null;
function appOpened() {
  if (!sess) return;
  const v = location.hash.slice(1);
  logDaily('app_open', 'app_open', { tab: VIEWS.includes(v) ? v : 'late' });
  const want = wantSurvey; wantSurvey = null;
  if (!busy || want) checkSurvey(want);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!hiddenAt || Date.now() - hiddenAt < REOPEN) return;
  busy = false; setTimeout(appOpened, 1500); // 알림을 눌러 돌아온 때는 그사이 화면이 새로 열림
});

/* ---------- 가입 동의 · 처음 안내 · 도움말 · 계정 삭제 ---------- */
const csDlg = $('#cs'), gdDlg = $('#gd'), hpDlg = $('#hp'), acDlg = $('#ac');
// 동의 기록이 없는 계정(동의를 받기 전에 가입했거나 가입 확인 메일을 쓴 경우)은 로그인한 뒤에 물어봄. 동의하지 않으면 로그아웃
let csLater = false;
function askConsent(later) {
  csLater = later; $('#cs-yes').textContent = later ? '동의하고 계속하기' : '동의하고 가입';
  $('#cs-title').textContent = later ? '계속하기 전에 확인해 주세요' : '가입 전에 확인해 주세요';
  $('#cs-out').textContent = later ? '동의하지 않으면 로그아웃돼요.' : '동의하지 않아도 되지만, 그러면 가입할 수 없어요.';
  csDlg.showModal(); csDlg.scrollTop = 0;
}
$('#cs-no').onclick = () => csDlg.close();
$('#cs-yes').onclick = async e => {
  if (!csLater) { csDlg.close(); return doAuth('signup'); }
  const b = e.currentTarget; b.disabled = true;
  try { await api('/api/alerts', { consent: true }, 'PUT'); AL.consent = true; csDlg.close(); firstGuide(); } catch (err) { toast(err.message); }
  b.disabled = false;
};
csDlg.addEventListener('close', () => { if (csLater && sess && !AL.consent) $('#logout').click(); });

const G = { list: [], i: 0, os: isIOS ? 'ios' : 'android', msg: '' };
const INSTALL = {
  android: ['<b>크롬(Chrome)</b>으로 이 주소를 열어요', '오른쪽 위 <b>점 세 개(⋮)</b>를 눌러요', '<b>설치 및 바로가기 만들기</b>를 누르고 <b>설치</b>를 골라요'],
  ios: ['<b>사파리(Safari)</b>로 이 주소를 열어요', '<b>공유 버튼</b>(네모에서 위로 나가는 화살표)을 눌러요. 안 보이면 <b>점 세 개(···)</b>를 먼저 눌러요', "<b>홈 화면에 추가</b>를 누르고, '웹 앱으로 열기'가 켜져 있는지 확인한 뒤 <b>추가</b>를 눌러요", '홈 화면의 <b>출발 알림</b>을 열고 다시 로그인해요']
};
const copyAddr = async () => { try { await navigator.clipboard.writeText(location.origin); toast('주소를 복사했어요'); } catch (e) { toast('복사하지 못했어요. 주소창에서 복사해 주세요'); } };
const installHTML = os => `<ol class="steps">${INSTALL[os].map(x => `<li>${x}</li>`).join('')}</ol>`;
const PAGES = {
  team: () => `<div class="team">고려대학교 의과대학 PULSE Team 09</div><h2>안녕하세요!<br>'출발 알림'을 만든<br>Team 09예요</h2>
    <p>PULSE는 AI 서비스 개발학교예요. 저희는 AI Agent를 활용해 실생활의 불편을 해결하는 비영리 프로젝트를 하고 있어요.</p>
    <p>바쁘게 오가는 하루 속에서 여러분의 소중한 시간을 지켜 드리고 싶어요. 이용해 주셔서 진심으로 감사합니다.</p>`,
  what: () => `<h2>언제 출발할지,<br>대신 확인해 드려요</h2><p>지도 앱에서 시간을 바꿔 가며 찾아보지 않아도 돼요. 약속만 넣으면 출발할 때를 알려 드려요.</p>
    <div class="push-ex"><img src="/icon-192.png" alt=""><div><b>오후 7:00 저녁 약속</b><span>오후 6:10~6:15에 출발하는 걸 추천해요</span></div></div><p class="tiny">알림 예시예요.</p>
    <p>이동 시간과 교통 상황은 <b>카카오맵 길찾기 정보</b>를 바탕으로 계산해요.</p>`,
  tabs: () => `<h2>상황에 맞는 탭을 고르세요</h2><ul class="tabs3"><li><b>지금 약속</b><span>오늘 곧 있을 약속을 바로 계산해요</span></li><li><b>일정</b><span>약속을 미리 넣어 두면 출발할 때 알려 드려요</span></li><li><b>자주 가는 길</b><span>차로 늘 가는 길의 교통을 보고 나갈 때를 알려 드려요</span></li></ul>`,
  late: () => `<h2>늦을 것 같을 때도<br>도와드려요</h2><p>'일정'에서 <b>늦을 것 같아요</b>를 누르세요.</p><ul class="tabs3"><li><b>상대에게 알리기</b><span>보낼 메시지를 바로 만들어 드려요</span></li><li><b>뒤 일정 미루기</b><span>다음 약속을 몇 시로 미루면 좋을지 계산해 드려요</span></li></ul>`,
  install: () => `<h2>휴대폰에 앱으로<br>설치해 보세요</h2><p>홈 화면에서 바로 열 수 있어요.${G.os === 'ios' ? ' <b>아이폰은 설치해야 알림이 와요.</b>' : ''}</p>
    <div class="chips" id="gd-os" role="group" aria-label="휴대폰 종류" style="margin-top:14px"></div>${installHTML(G.os)}<button type="button" class="full" id="gd-copy" style="margin-top:8px">주소 복사</button><p class="tiny">카카오톡에서 열었다면 주소를 복사해서 ${G.os === 'ios' ? '사파리' : '크롬'}에 붙여 넣으세요.</p>`,
  push: () => {
    const h = "<h2>마지막으로,<br>알림을 켜 주세요</h2><p>알림을 켜야 출발할 때를 알려 드릴 수 있어요. 출발·지연 알림과 가끔 드리는 설문 요청에만 써요.</p>";
    if (pushOn) return h + '<p class="safe good">알림이 켜져 있어요. 준비가 끝났어요!</p>';
    if (pushWhy === 'off') return h + `<button type="button" class="pri full" id="gd-push">알림 켜기</button><p class="muted">휴대폰이 물어보면 '허용'을 눌러 주세요. 설정에서 언제든 끌 수 있어요.</p><p class="err" aria-live="polite">${esc(G.msg)}</p>`;
    if (pushWhy === 'ios') return h + '<p class="safe">아이폰은 홈 화면에 설치한 앱에서 켤 수 있어요. 앞 화면의 방법대로 설치하고 열면 다시 안내해 드릴게요.</p>';
    return h + `<p class="safe">${esc(PUSH_OFF[pushWhy] || '알림 상태를 확인하고 있어요.')}</p>`;
  }
};
function drawGuide(focus) {
  const k = G.list[G.i], last = G.i === G.list.length - 1;
  $('#gd-body').innerHTML = PAGES[k](); $('#gd-body h2').id = 'gd-title'; $('#gd-body h2').tabIndex = -1;
  $('#gd-n').textContent = G.list.length > 1 ? `${G.i + 1} / ${G.list.length}` : '';
  $('#gd-skip').classList.toggle('hide', last); $('#gd-prev').classList.toggle('hide', G.i === 0);
  const on = k !== 'push' || pushOn || pushWhy !== 'off';
  $('#gd-next').textContent = last ? (on ? '시작하기' : '나중에 켜고 시작하기') : '다음'; $('#gd-next').className = on ? 'pri' : 'ghost';
  if (k === 'install') {
    chips($('#gd-os'), [['android', '안드로이드'], ['ios', '아이폰']], v => v === G.os, v => { G.os = v; setTimeout(drawGuide); });
    $('#gd-copy').onclick = copyAddr;
  }
  const p = $('#gd-push'); if (p) p.onclick = async () => { p.disabled = true; G.msg = ''; try { await enablePush(); } catch (e) { G.msg = e.message; } await pushState(); if (gdDlg.open) drawGuide(); };
  if (focus) { gdDlg.scrollTop = 0; $('#gd-title').focus(); }
}
async function openGuide(only) {
  G.list = only || ['team', 'what', 'tabs', 'late', ...(isApp() ? [] : ['install']), 'push']; G.i = 0; G.msg = '';
  if (!gdDlg.open) gdDlg.showModal();
  drawGuide(true); await pushState(); if (gdDlg.open && G.list[G.i] === 'push') drawGuide();
}
$('#gd-next').onclick = () => { if (G.i === G.list.length - 1) gdDlg.close(); else { G.i++; drawGuide(true); } };
$('#gd-prev').onclick = () => { G.i--; drawGuide(true); };
// 아이폰은 설치해야 알림을 켤 수 있어서, 건너뛰어도 설치 화면은 보여 줌
const skipTo = () => { const n = G.list.indexOf('install'); return isIOS && n > G.i ? n : G.list.length - 1; };
$('#gd-skip').onclick = () => { G.i = skipTo(); drawGuide(true); };
gdDlg.addEventListener('close', () => { if (isApp()) store.set('guideApp', true); if (sess && !AL.guide) { AL.guide = true; api('/api/alerts', { guide: true }, 'PUT').catch(() => {}); } });
// 처음 로그인했으면 안내를, 아이폰 홈 화면 앱을 처음 열었으면 알림 화면만 보여 줌
async function firstGuide() {
  if (!sess || !(await loadAlerts()) || document.querySelector('dialog[open]')) return;
  if (AL.consent === false) return askConsent(true);
  if (AL.guide === false) return openGuide();
  if (isIOS && isApp() && !store.get('guideApp')) { await pushState(); if (!pushOn) openGuide(['push']); }
}

const li = a => `<ul class="pts">${a.map(x => `<li>${x}</li>`).join('')}</ul>`;
const HELP = [
  ['출발 알림은 이런 앱이에요', [
    ['지도 앱과 무엇이 다른가요?', '<p>지도 앱은 내가 찾아볼 때 알려 주지만, 출발 알림은 약속을 한 번 넣어 두면 먼저 알려 드려요.</p>' + li(['출발 전에 이동 시간을 다시 확인해요', '주차나 건물 이동에 쓸 여유 시간까지 더해요', '늦을 때 보낼 메시지를 만들고, 뒤 일정을 미룰 시각도 계산해요'])],
    ['세 탭은 언제 쓰나요?', li(['<b>지금 약속</b>: 오늘 곧 있을 약속 하나', '<b>일정</b>: 미리 넣어 두는 약속', '<b>자주 가는 길</b>: 차로 다니는 출근길처럼 반복되는 길'])],
    ['휴대폰에 앱으로 설치하고 싶어요', `<p>설치하면 홈 화면에서 바로 열 수 있어요. <b>아이폰은 설치해야 알림이 와요.</b></p><p><b>안드로이드</b></p>${installHTML('android')}<p style="margin-top:14px"><b>아이폰</b></p>${installHTML('ios')}<button type="button" class="full" id="hp-copy">주소 복사</button><p style="margin-top:10px">카카오톡에서 열었다면 주소를 복사해서 안드로이드는 크롬, 아이폰은 사파리에 붙여 넣으세요.</p>`]]],
  ['출발 시각과 알림', [
    ['추천 출발 시각은 어떻게 정하나요?', '<p>약속 시각에서 이동 시간과 여유 시간을 빼요.</p><p>예를 들어 약속이 오후 7시, 이동이 35분, 여유 시간이 10분이면 <b>오후 6:10~6:15</b>를 추천해요. 여유 시간은 설정에서 바꿀 수 있어요.</p><p><b>자주 가는 길</b>은 달라요. 평소 출발 시각에서 오늘 더 걸리는 시간만 빼고, 여유 시간은 넣지 않아요. 평소 오전 8시에 나가는데 오늘 15분 더 걸리면 <b>오전 7:45</b>에 나가시라고 알려 드려요.</p>'],
    ['알림은 몇 가지인가요?', li(["<b>출발 알림</b>: 곧 나갈 시간이에요", "<b>지연 알림</b>: 길이 막히니 더 일찍 나가세요"]) + "<p>보통 하나만 와요. 알림을 받은 뒤에 길이 크게 막혀서 늦을 것 같을 때만 지연 알림이 한 번 더 와요.</p><p>길이 풀려서 늦게 나가도 될 때는 따로 알리지 않아요. 알림이 자꾸 바뀌면 헷갈리기 때문이에요. '지금 약속'과 '일정'의 바뀐 시간은 화면에서 볼 수 있어요.</p>"],
    ['알림은 언제 오나요?', li(['<b>자동차·대중교통</b>: 추천 출발 15분 전쯤 출발 알림이 와요. 길이 막히면 그만큼 더 일찍 와요', '<b>도보·자전거</b>: 추천 출발 5분 전쯤', "<b>지금 약속</b>: 계산한 뒤 알림 버튼을 눌러야 와요", "<b>자주 가는 길</b>: 고른 요일마다 나가야 할 시각 15분 전쯤. 많이 막히면 조금 더 이르게 15~25분 전에 알려요(출발 1시간 전부터 확인해요)"])],
    ["대중교통으로 출근하는데 '자주 가는 길'을 쓸 수 있나요?", "<p>'자주 가는 길'은 자동차 전용이에요. '일정'에서 이동 방식을 <b>대중교통</b>으로 고르면 출발할 때를 알려 드려요. 반복 등록은 아직 안 돼서 날마다 넣어야 해요.</p>"],
    ["'자주 가는 길'의 출발 알림과 지연 알림은 무엇이 다른가요?", '<p>하루에 둘 중 하나를 보내 드려요. 그 뒤 10분 이상 더 일찍 나가야 할 만큼 막히면 지연 알림을 한 번 더 보내 드려요.</p>' + li(['<b>출발 알림</b>: 평소와 비슷하거나 조금만 더 걸릴 때', '<b>지연 알림</b>: 평소보다 많이 막힐 때. 더 걸리는 시간만큼 일찍 나가시라고 알려 드려요']) + "<p>몇 분부터 지연 알림을 받을지는 '자주 가는 길' 탭에서 고를 수 있어요.</p>"],
    ["'자주 가는 길'이 날마다 막히면 어떻게 하나요?", "<p>3일 연속으로 많이 막히면 출발 시각을 앞당길지 여쭤봐요. 지난 3일 동안 평균 몇 분 더 걸렸는지 보고 추천해 드리고, 직접 골라야 바뀌어요.</p><p>바꾼 시각이 <b>새 평소 출발 시각</b>이 돼요. 그 뒤에도 많이 막히면 더 앞당길지 다시 여쭤보고, 2일 연속으로 덜 막히면 그만큼 저절로 늦춰 드려요. 처음 등록한 시각보다 늦어지지는 않아요.</p>"],
    ['알림이 오지 않아요', li(['설정에서 알림이 켜져 있는지 확인하고 테스트 알림을 보내 보세요', '아이폰은 홈 화면에 설치한 앱에서 켜야 해요', '휴대폰 설정에서 알림이 차단돼 있지 않은지 확인해 주세요'])],
    ['이동 시간은 어디 정보인가요? 카카오맵과 시간이 달라요', '<p>카카오맵 길찾기 정보를 바탕으로 계산해요. 다만 교통 상황은 계속 바뀌어서, 확인한 때가 다르면 시간도 조금 다를 수 있어요.</p>']]],
  ['알아 두면 편한 기능', [
    ['늦을 것 같으면 어떻게 하나요?', "<p>'일정'에서 <b>늦을 것 같아요</b>를 누르세요. 상대에게 메시지를 보내고 뒤 일정도 미룰 수 있어요. 메시지는 직접 보내기 전까지 전송되지 않아요.</p>"],
    ['이런 기능도 있어요', li(['<b>자주 쓰는 장소</b>: 집, 회사를 저장해 두고 바로 골라요', '<b>시간표</b>: 하루 일정과 이동 시간을 한눈에 봐요', '<b>말투 기억</b>: 저장한 사람에게 쓴 말투를 기억해요', "<b>캘린더 추가</b>: 일정의 ⋯ 버튼에서 구글 캘린더로 보내요"])]]],
  ['개인정보', [
    ['내 정보는 어떻게 지키나요?', '<p>꼭 필요한 정보만 받고, 정해진 기간만 보관해요.</p>' + li(['내 일정은 다른 사용자에게 보이지 않아요', '비밀번호는 알아볼 수 없게 바꿔 저장해서 저희 팀도 볼 수 없어요', '보낸 메시지는 기록하지 않아요. 다음에 쓸 말투만 기억해요', '광고에 쓰거나 다른 곳에 팔지 않아요', '그 밖의 정보는 팀원이 오류를 확인하거나 앱을 고칠 때만 봐요'])],
    ['언제 지워지나요?', "<p>프로젝트가 끝나는 <b>2027년 1월 9일까지만</b> 보관하고 지워요. 그 전에도 설정 맨 아래 <b>계정 삭제</b>로 직접 지울 수 있어요.</p>"],
    ['다른 회사에도 전달되나요?', '<p>길을 찾을 때 카카오에 장소와 이동 정보만 보내요. 이름과 이메일은 보내지 않아요. 저장과 서버 운영에는 Supabase와 Vercel을 이용해요.</p>']]]
];
$('#hp-list').className = 'help';
$('#hp-list').innerHTML = HELP.map(([t, a]) => `<h3>${t}</h3>${a.map(([k, v]) => `<details><summary>${k}</summary><div>${v}</div></details>`).join('')}`).join('');
$('#hp-open').onclick = () => { setDlg.close(); hpDlg.showModal(); hpDlg.scrollTop = 0; log('feature', { name: '도움말' }); };
$('#hp-copy').onclick = copyAddr;
$('#hp-close').onclick = () => hpDlg.close();
$('#hp-tour').onclick = () => { hpDlg.close(); openGuide(); };
$('#ac-open').onclick = () => { setDlg.close(); $('#ac-msg').textContent = ''; acDlg.showModal(); };
$('#ac-no').onclick = () => acDlg.close();
$('#ac-yes').onclick = async e => {
  const b = e.currentTarget; b.disabled = true;
  try { await api('/api/auth', { action: 'delete' }); try { const s = await mySub(); if (s) await s.unsubscribe(); } catch (x) {} acDlg.close(); logout(); toast('계정과 저장된 정보를 지웠어요'); }
  catch (err) { $('#ac-msg').textContent = err.message; }
  b.disabled = false;
};

/* ---------- 시작 ---------- */
const params = new URLSearchParams(location.search), fromAlert = params.get('route'), fromNow = params.get('now'), fromAsk = params.get('survey');
if (fromAlert) {
  P.focus = fromAlert;
  log('open_from_alert', { id: fromAlert, kind: location.hash === '#routine' ? 'route' : 'schedule' });
  history.replaceState(null, '', location.pathname + location.hash);
  setTimeout(() => { const el = document.getElementById('s-' + fromAlert); if (el) el.scrollIntoView({ block: 'center' }); }, 1500);
}
if (fromNow) { log('open_from_alert', { id: fromNow, kind: 'now' }); history.replaceState(null, '', location.pathname + location.hash); }
renderDays();
route();
loadTones();
if (fromNow) openReminder(fromNow); else if (fromAlert) loadAlerts(); else firstGuide();
if (fromAsk) { wantSurvey = fromAsk; history.replaceState(null, '', location.pathname + location.hash); }
busy = !!(fromAlert || fromNow);
leftForm();
appOpened();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

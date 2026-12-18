{
/* ---------- 공통 ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z = n => String(n).padStart(2, '0');
const hm = d => `${z(d.getHours())}:${z(d.getMinutes())}`;
const ko = d => { const h = d.getHours(); return `${h < 12 ? '오전' : '오후'} ${(h % 12) || 12}:${z(d.getMinutes())}`; };
const koHM = s => { const [h, m] = s.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return ko(d); };
const ymd = d => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00`);
const toMin = s => { if (!s) return null; const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fromMin = m => { m = ((m % 1440) + 1440) % 1440; return `${z(Math.floor(m / 60))}:${z(m % 60)}`; };
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const store = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

let device = store.get('device2') || (() => { let d = null; try { d = localStorage.getItem('device'); } catch (e) {} return d; })();
if (!device) device = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9-]/g, '');
store.set('device2', device);

/* ---------- 로그인 세션 ---------- */
let sess = store.get('sess');
async function raw(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `오류가 났어요 (${r.status})`);
  return j;
}
async function token() {
  if (!sess) return null;
  if (sess.expires_at * 1000 - Date.now() < 60e3) {
    try { sess = await raw('/api/auth', { action: 'refresh', refresh_token: sess.refresh_token }); store.set('sess', sess); }
    catch (e) { logout(); return null; }
  }
  return sess.access_token;
}
async function api(path, body, method, retry = true) {
  const t = await token();
  const h = {}; if (body) h['Content-Type'] = 'application/json'; if (t) h.Authorization = 'Bearer ' + t;
  const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && sess && retry) { sess.expires_at = 0; return api(path, body, method, false); }
  if (r.status === 401 && sess) { logout(); }
  if (!r.ok) throw new Error(j.error || `오류가 났어요 (${r.status})`);
  return j;
}
const log = (type, data) => api('/api/log', { device, type, data }).catch(() => {});
function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2400); }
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

/* ---------- 메시지 보내기 버튼 묶음 (지각·일정 미루기 공용) ---------- */
const smsHref = t => (isIOS ? 'sms:&body=' : 'sms:?body=') + encodeURIComponent(t);
function sendRow(id) {
  return `<div class="row">${navigator.share ? `<button class="pri" data-send="share" data-for="${id}">카톡 등으로 보내기</button>` : ''}<a class="btn ${navigator.share ? '' : 'pri'}" data-send="sms" data-for="${id}" href="#">문자로 보내기</a><button data-send="copy" data-for="${id}">복사</button></div>`;
}
async function doSend(btn, text, onSent) {
  const via = btn.dataset.send;
  if (via === 'sms') { btn.href = smsHref(text); onSent(via); return; }
  if (via === 'copy') { try { await navigator.clipboard.writeText(text); toast('복사했어요. 카톡에 붙여 넣으세요'); } catch (e) { toast('글자를 길게 눌러 복사해 주세요'); } onSent(via); return; }
  if (via === 'share') { try { await navigator.share({ text }); onSent(via); } catch (e) {} }
}

/* ---------- 캘린더 ---------- */
function gcal({ title, start, end, place, details }) {
  const f = d => `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}T${z(d.getHours())}${z(d.getMinutes())}00`;
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) + '&dates=' + f(start) + '/' + f(end) + '&ctz=Asia/Seoul&location=' + encodeURIComponent(place || '') + '&details=' + encodeURIComponent(details || '');
}
function icsDownload({ title, start, end, place, details }) {
  const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const e = s => String(s || '').replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Team9//Departure//KO', 'BEGIN:VEVENT', `UID:${Date.now()}@team9`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(start)}`, `DTEND:${f(end)}`, `SUMMARY:${e(title)}`, `LOCATION:${e(place)}`, `DESCRIPTION:${e(details)}`, 'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', `DESCRIPTION:${e(title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/calendar' }));
  a.download = 'departure.ics'; document.body.appendChild(a); a.click(); a.remove();
}
const CAL = {}; // id → 일정 정보
function calRow(id, ev) {
  CAL[id] = ev;
  return `<div class="row"><a class="btn" target="_blank" rel="noopener" data-cal="g" data-id="${id}" href="${esc(gcal(ev))}">구글 캘린더에 추가</a><button type="button" data-cal="ics" data-id="${id}">다른 캘린더(.ics)</button></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cal]'); if (!b) return;
  const ev = CAL[b.dataset.id]; if (!ev) return;
  if (b.dataset.cal === 'ics') icsDownload(ev);
  log('calendar', { type: b.dataset.cal });
});

/* ---------- 장소 선택 ---------- */
function picker(root, { withGeo, placeholder }) {
  root.innerHTML = `<div class="pick"><input type="search" placeholder="${placeholder}" enterkeyhint="search" autocomplete="off">${withGeo ? '<button type="button" class="geo">현재 위치</button>' : ''}</div><div class="sel"></div><ul class="res"></ul>`;
  const inp = root.querySelector('input'), res = root.querySelector('.res'), sel = root.querySelector('.sel');
  let timer, val = null, items = [];
  const set = v => { val = v; sel.innerHTML = v ? `선택됨: <b>${esc(v.name)}</b>` : ''; res.innerHTML = ''; };
  async function search() {
    const q = inp.value.trim();
    if (q.length < 2) { res.innerHTML = ''; return; }
    try {
      items = (await api('/api/search?q=' + encodeURIComponent(q))).items;
      res.innerHTML = items.length
        ? items.map((p, i) => `<li><button type="button" data-i="${i}"><b>${esc(p.name)}</b><small>${esc(p.addr)}</small></button></li>`).join('')
        : '<li class="muted">검색 결과가 없어요</li>';
    } catch (e) { res.innerHTML = `<li class="err">${esc(e.message)}</li>`; }
  }
  res.onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { const p = items[+b.dataset.i]; inp.value = p.name; set(p); } };
  inp.addEventListener('input', () => { val = null; sel.innerHTML = ''; clearTimeout(timer); timer = setTimeout(search, 350); });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); search(); } });
  if (withGeo) root.querySelector('.geo').onclick = async () => {
    sel.textContent = '위치 확인 중…';
    try { const p = await geo(); inp.value = '현재 위치'; set(p); }
    catch (e) { sel.innerHTML = '<span class="err">위치를 가져오지 못했어요. 주소나 장소 이름으로 검색해 주세요.</span>'; }
  };
  return { get: () => val, set: v => { inp.value = v ? v.name : ''; set(v); } };
}

/* ---------- 화면 전환 ---------- */
const VIEWS = ['late', 'plan', 'routine'];
function route() {
  const loggedIn = !!sess;
  $('#v-auth').classList.toggle('hide', loggedIn);
  $('#nav').classList.toggle('hide', !loggedIn);
  $('#who').classList.toggle('hide', !loggedIn);
  const v = location.hash.slice(1);
  const view = VIEWS.includes(v) ? v : 'late';
  for (const x of VIEWS) {
    $('#v-' + x).classList.toggle('hide', !loggedIn || x !== view);
    const t = $('#t-' + x); t.removeAttribute('aria-current'); if (x === view) t.setAttribute('aria-current', 'page');
  }
  $('#push').classList.toggle('hide', !loggedIn || view === 'late');
  if (!loggedIn) return;
  $('#who-email').textContent = sess.user && sess.user.email ? sess.user.email : '';
  if (view !== 'late') { pushState(); loadAll(); }
}
addEventListener('hashchange', route);

/* ---------- 로그인 화면 ---------- */
async function doAuth(action) {
  const msg = $('#au-msg'), email = $('#au-email').value.trim(), password = $('#au-pw').value;
  msg.className = 'muted'; msg.textContent = action === 'signup' ? '가입하는 중…' : '로그인하는 중…';
  try {
    const r = await raw('/api/auth', { action, email, password });
    if (r.confirm) { msg.textContent = '가입 확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인해 주세요.'; return; }
    sess = r; store.set('sess', sess); msg.textContent = '';
    await api('/api/routes', { action: 'claim', device }, 'PUT').catch(() => {});
    log(action, {});
    TONES_LOADED = false; loadTones();
    route();
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
}
$('#auth-form').addEventListener('submit', e => { e.preventDefault(); doAuth('login'); });
$('#au-signup').onclick = () => { if (!$('#auth-form').reportValidity()) return; doAuth('signup'); };
function logout() { sess = null; store.set('sess', null); route(); }
$('#logout').onclick = logout;

/* ---------- 말투 ---------- */
const BUILTIN = [
  ['polite', '정중하게', '{이름}님, 죄송해요. 길이 막혀서 약속 시간보다 {분}분 정도 늦을 것 같아요. {도착}쯤 {장소}에 도착할 예정이에요. 조금만 기다려 주세요.'],
  ['friend', '친구에게', '{이름} 미안해 ㅠㅠ 차가 막혀서 {분}분 정도 늦을 것 같아! {도착}쯤 {장소} 도착해. 먼저 들어가 있어~'],
  ['short', '짧게', '{분}분 정도 늦어요. {도착}쯤 도착해요.']
];
let TONES = [], TONES_LOADED = false;
async function loadTones() {
  if (!sess || TONES_LOADED) return;
  try { TONES = (await api('/api/tones')).tones; TONES_LOADED = true; } catch (e) {}
}
const fill = (tpl, v) => tpl.split('{이름}').join(v.name).split('{장소}').join(v.place).split('{분}').join(String(v.late)).split('{도착}').join(v.eta);
function toneList(contact) {
  const mine = TONES.filter(t => contact && t.contact_name === contact);
  const global = TONES.filter(t => !t.contact_name);
  return [...mine.map(t => ['t:' + t.id, t.label, t.template]), ...BUILTIN, ...global.map(t => ['t:' + t.id, t.label, t.template])];
}

/* ---------- A: 지금 약속 ---------- */
const aDest = picker($('#a-dest'), { placeholder: '예: 강남역, 카페 이름' });
const aOrigin = picker($('#a-origin'), { withGeo: true, placeholder: '비워 두면 현재 위치' });
const A = { tone: null, last: null, edited: false };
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
  let o = aOrigin.get();
  out.innerHTML = '<p class="muted">경로 확인 중…</p>';
  if (!o || o.geo) {
    try { o = await geo(); aOrigin.set(o); }
    catch (e) { if (!o) { out.innerHTML = '<p class="err">현재 위치를 쓸 수 없어요. 출발지를 검색해서 골라 주세요.</p>'; return; } }
  }
  try {
    const r = await api(`/api/eta?ox=${o.x}&oy=${o.y}&dx=${d.x}&dy=${d.y}`);
    const now = new Date(), dur = Math.round(r.sec / 60), eta = new Date(now.getTime() + r.sec * 1000), appt = apptDate();
    const late = Math.ceil((eta - appt) / 60e3);
    A.last = { dur, eta, appt, late, dest: d, at: now }; A.edited = false;
    log('check', { late, dur, appt: hm(appt) });
    await loadTones();
    renderA();
  } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
function vars() { const L = A.last; return { name: $('#a-name').value.trim() || '상대', place: L.dest.name, late: L.late, eta: ko(L.eta) }; }
function renderA() {
  const L = A.last; if (!L) return;
  const contact = $('#a-name').value.trim();
  const v = vars();
  let h = `<p class="muted">${esc(v.place)} · ${ko(L.appt)} 약속</p>
    <div class="big ${L.late > 0 ? 'late' : 'good'}">${L.late > 0 ? `약 ${L.late}분 늦어요` : L.late === 0 ? '딱 맞게 도착해요' : `${-L.late}분 여유 있어요`}</div>
    <p class="muted">지금 출발하면 ${ko(L.eta)} 도착 · 차로 ${L.dur}분 (${ko(L.at)} 기준)</p>`;
  const leave = L.late > 0 ? L.at : new Date(L.appt - L.dur * 60e3);
  if (L.late > 0) {
    const list = toneList(contact);
    if (!A.tone || !list.some(t => t[0] === A.tone)) A.tone = list[0][0];
    const tpl = list.find(t => t[0] === A.tone)[2];
    h += `<div class="box"><b>상대에게 미리 알리기</b>
      <div class="chips" id="a-tone" style="margin-top:10px"></div>
      <textarea id="a-text" aria-label="보낼 메시지" style="margin-top:10px">${esc(fill(tpl, v))}</textarea>
      ${sendRow('late')}
      <div class="inline"><input type="text" id="a-tlabel" placeholder="이 문장을 말투로 저장 (예: 회사용)" maxlength="20"><button id="a-tsave" type="button">저장</button></div>
      <p class="muted" style="font-size:13px;margin:6px 0 0">${contact ? `문장을 고쳐서 보내면 '${esc(contact)}에게 쓴 말투'로 기억해 둬요.` : '만날 사람 이름을 넣으면 그 사람에게 쓴 말투를 기억해 둬요.'}</p></div>`;
  } else {
    h += `<div class="box">늦지 않으려면 <b>${ko(leave)}</b>까지 출발하세요.</div>`;
  }
  h += `<div class="box"><b>출발 시각을 캘린더에 공유</b>${calRow('a', { title: `출발 → ${v.place} (${ko(L.appt)} 약속)`, start: leave, end: new Date(leave.getTime() + L.dur * 60e3), place: v.place, details: `차로 약 ${L.dur}분 · 출발 알림 앱에서 계산` })}</div>`;
  h += '<button class="ghost full" id="a-again">다시 확인</button>';
  $('#a-out').innerHTML = h;
  $('#a-again').onclick = checkA;
  if (L.late <= 0) return;
  chips($('#a-tone'), toneList(contact).map(t => [t[0], t[1]]), x => x === A.tone, x => { A.tone = x; A.edited = false; renderA(); });
  const ta = $('#a-text');
  ta.oninput = () => { A.edited = true; };
  $('#a-tsave').onclick = async () => {
    const label = $('#a-tlabel').value.trim(); if (!label) { toast('말투 이름을 적어 주세요'); return; }
    try { await api('/api/tones', { action: 'save', label, text: ta.value, vars: vars() }); TONES_LOADED = false; await loadTones(); toast(`'${label}' 말투를 저장했어요`); renderA(); } catch (e) { toast(e.message); }
  };
}
$('#a-out').addEventListener('click', e => {
  const b = e.target.closest('[data-send][data-for="late"]'); if (!b) return;
  if (b.dataset.send !== 'sms') e.preventDefault();
  const ta = $('#a-text'), contact = $('#a-name').value.trim();
  doSend(b, ta.value, async via => {
    log('send', { via, tone: A.tone, edited: A.edited, late: A.last.late });
    try {
      const r = await api('/api/tones', { action: 'sent', contact, tone: A.tone, text: ta.value, via, edited: A.edited, vars: vars() });
      if (r.remembered) { TONES_LOADED = false; await loadTones(); toast(`'${r.remembered}'을 기억했어요`); }
    } catch (err) {}
  });
});
$('#a-check').onclick = checkA;
$('#a-name').addEventListener('input', () => { if (A.last && !A.edited) renderA(); });
function openLate({ dest, time, name }) {
  aDest.set(dest); $('#a-time').value = time; if (name !== undefined) $('#a-name').value = name || '';
  location.hash = 'late'; checkA();
}

/* ---------- 알림 ---------- */
function b64ToU8(b64) { const p = '='.repeat((4 - b64.length % 4) % 4); const r = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); }
async function pushState() {
  const box = $('#push');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    box.innerHTML = isIOS && !standalone
      ? '<h2>알림을 받으려면</h2><p>아이폰은 홈 화면에 추가한 앱에서만 알림을 받을 수 있어요.</p><ol class="muted"><li>사파리 아래쪽 공유 버튼을 누르세요</li><li>\'홈 화면에 추가\'를 고르세요</li><li>홈 화면의 \'출발 알림\' 아이콘으로 다시 열어 주세요</li></ol>'
      : '<h2>알림을 쓸 수 없어요</h2><p class="muted">크롬이나 사파리 최신 버전에서 열어 주세요.</p>';
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      api('/api/subscribe', { device, sub: sub.toJSON() }).catch(() => {});
      box.innerHTML = '<h2>알림이 켜져 있어요</h2><p class="muted">등록한 일정이나 경로가 평소보다 막히면 출발 전에 알려 드려요.</p><button class="ghost full" id="push-test">테스트 알림 보내기</button>';
      $('#push-test').onclick = async () => { try { await api('/api/test-push', {}); toast('테스트 알림을 보냈어요'); } catch (e) { toast(e.message); } };
    } else if (Notification.permission === 'denied') {
      box.innerHTML = '<h2>알림이 차단되어 있어요</h2><p class="muted">휴대폰 설정에서 이 앱(또는 브라우저)의 알림을 허용해 주세요.</p>';
    } else {
      box.innerHTML = '<h2>알림 켜기</h2><p class="muted">일정이나 경로가 평소보다 막히면 출발 전에 알림으로 알려 드려요.</p><button class="pri full" id="push-on">알림 켜기</button>';
      $('#push-on').onclick = async () => {
        try {
          if (await Notification.requestPermission() !== 'granted') return pushState();
          const { vapid } = await api('/api/config');
          if (!vapid) throw new Error('서버에 알림 키가 설정되지 않았어요');
          const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid) });
          await api('/api/subscribe', { device, sub: s.toJSON() });
          log('push_on', {}); toast('알림을 켰어요');
        } catch (e) { toast(e.message); }
        pushState();
      };
    }
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

/* ---------- 데이터 ---------- */
const S = { routes: [], checks: [], today: ymd(new Date()) };
async function loadAll() {
  try {
    const r = await api('/api/routes');
    Object.assign(S, r);
    renderPlan(); renderRoutine();
  } catch (e) {
    $('#p-list').innerHTML = $('#b-list').innerHTML = `<p class="err">${esc(e.message)}</p>`;
  }
}
function bars(r) {
  const cs = S.checks.filter(c => c.route_id === r.id);
  if (!cs.length) return '';
  const mx = Math.max(r.baseline_min * 1.8, ...cs.map(c => c.predicted_min));
  return cs.map(c => `<div class="br"><span class="muted">${hm(new Date(c.checked_at))}</span><div class="track"><div class="fill ${c.alerted || c.delta_min >= r.threshold_min ? 'hot' : ''}" style="width:${Math.min(100, c.predicted_min / mx * 100)}%"></div><div class="base" style="left:${r.baseline_min / mx * 100}%"></div></div><span>${c.predicted_min}분</span></div>`).join('') + '<p class="muted" style="font-size:12px;margin:4px 0 0">오늘 확인 기록 · 세로선은 평소 소요시간</p>';
}

/* ---------- C: 일정 ---------- */
function cascade(list, idx, delay) {
  const out = []; let shift = delay;
  for (let i = idx + 1; i < list.length && shift > 0; i++) {
    const prev = list[i - 1], cur = list[i];
    if (!cur.from_prev) break;
    const assumed = !prev.end_time;
    const prevEnd = (prev.end_time ? toMin(prev.end_time) : toMin(prev.arrive_time) + 60) + shift;
    const late = prevEnd + cur.baseline_min - toMin(cur.arrive_time);
    if (late <= 0) break;
    const to = Math.ceil((toMin(cur.arrive_time) + late) / 5) * 5;
    out.push({ id: cur.id, title: cur.name, from: cur.arrive_time, to: fromMin(to), late, assumed, contact: cur.contact_name || '' });
    shift = to - toMin(cur.arrive_time);
  }
  return out;
}
const pDest = picker($('#p-dest'), { placeholder: '예: 회사, 식당 이름' });
const pOrigin = picker($('#p-origin'), { withGeo: true, placeholder: '예: 집, 현재 위치' });
const P = { win: '2', th: '10', postpone: {} };
$('#p-date').value = ymd(new Date());
{ const t = new Date(Date.now() + 90 * 60e3); t.setMinutes(Math.ceil(t.getMinutes() / 10) * 10, 0, 0); $('#p-arrive').value = hm(t); }
chips($('#p-win'), [['1', '1시간 전'], ['2', '2시간 전'], ['3', '3시간 전']], v => v === P.win, v => { P.win = v; });
chips($('#p-th'), [['5', '+5분'], ['10', '+10분'], ['15', '+15분'], ['20', '+20분']], v => v === P.th, v => { P.th = v; });
$('#p-fromprev').onchange = () => $('#p-origin-wrap').classList.toggle('hide', $('#p-fromprev').checked);

function dayLabel(d) {
  const t = new Date(); const tm = new Date(Date.now() + 864e5);
  if (d === ymd(t)) return '오늘'; if (d === ymd(tm)) return '내일';
  const x = at(d, '12:00'); return `${x.getMonth() + 1}월 ${x.getDate()}일 (${'일월화수목금토'[x.getDay()]})`;
}
function dayList(date) { return S.routes.filter(r => r.kind === 'once' && r.date === date).sort((a, b) => a.arrive_time.localeCompare(b.arrive_time)); }
function renderPlan() {
  const once = S.routes.filter(r => r.kind === 'once');
  if (!once.length) { $('#p-list').innerHTML = '<p class="muted">아직 일정이 없어요. 아래에서 추가해 주세요.</p>'; return; }
  const dates = [...new Set(once.map(r => r.date))].sort();
  $('#p-list').innerHTML = dates.map(date => {
    const list = dayList(date);
    return `<div class="day">${dayLabel(date)}</div>` + list.map((r, i) => {
      const prev = list[i - 1];
      let warn = '';
      if (r.from_prev && prev) {
        const gap = (prev.end_time ? toMin(prev.end_time) : toMin(prev.arrive_time) + 60) + r.baseline_min - toMin(r.arrive_time);
        if (gap > 0) warn = `<p class="err" style="margin:4px 0">앞 일정이 끝나고 바로 가도 약 ${gap}분 늦어요${prev.end_time ? '' : ' (앞 일정 1시간 가정)'}. 시간을 조정해 보세요.</p>`;
      }
      const start = at(r.date, r.depart_time), arrive = at(r.date, r.arrive_time);
      return `<div class="route" id="s-${r.id}"><b>${esc(r.name)}</b> <span class="muted">${esc(r.arrive_time)}${r.end_time ? '~' + esc(r.end_time) : ''}</span>
        <p class="muted" style="margin:2px 0 6px">${r.from_prev ? '앞 일정 장소' : esc(r.origin_name)} → ${esc(r.dest_name)}${r.contact_name ? ' · ' + esc(r.contact_name) : ''}</p>
        <p style="margin:0 0 6px;font-size:15px">추천 출발 <b>${esc(r.depart_time)}</b> · 차로 약 ${r.baseline_min}분 · +${r.threshold_min}분 이상 막히면 알림</p>
        ${warn}${bars(r)}
        <div class="row">${r.date === S.today ? `<button data-now="${r.id}">지금 출발하면?</button>` : ''}<button class="ghost" data-del="${r.id}">삭제</button></div>
        ${calRow('s' + r.id, { title: `출발 → ${r.name}`, start, end: arrive, place: r.dest_name, details: `${r.arrive_time} 약속 · 차로 약 ${r.baseline_min}분` })}
        <div id="now-${r.id}"></div></div>`;
    }).join('');
  }).join('');
}
function cascadeHTML(r, list, delay) {
  const cs = cascade(list, list.findIndex(x => x.id === r.id), delay);
  if (!cs.length) return list.some((x, i) => i > list.indexOf(r) && x.from_prev) ? '<p class="muted">뒤 일정은 그대로 둬도 괜찮아요.</p>' : '';
  log('cascade', { delay, count: cs.length });
  return '<p><b>뒤 일정은 이렇게 미루는 걸 추천해요</b></p>' + cs.map(c => {
    P.postpone[c.id] = `${c.contact || ''}${c.contact ? '님, ' : ''}앞 일정이 늦어져서 ${c.title} 약속을 ${koHM(c.from)}에서 ${koHM(c.to)}로 미뤄도 괜찮을까요? 죄송해요.`;
    return `<div class="box" style="margin-top:8px"><p>'${esc(c.title)}' ${esc(c.from)} → <b class="late">${esc(c.to)}</b> <span class="muted">(약 ${c.late}분 늦어짐${c.assumed ? ', 앞 일정 1시간 가정' : ''})</span></p>
      <div class="row"><button class="pri" data-move="${c.id}" data-to="${c.to}">${esc(c.to)}로 바꾸기</button></div>
      <textarea id="pp-${c.id}" aria-label="일정 미루기 메시지" style="min-height:80px;margin-top:8px">${esc(P.postpone[c.id])}</textarea>
      ${sendRow('pp-' + c.id)}</div>`;
  }).join('');
}
$('#p-list').addEventListener('click', async e => {
  const now = e.target.closest('[data-now]'), del = e.target.closest('[data-del]'), mv = e.target.closest('[data-move]'), snd = e.target.closest('[data-send]'), late = e.target.closest('[data-late]');
  if (now) {
    const r = S.routes.find(x => x.id === now.dataset.now), box = $('#now-' + r.id), list = dayList(r.date);
    box.innerHTML = '<div class="casc"><p class="muted">현재 위치에서 확인 중…</p></div>';
    let o; try { o = await geo(); } catch (err) { o = { x: r.origin_x, y: r.origin_y }; }
    try {
      const t = await api(`/api/eta?ox=${o.x}&oy=${o.y}&dx=${r.dest_x}&dy=${r.dest_y}`);
      const eta = new Date(Date.now() + t.sec * 1000), lateMin = Math.ceil((eta - at(r.date, r.arrive_time)) / 60e3);
      let h = `<div class="casc"><p>지금 출발하면 <b>${ko(eta)}</b> 도착 · 차로 ${Math.round(t.sec / 60)}분</p>`;
      if (lateMin > 0) {
        h += `<p class="late"><b>약 ${lateMin}분 늦어요</b></p>${r.contact_name ? `<div class="row"><button data-late="${r.id}">${esc(r.contact_name)}에게 늦는다고 알리기</button></div>` : `<div class="row"><button data-late="${r.id}">늦는다고 알리기</button></div>`}`;
        h += cascadeHTML(r, list, lateMin);
      } else h += `<p class="good"><b>${-lateMin}분 여유 있어요</b></p>`;
      box.innerHTML = h + '</div>';
    } catch (err) { box.innerHTML = `<div class="casc err">${esc(err.message)}</div>`; }
  }
  if (late) {
    const r = S.routes.find(x => x.id === late.dataset.late);
    openLate({ dest: { name: r.dest_name, x: r.dest_x, y: r.dest_y }, time: r.arrive_time, name: r.contact_name || '' });
  }
  if (mv) {
    try { await api('/api/routes', { id: mv.dataset.move, arrive_time: mv.dataset.to }, 'PATCH'); log('schedule_move', {}); toast(`${mv.dataset.to}로 바꿨어요`); loadAll(); } catch (err) { toast(err.message); }
  }
  if (snd && snd.dataset.for.startsWith('pp-')) {
    if (snd.dataset.send !== 'sms') e.preventDefault();
    const id = snd.dataset.for.slice(3), text = $('#pp-' + id).value, r = S.routes.find(x => x.id === id);
    doSend(snd, text, via => { log('send', { via, tone: 'postpone' }); api('/api/tones', { action: 'sent', contact: r ? r.contact_name : '', tone: 'postpone', text, via, edited: false }).catch(() => {}); });
  }
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '한 번 더 누르면 삭제'; return; }
    try { await api(`/api/routes?id=${del.dataset.del}`, null, 'DELETE'); loadAll(); } catch (err) { toast(err.message); }
  }
});
$('#p-add').onclick = async () => {
  const msg = $('#p-msg'), d = pDest.get(), fromPrev = $('#p-fromprev').checked, o = pOrigin.get();
  const fail = t => { msg.className = 'err'; msg.textContent = t; };
  if (!d) return fail('도착지를 검색해서 목록에서 골라 주세요.');
  if (!fromPrev && !o) return fail('출발지를 골라 주세요. 앞 일정에서 이어진다면 체크박스를 켜 주세요.');
  if (!$('#p-date').value || !$('#p-arrive').value) return fail('날짜와 약속 시각을 넣어 주세요.');
  msg.className = 'muted'; msg.textContent = '이동 시간을 계산하는 중…'; $('#p-add').disabled = true;
  try {
    const { route: r } = await api('/api/routes', {
      kind: 'once', name: $('#p-title').value.trim() || '약속', date: $('#p-date').value, arrive: $('#p-arrive').value, end: $('#p-end').value || null,
      contact: $('#p-contact').value.trim(), from_prev: fromPrev, origin: o ? { name: o.name, x: o.x, y: o.y } : null, dest: { name: d.name, x: d.x, y: d.y },
      window: +P.win, threshold: +P.th
    });
    log('schedule_add', { from_prev: r.from_prev, baseline: r.baseline_min });
    msg.textContent = `추가했어요. ${r.depart_time}에 출발하면 돼요(차로 약 ${r.baseline_min}분). 다음 일정도 이어서 추가할 수 있어요.`;
    // 다음 일정 입력 준비: 끝나는 시각 이후로, 앞 일정 장소에서 출발
    $('#p-title').value = ''; $('#p-contact').value = ''; pDest.set(null);
    if (r.end_time) { $('#p-arrive').value = fromMin(toMin(r.end_time) + 60); }
    $('#p-end').value = ''; $('#p-fromprev').checked = true; $('#p-origin-wrap').classList.add('hide');
    loadAll();
  } catch (e) { fail(e.message); }
  $('#p-add').disabled = false;
};

/* ---------- B: 자주 가는 길 ---------- */
const DAYS = [['1', '월'], ['2', '화'], ['3', '수'], ['4', '목'], ['5', '금'], ['6', '토'], ['0', '일']];
const B = { days: new Set(['1', '2', '3', '4', '5']), win: '2', th: '10' };
chips($('#b-days'), DAYS, v => B.days.has(v), v => { B.days.has(v) ? B.days.delete(v) : B.days.add(v); });
chips($('#b-win'), [['1', '1시간 전'], ['2', '2시간 전'], ['3', '3시간 전']], v => v === B.win, v => { B.win = v; });
chips($('#b-th'), [['5', '+5분'], ['10', '+10분'], ['15', '+15분'], ['20', '+20분']], v => v === B.th, v => { B.th = v; });
const bOrigin = picker($('#b-origin'), { withGeo: true, placeholder: '예: 집 주소, 아파트 이름' });
const bDest = picker($('#b-dest'), { placeholder: '예: 회사, 학교' });
const dayText = ds => DAYS.filter(([v]) => (ds || []).includes(+v)).map(([, t]) => t).join('·');

function renderRoutine() {
  const routes = S.routes.filter(r => r.kind !== 'once');
  const list = $('#b-list');
  if (!routes.length) { list.innerHTML = '<p class="muted">아직 등록한 경로가 없어요. 아래에서 등록해 주세요.</p>'; return; }
  list.innerHTML = routes.map(r => `<div class="route" id="s-${r.id}"><b>${esc(r.name)}</b> <span class="muted">${dayText(r.days)} · ${esc(r.depart_time)} 출발</span>
      <p class="muted" style="margin:2px 0 6px">${esc(r.origin_name)} → ${esc(r.dest_name)}</p>
      <p style="margin:0 0 6px;font-size:15px">평소 ${r.baseline_min}분 · 출발 ${r.window_hours}시간 전부터 10분마다 확인 · +${r.threshold_min}분 이상이면 알림</p>
      ${bars(r) || '<p class="muted" style="margin:6px 0 0">오늘 확인 기록이 아직 없어요.</p>'}
      <div class="row"><button data-late="${r.id}">늦으면 메시지 보내기</button><button class="ghost" data-del="${r.id}">삭제</button></div></div>`).join('');
}
$('#b-list').onclick = async e => {
  const late = e.target.closest('[data-late]'), del = e.target.closest('[data-del]');
  if (late) {
    const r = S.routes.find(x => x.id === late.dataset.late);
    openLate({ dest: { name: r.dest_name, x: r.dest_x, y: r.dest_y }, time: fromMin(toMin(r.depart_time) + r.baseline_min) });
  }
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '한 번 더 누르면 삭제'; return; }
    try { await api(`/api/routes?id=${del.dataset.del}`, null, 'DELETE'); log('route_delete', {}); loadAll(); } catch (err) { toast(err.message); }
  }
};
$('#b-add').onclick = async () => {
  const msg = $('#b-msg'), o = bOrigin.get(), d = bDest.get();
  if (!o || !d) { msg.className = 'err'; msg.textContent = '출발지와 도착지를 검색해서 목록에서 골라 주세요.'; return; }
  if (!B.days.size) { msg.className = 'err'; msg.textContent = '요일을 하나 이상 골라 주세요.'; return; }
  msg.className = 'muted'; msg.textContent = '평소 소요시간을 재는 중…';
  $('#b-add').disabled = true;
  try {
    const { route: r } = await api('/api/routes', {
      kind: 'repeat', name: $('#b-name').value.trim() || '자주 가는 길',
      origin: { name: o.name, x: o.x, y: o.y }, dest: { name: d.name, x: d.x, y: d.y },
      depart: $('#b-time').value, days: [...B.days].map(Number), window: +B.win, threshold: +B.th
    });
    log('route_add', { depart: r.depart_time, baseline: r.baseline_min, window: r.window_hours, threshold: r.threshold_min });
    msg.textContent = `등록했어요. 평소 소요시간을 ${r.baseline_min}분으로 잡았어요.`;
    $('#b-name').value = ''; bOrigin.set(null); bDest.set(null);
    loadAll();
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
  $('#b-add').disabled = false;
};

/* ---------- 시작 ---------- */
const fromAlert = new URLSearchParams(location.search).get('route');
if (fromAlert) {
  log('open_from_alert', { route: fromAlert });
  history.replaceState(null, '', location.pathname + location.hash);
  setTimeout(() => { const el = document.getElementById('s-' + fromAlert); if (el) el.scrollIntoView({ block: 'center' }); }, 1500);
}
route();
loadTones();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

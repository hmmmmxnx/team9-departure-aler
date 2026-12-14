{
/* ---------- 공통 ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z = n => String(n).padStart(2, '0');
const hm = d => `${z(d.getHours())}:${z(d.getMinutes())}`;
const ko = d => { const h = d.getHours(); return `${h < 12 ? '오전' : '오후'} ${(h % 12) || 12}:${z(d.getMinutes())}`; };
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

let device = null;
try { device = localStorage.getItem('device'); } catch (e) {}
if (!device) { device = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9-]/g, ''); try { localStorage.setItem('device', device); } catch (e) {} }

async function api(path, body, method) {
  const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `오류가 났어요 (${r.status})`);
  return j;
}
const log = (type, data) => api('/api/log', { device, type, data }).catch(() => {});
function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }
function geo() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('위치를 지원하지 않아요'));
    navigator.geolocation.getCurrentPosition(p => ok({ name: '현재 위치', x: p.coords.longitude, y: p.coords.latitude, geo: true }), no, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
}
function chips(el, list, isOn, onTap) {
  el.innerHTML = list.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${isOn(v)}">${t}</button>`).join('');
  el.onclick = e => { const b = e.target.closest('button'); if (b) { onTap(b.dataset.v); chips(el, list, isOn, onTap); } };
}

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

/* ---------- 탭 ---------- */
function route() {
  const v = location.hash === '#routine' ? 'routine' : 'late';
  $('#v-late').classList.toggle('hide', v !== 'late');
  $('#v-routine').classList.toggle('hide', v !== 'routine');
  $('#t-late').toggleAttribute('aria-current', false); $('#t-routine').toggleAttribute('aria-current', false);
  $(v === 'late' ? '#t-late' : '#t-routine').setAttribute('aria-current', 'page');
  if (v === 'routine') { pushState(); loadRoutes(); }
}
addEventListener('hashchange', route);

/* ---------- A: 지금 약속 ---------- */
const aDest = picker($('#a-dest'), { placeholder: '예: 강남역, 카페 이름' });
const aOrigin = picker($('#a-origin'), { withGeo: true, placeholder: '비워 두면 현재 위치' });
const A = { tone: 'polite', last: null, edited: false };
const TONES = [['polite', '정중하게'], ['friend', '친구에게'], ['short', '짧게']];
{ const t = new Date(Date.now() + 40 * 60e3); t.setMinutes(Math.ceil(t.getMinutes() / 10) * 10, 0, 0); $('#a-time').value = hm(t); }

function apptDate() {
  const [h, m] = ($('#a-time').value || '00:00').split(':').map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d - Date.now() < -6 * 3600e3) d.setDate(d.getDate() + 1); // 이미 한참 지난 시각이면 내일 약속
  return d;
}
function makeMsg(tone, name, place, late, eta) {
  const t = ko(eta);
  if (tone === 'friend') return `${name} 미안해 ㅠㅠ 차가 막혀서 ${late}분 정도 늦을 것 같아! ${t}쯤 ${place} 도착해. 먼저 들어가 있어~`;
  if (tone === 'short') return `${late}분 정도 늦어요. ${t}쯤 도착해요.`;
  return `${name}님, 죄송해요. 길이 막혀서 약속 시간보다 ${late}분 정도 늦을 것 같아요. ${t}쯤 ${place}에 도착할 예정이에요. 조금만 기다려 주세요.`;
}
const smsHref = t => (isIOS ? 'sms:&body=' : 'sms:?body=') + encodeURIComponent(t);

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
    renderA();
  } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

function renderA() {
  const L = A.last; if (!L) return;
  const name = $('#a-name').value.trim() || '상대', place = L.dest.name;
  let h = `<p class="muted">${esc(place)} · ${ko(L.appt)} 약속</p>
    <div class="big ${L.late > 0 ? 'late' : 'good'}">${L.late > 0 ? `약 ${L.late}분 늦어요` : L.late === 0 ? '딱 맞게 도착해요' : `${-L.late}분 여유 있어요`}</div>
    <p class="muted">지금 출발하면 ${ko(L.eta)} 도착 · 차로 ${L.dur}분 (${ko(L.at)} 기준)</p>`;
  if (L.late > 0) {
    const msg = makeMsg(A.tone, name, place, L.late, L.eta);
    h += `<div class="box"><b>상대에게 미리 알리기</b>
      <div class="chips" id="a-tone" style="margin-top:10px"></div>
      <textarea id="a-text" aria-label="보낼 메시지" style="margin-top:10px">${esc(msg)}</textarea>
      <div class="row">
        ${navigator.share ? '<button class="pri" id="a-share">카톡 등으로 보내기</button>' : ''}
        <a class="btn ${navigator.share ? '' : 'pri'}" id="a-sms" href="${smsHref(msg)}">문자로 보내기</a>
        <button id="a-copy">복사</button>
      </div></div>`;
  } else {
    h += `<div class="box">늦지 않으려면 <b>${ko(new Date(L.appt - L.dur * 60e3))}</b>까지 출발하세요.</div>`;
  }
  h += '<button class="ghost full" id="a-again">다시 확인</button>';
  const out = $('#a-out'); out.innerHTML = h;
  $('#a-again').onclick = checkA;
  if (L.late <= 0) return;
  chips($('#a-tone'), TONES, v => v === A.tone, v => { A.tone = v; renderA(); });
  const ta = $('#a-text');
  ta.oninput = () => { A.edited = true; $('#a-sms').href = smsHref(ta.value); };
  const sent = via => log('send', { via, tone: A.tone, edited: A.edited, late: L.late });
  $('#a-sms').onclick = () => sent('sms');
  $('#a-copy').onclick = async () => { try { await navigator.clipboard.writeText(ta.value); toast('복사했어요. 카톡에 붙여 넣으세요'); } catch (e) { ta.select(); toast('글자를 길게 눌러 복사해 주세요'); } sent('copy'); };
  if (navigator.share) $('#a-share').onclick = async () => { try { await navigator.share({ text: ta.value }); sent('share'); } catch (e) {} };
}
$('#a-check').onclick = checkA;
$('#a-name').addEventListener('input', () => { if (A.last && !A.edited) renderA(); });

/* ---------- B: 알림 ---------- */
function b64ToU8(b64) { const p = '='.repeat((4 - b64.length % 4) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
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
      box.innerHTML = '<h2>알림이 켜져 있어요</h2><p class="muted">등록한 경로가 평소보다 막히면 출발 전에 알려 드려요.</p><button class="ghost full" id="push-test">테스트 알림 보내기</button>';
      $('#push-test').onclick = async () => { try { await api('/api/test-push', { device }); toast('테스트 알림을 보냈어요'); } catch (e) { toast(e.message); } };
    } else if (Notification.permission === 'denied') {
      box.innerHTML = '<h2>알림이 차단되어 있어요</h2><p class="muted">휴대폰 설정에서 이 앱(또는 브라우저)의 알림을 허용해 주세요.</p>';
    } else {
      box.innerHTML = '<h2>알림 켜기</h2><p class="muted">경로가 평소보다 막히면 출발 전에 알림으로 알려 드려요.</p><button class="pri full" id="push-on">알림 켜기</button>';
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

/* ---------- B: 경로 ---------- */
const DAYS = [['1', '월'], ['2', '화'], ['3', '수'], ['4', '목'], ['5', '금'], ['6', '토'], ['0', '일']];
const B = { days: new Set(['1', '2', '3', '4', '5']), win: '2', th: '10', routes: [] };
chips($('#b-days'), DAYS, v => B.days.has(v), v => { B.days.has(v) ? B.days.delete(v) : B.days.add(v); });
chips($('#b-win'), [['1', '1시간 전'], ['2', '2시간 전'], ['3', '3시간 전']], v => v === B.win, v => { B.win = v; });
chips($('#b-th'), [['5', '+5분'], ['10', '+10분'], ['15', '+15분'], ['20', '+20분']], v => v === B.th, v => { B.th = v; });
const bOrigin = picker($('#b-origin'), { withGeo: true, placeholder: '예: 집 주소, 아파트 이름' });
const bDest = picker($('#b-dest'), { placeholder: '예: 회사, 학교' });
const dayText = ds => DAYS.filter(([v]) => ds.includes(+v)).map(([, t]) => t).join('·');

async function loadRoutes() {
  const list = $('#b-list');
  try {
    const { routes, checks } = await api('/api/routes?device=' + encodeURIComponent(device));
    B.routes = routes;
    if (!routes.length) { list.innerHTML = '<p class="muted">아직 등록한 경로가 없어요. 아래에서 등록해 주세요.</p>'; return routes; }
    list.innerHTML = routes.map(r => {
      const cs = checks.filter(c => c.route_id === r.id), mx = Math.max(r.baseline_min * 1.8, ...cs.map(c => c.predicted_min));
      const bars = cs.length
        ? cs.map(c => `<div class="br"><span class="muted">${hm(new Date(c.checked_at))}</span><div class="track"><div class="fill ${c.alerted || c.delta_min >= r.threshold_min ? 'hot' : ''}" style="width:${Math.min(100, c.predicted_min / mx * 100)}%"></div><div class="base" style="left:${r.baseline_min / mx * 100}%"></div></div><span>${c.predicted_min}분</span></div>`).join('') + '<p class="muted" style="font-size:12px;margin:4px 0 0">오늘 확인 기록 · 세로선은 평소 소요시간</p>'
        : '<p class="muted" style="margin:6px 0 0">오늘 확인 기록이 아직 없어요.</p>';
      return `<div class="route"><b>${esc(r.name)}</b> <span class="muted">${dayText(r.days)} · ${esc(r.depart_time)} 출발</span>
        <p class="muted" style="margin:2px 0 6px">${esc(r.origin_name)} → ${esc(r.dest_name)}</p>
        <p style="margin:0 0 6px;font-size:15px">평소 ${r.baseline_min}분 · 출발 ${r.window_hours}시간 전부터 10분마다 확인 · +${r.threshold_min}분 이상이면 알림</p>
        ${bars}
        <div class="row"><button data-late="${r.id}">늦으면 메시지 보내기</button><button class="ghost" data-del="${r.id}">삭제</button></div></div>`;
    }).join('');
    return routes;
  } catch (e) { list.innerHTML = `<p class="err">${esc(e.message)}</p>`; return []; }
}
$('#b-list').onclick = async e => {
  const late = e.target.closest('[data-late]'), del = e.target.closest('[data-del]');
  if (late) openLate(B.routes.find(r => r.id === late.dataset.late));
  if (del) {
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = '한 번 더 누르면 삭제'; return; }
    try { await api(`/api/routes?id=${del.dataset.del}&device=${encodeURIComponent(device)}`, null, 'DELETE'); log('route_delete', {}); loadRoutes(); } catch (err) { toast(err.message); }
  }
};
function openLate(r) {
  if (!r) return;
  aDest.set({ name: r.dest_name, x: r.dest_x, y: r.dest_y });
  const [h, m] = r.depart_time.split(':').map(Number); const t = new Date(); t.setHours(h, m + r.baseline_min, 0, 0);
  $('#a-time').value = hm(t);
  location.hash = 'late';
  checkA();
}

$('#b-add').onclick = async () => {
  const msg = $('#b-msg'), o = bOrigin.get(), d = bDest.get();
  if (!o || !d) { msg.className = 'err'; msg.textContent = '출발지와 도착지를 검색해서 목록에서 골라 주세요.'; return; }
  if (!B.days.size) { msg.className = 'err'; msg.textContent = '요일을 하나 이상 골라 주세요.'; return; }
  msg.className = 'muted'; msg.textContent = '평소 소요시간을 재는 중…';
  $('#b-add').disabled = true;
  try {
    const { route: r } = await api('/api/routes', {
      device, name: $('#b-name').value.trim() || '자주 가는 길',
      origin: { name: o.name, x: o.x, y: o.y }, dest: { name: d.name, x: d.x, y: d.y },
      depart: $('#b-time').value, days: [...B.days].map(Number), window: +B.win, threshold: +B.th
    });
    log('route_add', { depart: r.depart_time, baseline: r.baseline_min, window: r.window_hours, threshold: r.threshold_min });
    msg.textContent = `등록했어요. 평소 소요시간을 ${r.baseline_min}분으로 잡았어요.`;
    $('#b-name').value = ''; bOrigin.set(null); bDest.set(null);
    loadRoutes();
  } catch (e) { msg.className = 'err'; msg.textContent = e.message; }
  $('#b-add').disabled = false;
};

/* ---------- 시작 ---------- */
route();
const fromAlert = new URLSearchParams(location.search).get('route');
if (fromAlert) {
  log('open_from_alert', { route: fromAlert });
  history.replaceState(null, '', location.pathname + location.hash);
  loadRoutes();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

'use strict';
// ───────── 기본 도구 ─────────
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'onclick') e.addEventListener('click', ev => {
      if (e._busy) return; // 저장이 끝나기 전 연타로 같은 일이 두 번 실행되지 않게
      const r = v(ev);
      if (r && typeof r.then === 'function') { e._busy = true; r.finally(() => { e._busy = false; }); }
    });
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseYmd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const addDays = (s, n) => { const d = parseYmd(s); if (!d) return ''; d.setDate(d.getDate() + n); return ymd(d); };
const daysTo = s => { const d = parseYmd(s); return d ? Math.round((d - parseYmd(today())) / 864e5) : null; };
const korDate = s => { const d = parseYmd(s); return d ? `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.` : ''; };
const won = n => (Math.round(+n) || 0).toLocaleString('ko-KR');
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
const norm = s => String(s || '').replace(/\s+/g, '');

async function api(method, path, body) {
  const opt = { method, headers: { 'X-VBX': '1' } };
  if (body instanceof FormData) opt.body = body;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, opt); }
  catch { throw new Error('프로그램과 연결이 끊어졌습니다. 창을 닫고 실행파일을 다시 열어 주세요.'); }
  const ct = res.headers.get('Content-Type') || '';
  if (!res.ok) {
    let msg = `요청 실패 (${res.status})`;
    if (ct.includes('json')) { try { msg = (await res.json()).error || msg; } catch {} }
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  if (ct.includes('json')) return res.json();
  return res;
}
async function download(path, body, fallback) {
  const res = await api('POST', path, body);
  const cd = res.headers.get('Content-Disposition') || '';
  let name = fallback;
  const m = /filename\*=utf-8''([^;]+)/i.exec(cd) || /filename="?([^";]+)"?/i.exec(cd);
  if (m) { try { name = decodeURIComponent(m[1]); } catch {} }
  const url = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return name;
}
function toast(msg, err) {
  const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg);
  const box = $('#toasts'); box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), err ? 6000 : 3200);
}
const fail = e => { console.error(e); toast(e.message || String(e), true); };
function modal({ title, body, buttons, wide }) {
  return new Promise(resolve => {
    const wrap = $('#modalWrap');
    const close = v => { wrap.hidden = true; wrap.replaceChildren(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    const box = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'm-h' }, title),
      h('div', { class: 'm-b' }, body),
      h('div', { class: 'm-f' }, buttons.map(b => h('button', { class: 'btn ' + (b.cls || ''), onclick: async () => {
        if (b.onclick) { try { const r = await b.onclick(); if (r === false) return; close(r === undefined ? b.value : r); } catch (e) { fail(e); } }
        else close(b.value);
      } }, b.label))));
    wrap.replaceChildren(box); wrap.hidden = false;
    const f = box.querySelector('.m-f .btn.pri') || box.querySelector('.m-f .btn'); if (f) f.focus();
  });
}
const confirmBox = (title, body, okLabel = '확인', danger) => modal({ title, body, buttons: [{ label: '취소', value: false }, { label: okLabel, value: true, cls: danger ? 'danger' : 'pri' }] });
function field(label, input, cls, req) {
  return h('label', { class: 'f ' + (cls || '') }, h('span', {}, label, req ? h('i', {}, ' *') : null), input);
}
function sel(options, value, attrs) {
  return h('select', attrs, options.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, t); }));
}
function tipOn(el, text) {
  el.addEventListener('mousemove', e => { const t = $('#tip'); t.textContent = text; t.hidden = false; t.style.left = Math.min(e.clientX + 12, innerWidth - t.offsetWidth - 8) + 'px'; t.style.top = (e.clientY - 34) + 'px'; });
  el.addEventListener('mouseleave', () => { $('#tip').hidden = true; });
}

// ───────── 업무 상수 ─────────
const STAGES = ['접수', '현장조사', '사전통지', '시정명령', '시정촉구', '부과예고', '이행강제금 부과', '시정완료', '종결'];
const CLOSED = ['시정완료', '종결'];
const stageCls = s => CLOSED.includes(s) ? 's4' : ['부과예고', '이행강제금 부과'].includes(s) ? 's3' : ['사전통지', '시정명령', '시정촉구'].includes(s) ? 's2' : 's1';
const VTYPES = ['무단증축', '무단신축', '무단용도변경', '무단대수선', '가설건축물', '조경·공지 훼손', '기타'];
const SOURCES = ['민원', '순찰', '항공사진 판독', '타부서 통보', '자진신고', '기타'];
const ARTICLES = ['제11조(건축허가)', '제14조(건축신고)', '제16조(허가·신고사항의 변경)', '제19조(용도변경)', '제20조(가설건축물)', '제22조(건축물의 사용승인)', '제42조(대지의 조경)', '제44조(대지와 도로의 관계)', '제46조(건축선의 지정)', '제47조(건축선에 따른 건축제한)', '제55조(건축물의 건폐율)', '제56조(건축물의 용적률)', '제58조(대지 안의 공지)', '제60조(건축물의 높이 제한)', '제61조(일조 등의 확보를 위한 높이 제한)', '제83조(옹벽 등의 공작물에의 준용)'];
const HKINDS = ['현장조사', '사전통지', '시정명령', '시정촉구', '부과예고', '이행강제금 부과', '시정완료 확인', '민원회신', '기타'];

const DOCS = {
  prior: { name: '시정명령 사전통지', stage: '사전통지', dueLabel: '시정(의견제출)기한', odt: true, title: '위반건축물 시정명령 사전통지({{제목꼬리}})', body:
`1. 귀하의 무궁한 발전을 기원합니다.
2. {{지번}} 내 무단 건축한 건축물은「건축법」{{조항}} 규정을 위반한 건축물로,「건축법」제79조(위반건축물등에 대한 조치등) 제1항에 따라 건축주·공사시공자·현장관리인·소유자·관리자 또는 점유자(이하 “건축주등”)에 해당하는 귀하에게 같은 법 제79조 및「행정절차법」제21조(처분의사전통지)에 따라 원상복구(자진철거 등)토록 시정명령 사전통지하오니 {{시정기한}}까지 시정 조치하여 주시고 위반사항이 해당내용과 상이할 경우(위반면적, 행위년도 등) 우리 군에 의견자료를 제출하여 주시기 바랍니다.
3. 위 기한 내 의견 제출 및 시정이 되지 않을 경우「건축법」제80조, 제108조 및 관계법에 따라 조치(이행강제금 부과 등)됨을 알려드리니 이점 유의하시기 바랍니다.
{{표}}
  나. 위반사항 :「건축법」 {{조항}} 위반
  다. 건축주(행위자) : {{건축주}}[{{건축주주소}}]

붙임  1. 처분사전통지서 1부.
      2. 의견제출서 1부.
      3. 현황사진 1부.  끝.` },
  order: { name: '시정명령', stage: '시정명령', dueLabel: '시정기한', odt: true, title: '위반건축물 시정명령({{제목꼬리}})', body:
`1. 귀하의 건강과 무궁한 발전을 기원하며, {{관련문서}}호와 관련입니다.
2. {{지번}} 일원 무단 축조한 건축물은 「건축법」{{조항}} 규정을 위반한 건축물로, 같은 법 제79조(위반건축물등에 대한 조치등)의 규정에 따라 원상복구(자진철거)토록 시정명령 하오니 {{시정기한}}까지 위반사항을 시정하여 주시고 우리 군에 시정결과를 제출하여 주시기 바랍니다.
3. 위 기한 내 시정이 되지 않을 경우「건축법」제80조, 제110조 및 관계법에 따라  의법 조치(이행강제금 부과, 고발 등)됨을 알려드리니 이점 유의하시기 바랍니다.
{{표}}
  나. 위반사항 : 「건축법」{{조항}} 위반
  다. 건축주(소유자) : {{건축주}}[{{건축주주소}}]

붙임  현황사진  1부.  끝.` },
  urge: { name: '시정명령(2차 이후)', stage: '시정촉구', dueLabel: '시정기한', odt: true, title: '위반건축물 시정명령({{제목꼬리}})', body:
`1. 귀하의 건강과 무궁한 발전을 기원하며, {{관련문서}}호와 관련입니다.
2. {{지번}} 일원 무단 축조한 건축물은 「건축법」{{조항}} 규정을 위반한 건축물로, 같은 법 제79조(위반건축물등에 대한 조치등)의 규정에 따라 원상복구(자진철거)토록 시정명령 하오니 {{시정기한}}까지 위반사항을 시정하여 주시고 우리 군에 시정결과를 제출하여 주시기 바랍니다.
3. 위 기한 내 시정이 되지 않을 경우「건축법」제80조, 제110조 및 관계법에 따라  의법 조치(이행강제금 부과, 고발 등)됨을 알려드리니 이점 유의하시기 바랍니다.
{{표}}
  나. 위반사항 : 「건축법」{{조항}} 위반
  다. 건축주(소유자) : {{건축주}}[{{건축주주소}}]

붙임  현황사진  1부.  끝.` },
  notice: { name: '이행강제금 부과예고', stage: '부과예고', dueLabel: '시정(의견제출)기한', title: '위반건축물 이행강제금 부과예고(계고)', body:
`1. 귀하의 가정에 평안을 기원합니다.
2. 아래 위반건축물이 시정명령 기한까지 시정되지 않아 「건축법」 제80조제3항에 따라 이행강제금 부과를 미리 알려드리오니(계고), 기한 내에 시정하시거나 의견이 있으면 제출하여 주시기 바랍니다.

  가. 대지위치: {{대지위치}}
  나. 건축주(소유자): {{건축주}}
  다. 위반내용: {{위반내용}}
  라. 위반규모: {{구조}} / {{용도}} / {{위반면적}}㎡
  마. 위반법령: {{위반조항}}
  바. 부과예정금액: 금 {{이행강제금액}}원
  사. 시정(의견제출)기한: {{시정기한}}까지 ({{시정기간}})

3. 위 기한까지 시정하지 않을 경우 이행강제금이 부과되며, 시정될 때까지 반복 부과될 수 있음을 알려드립니다.  끝.` },
  levy: { name: '이행강제금 부과', stage: '이행강제금 부과', dueLabel: '납부기한', title: '위반건축물 이행강제금 부과 통지', body:
`1. 귀하의 가정에 평안을 기원합니다.
2. 아래 위반건축물이 시정되지 않아 「건축법」 제80조에 따라 이행강제금을 부과하오니 기한 내에 납부하여 주시기 바랍니다.

  가. 대지위치: {{대지위치}}
  나. 건축주(소유자): {{건축주}}
  다. 위반내용: {{위반내용}}
  라. 위반규모: {{구조}} / {{용도}} / {{위반면적}}㎡
  마. 위반법령: {{위반조항}}
  바. 부과금액: 금 {{이행강제금액}}원
  사. 납부기한: {{시정기한}}까지
  아. 납부방법: 동봉한 고지서에 따라 납부

3. 이 처분에 이의가 있는 경우 처분이 있음을 안 날부터 90일 이내에 행정심판을 청구하거나 행정소송을 제기할 수 있습니다.
4. 납부기한까지 납부하지 않을 경우 「지방행정제재·부과금의 징수 등에 관한 법률」에 따라 징수함을 알려드립니다.  끝.` },
};
const DEF = {
  org: '○○시 ○○구', head: '○○구청장', dept: '건축과', officer: '', tel: '', fax: '', email: '', slogan: '', orgAddr: '', sigungu: '', soonDays: 7,
  sites: [
    { key: 'kakao', name: '카카오맵', url: 'https://map.kakao.com/?q={주소}', selector: '' },
    { key: 'eum', name: '토지이음', url: 'https://www.eum.go.kr/web/am/amMain.jsp', selector: '' },
    { key: 'share', name: '행정정보공동이용', url: 'https://www.share.go.kr/', selector: '' },
    { key: 'eais', name: '건축물대장(세움터)', url: 'https://www.eais.go.kr/', selector: '' },
  ],
  templates: {},
  ai: { enabled: false, url: 'http://127.0.0.1:11434', model: '' },
};

// ───────── 상태 ─────────
const S = { cases: [], set: structuredClone(DEF), view: 'dash', dataDir: '', remote: true,
  filter: { q: '', stage: '', vtype: '', dong: '', year: '', due: '' }, sort: { k: 'receivedDate', dir: -1 }, lookupAddr: '', docCase: null, calcCase: null };
const tpl = k => ({ title: DOCS[k].title, body: DOCS[k].body, ...(S.set.templates[k] || {}) });
const isOpen = c => !CLOSED.includes(c.stage);
function dueState(c) {
  if (!isOpen(c) || !c.dueDate) return null;
  const d = daysTo(c.dueDate);
  if (d == null) return null;
  return d < 0 ? 'over' : d <= (+S.set.soonDays || 7) ? 'soon' : 'far';
}
function ddayEl(c) {
  const st = dueState(c); if (!st) return null;
  const d = daysTo(c.dueDate);
  return h('span', { class: 'dday ' + st }, d < 0 ? `${-d}일 경과` : d === 0 ? '오늘' : `D-${d}`);
}
const unpaid = c => (c.fines || []).filter(f => !f.paid).reduce((a, f) => a + (+f.amount || 0), 0);
async function load() {
  const st = await api('GET', '/api/state');
  S.cases = st.cases || []; S.dataDir = st.dataDir; S.remote = st.remote;
  const saved = st.settings && typeof st.settings === 'object' ? st.settings : {};
  S.set = { ...structuredClone(DEF), ...saved };
  if (!Array.isArray(S.set.sites) || !S.set.sites.length) S.set.sites = structuredClone(DEF.sites);
  if (!S.set.templates || typeof S.set.templates !== 'object') S.set.templates = {};
  S.set.ai = { ...DEF.ai, ...(S.set.ai && typeof S.set.ai === 'object' ? S.set.ai : {}) };
}
async function saveCase(c) {
  const out = await api('PUT', '/api/cases/' + c.id, c);
  const i = S.cases.findIndex(x => x.id === out.id);
  if (i >= 0) S.cases[i] = out; else S.cases.push(out);
  return out;
}
function putLocal(c) { const i = S.cases.findIndex(x => x.id === c.id); if (i >= 0) S.cases[i] = c; }

// ───────── 내비게이션 ─────────
const IC = {
  dash: 'M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z', ledger: 'M4 4h16v4H4zm0 6h16v4H4zm0 6h16v4H4z',
  lookup: 'M10 3a7 7 0 1 0 4.4 12.5l5 5 1.5-1.5-5-5A7 7 0 0 0 10 3m0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10', docs: 'M6 2h9l5 5v15H6zm8 1.5V8h4.5M9 12h8v1.6H9zm0 4h8v1.6H9z',
  calc: 'M5 2h14v20H5zm2.5 3v4h9V5zm0 7v2h2v-2zm3.5 0v2h2v-2zm3.5 0v2h2v-2zm-7 3.500v2h2v-2zm3.5 0v2h2v-2zm3.5 0v2h2v-2z', data: 'M12 3c4.4 0 8 1.3 8 3v12c0 1.700-3.600 3-8 3s-8-1.300-8-3V6c0-1.700 3.600-3 8-3m-6 6.300V12c.600.700 3 1.500 6 1.500s5.400-.800 6-1.500V9.300C16.500 10 14.400 10.500 12 10.500S7.500 10 6 9.300',
  set: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m9 5.500v-3l-2.300-.500a7 7 0 0 0-.800-1.800l1.300-2-2.100-2.100-2 1.300a7 7 0 0 0-1.800-.800L12.800 2h-3l-.500 2.600a7 7 0 0 0-1.800.800l-2-1.300-2.100 2.100 1.300 2a7 7 0 0 0-.800 1.800L1.500 10.500v3l2.400.500c.200.600.500 1.200.800 1.800l-1.300 2 2.100 2.100 2-1.300c.600.300 1.200.600 1.800.800l.500 2.600h3l.500-2.600c.600-.200 1.200-.500 1.800-.800l2 1.300 2.100-2.100-1.300-2c.300-.600.600-1.200.800-1.800z',
};
const VIEWS = [['dash', '대시보드'], ['ledger', '위반건축물 대장'], ['lookup', '민원 지번 조회'], ['docs', '공문 생성'], ['calc', '이행강제금 계산'], ['data', '자료 합치기·백업'], ['set', '설정']];
async function go(view) {
  if (S.setDirty && view !== S.view) {
    if (!(await confirmBox('설정을 저장하지 않고 나갈까요?', '바꾼 설정(공문 문안 포함)이 저장되지 않았습니다.', '저장 안 함', true))) return;
    S.setDirty = false;
  }
  S.view = view; render(); $('#main').scrollTop = 0;
}
function render() {
  const alerts = S.cases.filter(c => ['over', 'soon'].includes(dueState(c))).length;
  $('#nav').replaceChildren(...VIEWS.map(([k, name]) => {
    const b = h('button', { class: S.view === k ? 'on' : '', onclick: () => go(k), 'aria-current': S.view === k ? 'page' : null }, name, k === 'dash' && alerts ? h('span', { class: 'badge' }, alerts) : null);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', IC[k]); p.setAttribute('fill', 'currentColor'); p.setAttribute('fill-rule', 'evenodd');
    svg.append(p); b.prepend(svg); return b;
  }));
  $('#sideFoot').replaceChildren(`${S.set.org} ${S.set.dept}`, h('br'), `대장 ${S.cases.length.toLocaleString()}건`);
  const fn = { dash: viewDash, ledger: viewLedger, lookup: viewLookup, docs: viewDocs, calc: viewCalc, data: viewData, set: viewSettings }[S.view];
  $('#main').replaceChildren(...[].concat(fn()));
}
const header = (title, sub, ...actions) => h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'sp' }), actions);

// ───────── 대시보드 ─────────
function bars(pairs) {
  const max = Math.max(1, ...pairs.map(p => p[1]));
  if (!pairs.length) return h('div', { class: 'muted small' }, '표시할 자료가 없습니다.');
  return h('div', { class: 'bars', role: 'list' }, pairs.map(([k, v]) => {
    const track = h('div', { class: 'track' }, h('div', { class: 'bar', style: `width:${v / max * 100}%` }));
    tipOn(track, `${k}: ${v}건`);
    return [h('div', { class: 'lab', title: k }, k), track, h('div', { class: 'val' }, v)];
  }));
}
function columns(pairs) {
  const max = Math.max(1, ...pairs.map(p => p[1]));
  return h('div', {}, h('div', { class: 'cols' }, pairs.map(([k, v]) => {
    const col = h('div', { class: 'col' }, h('div', { class: 'cv' }, v || ''), h('div', { class: 'cbar', style: `height:${v / max * 82}%` }));
    tipOn(col, `${k}년: ${v}건`); return col;
  })), h('div', { class: 'colx' }, pairs.map(([k]) => h('span', {}, k))));
}
function tally(list, key) {
  const m = new Map();
  for (const c of list) { const k = key(c); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()];
}
function viewDash() {
  const open = S.cases.filter(isOpen), yr = String(new Date().getFullYear());
  const over = S.cases.filter(c => dueState(c) === 'over'), soon = S.cases.filter(c => dueState(c) === 'soon');
  const unpaidSum = S.cases.reduce((a, c) => a + unpaid(c), 0);
  const tile = (k, v, unit, cls, f) => h('div', { class: 'card tile ' + (cls || ''), tabindex: 0, role: 'button', onclick: () => { S.filter = { q: '', stage: '', vtype: '', dong: '', year: '', due: '', ...f }; go('ledger'); },
    onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); } }, h('div', { class: 'k' }, k), h('div', { class: 'v num' + (String(v).length > 6 ? ' long' : '') }, v, h('small', {}, unit)));
  const need = [...over, ...soon].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 12);
  const years = []; for (let y = +yr - 5; y <= +yr; y++) years.push([String(y), S.cases.filter(c => (c.receivedDate || '').startsWith(y)).length]);
  if (!S.cases.length) return [header('대시보드', '오늘 처리할 일과 전체 현황을 한눈에 봅니다.'),
    h('div', { class: 'card empty' }, h('b', {}, '아직 등록된 위반건축물이 없습니다'), '첫 건을 직접 등록하거나, 쓰시던 엑셀 대장을 한 번에 가져오세요.', h('div', { class: 'row', style: 'justify-content:center;margin-top:14px' },
      h('button', { class: 'btn pri', onclick: () => openDrawer(null) }, '+ 신규 등록'), h('button', { class: 'btn', onclick: () => importExcel() }, '엑셀 대장 가져오기'), h('button', { class: 'btn', onclick: () => importFolder() }, '폴더에서 가져오기')))];
  return [
    h('div', { class: 'head' }, h('div', {}, h('p', { class: 'muted', style: 'margin:0 0 6px;font-weight:600;font-size:14px' }, `${korDate(today())} · ${S.set.org} ${S.set.dept}`),
      h('h1', { class: 'hero' }, over.length || soon.length ? ['기한이 지난 건 ', h('em', {}, `${over.length}건`), ', 임박한 건 ', h('em', { class: 'w' }, `${soon.length}건`), '이 있어요'] : ['기한을 넘기거나 임박한 건이 ', h('em', { class: 'g' }, '없어요')])),
      h('div', { class: 'sp' }), h('button', { class: 'btn pri', onclick: () => openDrawer(null) }, '+ 신규 등록')),
    h('div', { class: 'grid g6', style: 'margin-bottom:16px' },
      tile('진행 중', open.length, '건', '', { due: 'open' }), tile('기한 경과', over.length, '건', over.length ? 'bad' : '', { due: 'over' }),
      tile(`기한 임박(${+S.set.soonDays || 7}일 이내)`, soon.length, '건', soon.length ? 'warn' : '', { due: 'soon' }),
      tile(`${yr}년 접수`, S.cases.filter(c => (c.receivedDate || '').startsWith(yr)).length, '건', '', { year: yr }),
      tile('시정완료·종결', S.cases.length - open.length, '건', '', { due: 'closed' }), tile('미납 이행강제금', won(unpaidSum), '원', '', { due: 'unpaid' })),
    h('div', { class: 'grid g2', style: 'margin-bottom:16px' },
      h('div', { class: 'card' }, h('h3', {}, '먼저 처리할 건'), need.length ? h('div', { class: 'alist' }, need.map(c =>
        h('button', { onclick: () => openDrawer(c.id) }, h('span', { class: 'chip ' + stageCls(c.stage) }, c.stage), h('span', { class: 'a1' }, c.address || '(주소 없음)', h('span', { class: 'muted' }, ' · ' + (c.owner || '-'))), h('span', { class: 'small muted num' }, c.dueDate), ddayEl(c))))
        : h('div', { class: 'muted small' }, '기한이 지났거나 임박한 건이 없습니다.')),
      h('div', { class: 'card' }, h('h3', {}, '처리단계별 건수'), bars(STAGES.map(s => [s, S.cases.filter(c => c.stage === s).length]).filter(p => p[1])))),
    h('div', { class: 'grid g3' },
      h('div', { class: 'card' }, h('h3', {}, '위반유형별 건수'), bars(tally(S.cases, c => c.vtype || '미분류').sort((a, b) => b[1] - a[1]).slice(0, 8))),
      h('div', { class: 'card' }, h('h3', {}, '행정동별 건수 (상위 8)'), bars(tally(S.cases, c => c.dong || '미지정').sort((a, b) => b[1] - a[1]).slice(0, 8))),
      h('div', { class: 'card' }, h('h3', {}, '연도별 접수 건수'), columns(years))),
  ];
}

// ───────── 대장 ─────────
function filtered() {
  const f = S.filter, q = norm(f.q).toLowerCase();
  let list = S.cases.filter(c => {
    if (q && !norm([c.mgmtNo, c.address, c.owner, c.dong, c.desc, c.officer, c.memo, c.ownerAddr].join('|')).toLowerCase().includes(q)) return false;
    if (f.stage && c.stage !== f.stage) return false;
    if (f.vtype && c.vtype !== f.vtype) return false;
    if (f.dong && c.dong !== f.dong) return false;
    if (f.year && !(c.receivedDate || '').startsWith(f.year)) return false;
    if (f.due === 'open' && !isOpen(c)) return false;
    if (f.due === 'closed' && isOpen(c)) return false;
    if (f.due === 'unpaid' && !unpaid(c)) return false;
    if ((f.due === 'over' || f.due === 'soon') && dueState(c) !== f.due) return false;
    return true;
  });
  const { k, dir } = S.sort;
  const val = c => k === 'area' ? (+c.area || 0) : k === 'stage' ? STAGES.indexOf(c.stage) : String(c[k] || '');
  return list.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - y : x.localeCompare(y, 'ko')) * dir || String(b.createdAt).localeCompare(String(a.createdAt)); });
}
function viewLedger() {
  const f = S.filter;
  const uniq = key => [...new Set(S.cases.map(key).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const tbody = h('tbody'), count = h('span', { class: 'muted small' });
  const cols = [['mgmtNo', '관리번호'], ['receivedDate', '접수일'], ['address', '대지위치'], ['owner', '건축주'], ['vtype', '위반유형'], ['area', '면적(㎡)', 'r'], ['stage', '처리단계'], ['dueDate', '시정기한'], ['officer', '담당']];
  const thead = h('thead');
  const draw = () => {
    const list = filtered();
    thead.replaceChildren(h('tr', {}, cols.map(([k, n, cl]) => h('th', { class: cl || '', onclick: () => { S.sort = { k, dir: S.sort.k === k ? -S.sort.dir : 1 }; draw(); }, 'aria-sort': S.sort.k === k ? (S.sort.dir > 0 ? 'ascending' : 'descending') : null }, n + (S.sort.k === k ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : '')))));
    count.textContent = `${list.length.toLocaleString()}건 / 전체 ${S.cases.length.toLocaleString()}건`;
    tbody.replaceChildren(...list.slice(0, 2000).map(c => h('tr', { tabindex: 0, onclick: () => openDrawer(c.id), onkeydown: e => { if (e.key === 'Enter') openDrawer(c.id); } },
      h('td', { class: 'num' }, c.mgmtNo), h('td', { class: 'num' }, c.receivedDate), h('td', {}, c.address, c.dong ? h('span', { class: 'muted small' }, '  ' + c.dong) : null), h('td', {}, c.owner), h('td', {}, c.vtype),
      h('td', { class: 'r num' }, c.area ? (+c.area).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : ''), h('td', {}, h('span', { class: 'chip ' + stageCls(c.stage) }, c.stage || '-')),
      h('td', { class: 'num' }, c.dueDate, ddayEl(c)), h('td', {}, c.officer))));
    if (!list.length) tbody.append(h('tr', {}, h('td', { colspan: cols.length }, h('div', { class: 'empty' }, h('b', {}, S.cases.length ? '조건에 맞는 건이 없습니다' : '등록된 건이 없습니다'), S.cases.length ? '검색어나 필터를 바꿔 보세요.' : '오른쪽 위 “신규 등록”으로 시작하세요.'))));
    else if (list.length > 2000) tbody.append(h('tr', {}, h('td', { colspan: cols.length, class: 'muted small' }, '화면에는 2,000건까지만 표시합니다. 검색·필터로 좁혀 보세요. (엑셀 다운로드에는 전부 포함됩니다)')));
  };
  const bind = (k, el) => { el.addEventListener('input', () => { f[k] = el.value; draw(); }); return el; };
  draw();
  return [
    header('위반건축물 대장', '검색하고, 눌러서 바로 수정합니다.',
      h('button', { class: 'btn', onclick: () => importFolder() }, '폴더에서 가져오기'),
      h('button', { class: 'btn', onclick: () => importEvidence() }, '사진·증빙 폴더'),
      h('button', { class: 'btn', onclick: () => importExcel() }, '엑셀 가져오기'),
      h('button', { class: 'btn', onclick: async () => { const ids = filtered().map(c => c.id); if (!ids.length) return toast('내려받을 건이 없습니다', true);
        const layout = await modal({ title: '엑셀로 내려받기', body: h('p', { style: 'margin:0' }, `지금 목록에 보이는 ${ids.length.toLocaleString()}건을 엑셀 파일로 저장합니다. 양식을 고르세요.`),
          buttons: [{ label: '취소', value: null }, { label: '적발현황 양식 (기존 엑셀과 같은 열)', value: 'jb' }, { label: '정리표', cls: 'pri', value: 'std' }] });
        if (!layout) return;
        try { const n = await download('/api/export/xlsx', { ids, layout, title: `${S.set.org} 위반건축물 관리대장` }, '위반건축물_대장.xlsx'); toast(`엑셀 저장: ${n} (${ids.length}건)`); } catch (e) { fail(e); } } }, '엑셀 다운로드'),
      h('button', { class: 'btn pri', onclick: () => openDrawer(null) }, '+ 신규 등록')),
    h('div', { class: 'toolbar' },
      bind('q', h('input', { type: 'search', placeholder: '지번·건축주·관리번호·내용 검색', value: f.q, 'aria-label': '검색' })),
      bind('stage', sel([['', '단계 전체'], ...STAGES], f.stage, { 'aria-label': '처리단계' })),
      bind('vtype', sel([['', '유형 전체'], ...uniq(c => c.vtype)], f.vtype, { 'aria-label': '위반유형' })),
      bind('dong', sel([['', '행정동 전체'], ...uniq(c => c.dong)], f.dong, { 'aria-label': '행정동' })),
      bind('year', sel([['', '연도 전체'], ...uniq(c => (c.receivedDate || '').slice(0, 4)).reverse()], f.year, { 'aria-label': '접수연도' })),
      bind('due', sel([['', '상태 전체'], ['open', '진행 중'], ['over', '기한 경과'], ['soon', '기한 임박'], ['unpaid', '이행강제금 미납'], ['closed', '시정완료·종결']], f.due, { 'aria-label': '상태' })),
      h('button', { class: 'btn sm', onclick: () => { S.filter = { q: '', stage: '', vtype: '', dong: '', year: '', due: '' }; render(); } }, '필터 초기화'), count),
    h('div', { class: 'tablewrap' }, h('table', { class: 't' }, thead, tbody)),
  ];
}

// ───────── 건 상세(서랍) ─────────
let D = null; // { c: 작업본, isNew, tab, dirty }
function blankCase(preset) {
  return { id: uid(), mgmtNo: '', receivedDate: today(), source: '민원', address: '', dong: '', owner: '', ownerAddr: '', phone: '', vtype: '무단증축', desc: '', articles: [], structure: '', use: '', area: 0,
    stage: '접수', dueDate: '', registerMarked: false, officer: S.set.officer || '', memo: '', history: [], fines: [], attachments: [], ...preset };
}
function openDrawer(id, preset) {
  const src = id ? S.cases.find(c => c.id === id) : null;
  if (id && !src) return toast('해당 건을 찾을 수 없습니다', true);
  D = { c: src ? structuredClone(src) : blankCase(preset), isNew: !src, tab: 'info', dirty: !src && !!preset };
  drawDrawer();
}
async function closeDrawer(force) {
  if (!D) return;
  if (D.dirty && !force && !(await confirmBox('저장하지 않고 닫을까요?', '입력한 내용이 저장되지 않았습니다.', '저장 안 함', true))) return;
  D = null; const w = $('#drawerWrap'); w.hidden = true; w.replaceChildren(); render();
}
async function saveDrawer(quiet) {
  const c = D.c;
  if (!c.address.trim()) { toast('대지위치(지번)를 입력해 주세요', true); D.tab = 'info'; drawDrawer(); return false; }
  try {
    const out = await saveCase(c);
    D.c = structuredClone(out); D.isNew = false; D.dirty = false;
    if (!quiet) toast('저장했습니다');
    drawDrawer(); return true;
  } catch (e) { fail(e); return false; }
}
function drawDrawer() {
  const c = D.c, w = $('#drawerWrap');
  const set = (k, conv) => e => { c[k] = conv ? conv(e.target) : e.target.value; D.dirty = true; };
  const inp = (k, type = 'text', extra) => h('input', { type, value: c[k] ?? '', oninput: set(k), ...extra });
  const tabs = [['info', '기본정보'], ['hist', `처분 이력 ${c.history.length || ''}`], ['fine', `이행강제금 ${c.fines.length || ''}`], ['att', `사진·증빙 ${c.attachments.length || ''}`]];
  let body;
  if (D.tab === 'info') {
    const stageSel = sel(STAGES, c.stage, { oninput: set('stage') });
    body = h('div', { class: 'form' },
      field('대지위치(지번)', inp('address', 'text', { placeholder: '예) ○○동 123-4', autofocus: D.isNew }), 'full', true),
      field('행정동', inp('dong')), field('접수(적발)일', inp('receivedDate', 'date')),
      field('적발경위', sel(SOURCES.includes(c.source) || !c.source ? SOURCES : [c.source, ...SOURCES], c.source, { oninput: set('source') })), field('관리번호', inp('mgmtNo', 'text', { placeholder: '비워 두면 자동 부여' })),
      field('건축주(소유자)', inp('owner')), field('연락처', inp('phone')),
      field('건축주 주소', inp('ownerAddr'), 'full'),
      field('위반유형', sel(VTYPES.includes(c.vtype) || !c.vtype ? VTYPES : [c.vtype, ...VTYPES], c.vtype, { oninput: set('vtype') })), field('위반면적(㎡)', h('input', { type: 'number', min: 0, step: '0.01', value: c.area || '', oninput: set('area', t => +t.value || 0) })),
      field('구조', inp('structure', 'text', { placeholder: '예) 경량철골조, 샌드위치패널' })), field('용도', inp('use', 'text', { placeholder: '예) 창고, 주거' })),
      field('위반내용', h('textarea', { oninput: set('desc'), placeholder: '예) 옥상에 경량철골조 약 18㎡ 무단증축하여 창고로 사용' }, c.desc), 'full'),
      h('div', { class: 'f full' }, h('span', { class: 'small', style: 'font-weight:600;color:var(--ink2)' }, '위반조항 (건축법)'), articleChecks(c.articles, () => { D.dirty = true; })),
      field('처리단계', stageSel), field('시정기한', inp('dueDate', 'date')),
      field('담당자', inp('officer')), field('건축물대장 위반 표기', sel([['n', '미표기'], ['y', '표기함']], c.registerMarked ? 'y' : 'n', { oninput: set('registerMarked', t => t.value === 'y') })),
      field('비고', h('textarea', { oninput: set('memo') }, c.memo), 'full'),
      h('div', { class: 'f full small', style: 'font-weight:600;color:var(--ink2);margin-top:6px' }, '추가 항목 (적발현황 양식)'),
      JB_EDIT.map(([k, n]) => field(n, h('input', { type: 'text', value: (c.ext || {})[k] || '', oninput: e => { c.ext = { ...c.ext, [k]: e.target.value.trim() }; D.dirty = true; } }), k === '인수인계' ? 'full' : '')));
  } else if (D.tab === 'hist') {
    const d = h('input', { type: 'date', value: today() }), k = sel(HKINDS, '현장조사'), n = h('input', { type: 'text', placeholder: '내용(문서번호, 조사 결과 등)' });
    const items = [...c.history].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    body = h('div', {}, h('div', { class: 'row', style: 'margin-bottom:14px' }, h('div', { style: 'width:150px' }, d), h('div', { style: 'width:150px' }, k), h('div', { style: 'flex:1;min-width:160px' }, n),
      h('button', { class: 'btn pri', onclick: async () => { c.history.push({ id: uid(), date: d.value || today(), kind: k.value, note: n.value.trim() }); await saveDrawer(true) && toast('이력을 추가했습니다'); } }, '추가')),
      items.length ? h('ul', { class: 'tl' }, items.map(it => h('li', {}, h('span', { class: 'num muted' }, it.date), h('b', {}, it.kind), h('span', {}, it.note, it.due ? h('span', { class: 'muted' }, `${it.note ? ' · ' : ''}기한 ${it.due}`) : null),
        h('button', { class: 'btn sm danger', onclick: async () => { c.history = c.history.filter(x => x.id !== it.id); await saveDrawer(true); } }, '삭제'))))
        : h('div', { class: 'empty' }, h('b', {}, '처분 이력이 없습니다'), '현장조사, 공문 발송 등을 날짜별로 기록해 두세요. 공문 생성 화면에서 “이력에 기록”을 누르면 자동으로 쌓입니다.'));
  } else if (D.tab === 'fine') {
    const d = h('input', { type: 'date', value: today() }), a = h('input', { type: 'number', min: 0, step: 10, placeholder: '금액(원)' }), n = h('input', { type: 'text', placeholder: '비고' });
    const total = c.fines.reduce((s, f) => s + (+f.amount || 0), 0);
    body = h('div', {}, h('div', { class: 'row', style: 'margin-bottom:14px' }, h('div', { style: 'width:150px' }, d), h('div', { style: 'width:160px' }, a), h('div', { style: 'flex:1;min-width:120px' }, n),
      h('button', { class: 'btn pri', onclick: async () => { const amt = Math.floor(+a.value || 0); if (amt <= 0) return toast('부과금액을 입력해 주세요', true);
        c.fines.push({ id: uid(), round: c.fines.reduce((m, f) => Math.max(m, +f.round || 0), 0) + 1, date: d.value || today(), amount: amt, paid: false, paidDate: '', note: n.value.trim() }); await saveDrawer(true) && toast('부과 내역을 추가했습니다'); } }, '부과 추가'),
      h('button', { class: 'btn', onclick: async () => { if (D.dirty && !(await saveDrawer(true))) return; S.calcCase = c.id; await closeDrawer(true); go('calc'); } }, '계산기로 산정')),
      c.fines.length ? h('div', { class: 'tablewrap', style: 'box-shadow:none' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['회차', '부과일', '금액(원)', '납부', '납부일', '비고', ''].map(x => h('th', { style: 'cursor:default' }, x)))),
        h('tbody', {}, c.fines.map(f => h('tr', { style: 'cursor:default' }, h('td', {}, f.round + '차'), h('td', { class: 'num' }, f.date), h('td', { class: 'num r' }, won(f.amount)),
          h('td', {}, h('button', { class: 'btn sm', 'aria-pressed': String(!!f.paid), onclick: async () => { f.paid = !f.paid; f.paidDate = f.paid ? today() : ''; await saveDrawer(true); } }, f.paid ? '납부 ✓' : '미납')),
          h('td', { class: 'num' }, f.paidDate), h('td', {}, f.note), h('td', {}, h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox('부과 내역 삭제', `${f.round}차 ${won(f.amount)}원 부과 내역을 삭제할까요?`, '삭제', true)) { c.fines = c.fines.filter(x => x.id !== f.id); await saveDrawer(true); } } }, '삭제')))))))
        : h('div', { class: 'empty' }, h('b', {}, '부과 내역이 없습니다'), '이행강제금을 부과하면 회차별로 기록하고 납부 여부를 관리합니다.'),
      c.fines.length ? h('p', { class: 'small muted' }, `부과 합계 ${won(total)}원 · 미납 ${won(unpaid(c))}원`) : null);
  } else {
    const file = h('input', { type: 'file', multiple: true, hidden: true, accept: '.jpg,.jpeg,.png,.gif,.webp,.bmp,.heic,.pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx,.txt,.zip', onchange: async e => {
      let ok = 0;
      for (const f of e.target.files) { const fd = new FormData(); fd.append('file', f); try { const out = await api('POST', `/api/cases/${c.id}/attachments`, fd); c.attachments = out.attachments; c.updatedAt = out.updatedAt; putLocal(structuredClone({ ...S.cases.find(x => x.id === c.id), attachments: out.attachments, updatedAt: out.updatedAt })); ok++; } catch (err) { toast(`${f.name}: ${err.message}`, true); } }
      if (ok) toast(`${ok}개 파일을 첨부했습니다`); drawDrawer();
    } });
    const isImg = a => /\.(jpe?g|png|gif|webp|bmp)$/i.test(a.file);
    body = D.isNew ? h('div', { class: 'empty' }, h('b', {}, '먼저 저장해 주세요'), '기본정보를 저장한 뒤에 사진·증빙을 첨부할 수 있습니다.') : h('div', {},
      h('div', { class: 'row', style: 'margin-bottom:14px' }, file, h('button', { class: 'btn pri', onclick: () => file.click() }, '파일 첨부'), h('span', { class: 'small muted' }, '현장사진, 민원서류, 공문 스캔본 등 · 파일당 30MB까지')),
      c.attachments.length ? (() => {
        // 한 줄 = 공문 한 건(같은 이름의 pdf·odt는 한 줄) 또는 붙임파일 하나. "연도 · 단계 · 공문/붙임(위치도 등)" 순으로 보여 준다.
        const DOCX = ['pdf', 'odt', 'hwp', 'hwpx', 'docx'], ext = a => (a.file.split('.').pop() || '').toLowerCase();
        const stageName = a => a.folder || (() => { const i = a.name.replace(/\.[^.]+$/, '').split(/[_\s]+/).map(stageDirIdx).find(x => x >= 0); return i >= 0 ? STAGE_DIRS[i][1] : ''; })();
        const isDoc = a => !!ymdOfName(a.name) && DOCX.includes(ext(a)) && !/붙임|첨부/.test(a.name);
        const groups = new Map();
        for (const a of c.attachments) { const st = stageName(a), doc = isDoc(a) || (a.kind === '공문' && DOCX.includes(ext(a))), k = doc ? `D|${st}|${baseOfName(a.name).toLowerCase()}` : `A|${a.id}`;
          if (!groups.has(k)) groups.set(k, { stage: st, doc, date: ymdOfName(a.name), name: doc ? baseOfName(a.name) : a.name, files: [] }); groups.get(k).files.push(a); }
        const rows = [...groups.values()], stDate = {}; // 붙임파일은 같은 단계 공문의 날짜를 따른다
        for (const r of rows) if (r.doc && r.date && r.stage && (!stDate[r.stage] || r.date < stDate[r.stage])) stDate[r.stage] = r.date;
        for (const r of rows) { r.when = r.date || stDate[r.stage] || ''; r.year = (r.when || (r.files[0].addedAt || '')).slice(0, 4); r.si = r.stage ? Math.max(0, stageDirIdx(r.stage)) : 99;
          const a = r.files[0]; r.type = r.doc ? '공문' : '붙임 · ' + ((a.kind && a.kind !== '공문' ? a.kind : '') || evKind(a.name) || (isImg(a) ? '사진' : '기타')).replace(/^공문$/, '기타'); }
        rows.sort((a, b) => (a.when || '9999').localeCompare(b.when || '9999') || a.si - b.si || (a.doc ? 0 : 1) - (b.doc ? 0 : 1) || a.name.localeCompare(b.name));
        const del = async a => { if (!(await confirmBox('첨부 삭제', `“${a.name}” 파일을 삭제할까요?`, '삭제', true))) return; try { const out = await api('DELETE', `/api/cases/${c.id}/attachments/${a.id}`); c.attachments = out.attachments; putLocal(structuredClone({ ...S.cases.find(x => x.id === c.id), attachments: out.attachments })); drawDrawer(); } catch (e) { fail(e); } };
        return h('div', { class: 'attlist' }, rows.map((r, ri) => { const first = ri === 0 || rows[ri - 1].year !== r.year || rows[ri - 1].stage !== r.stage;
          return h('div', { class: 'att-row' + (first ? ' first' : '') },
            h('span', { class: 'att-year num' }, r.year || '-'), h('span', { class: 'att-folder' }, r.stage || '단계 미지정'),
            h('span', { class: 'att-type' + (r.doc ? ' doc' : '') }, r.type),
            h('span', { class: 'att-name', title: r.files.map(a => a.name).join('\n') }, r.files.length === 1 && isImg(r.files[0]) ? h('a', { class: 'thumb', href: `/api/cases/${c.id}/attachments/${r.files[0].id}`, target: '_blank', rel: 'noopener' }, h('img', { src: `/api/cases/${c.id}/attachments/${r.files[0].id}`, alt: r.name, loading: 'lazy' })) : null, r.when && r.doc ? h('span', { class: 'num muted' }, r.when + ' ') : null, r.name),
            h('span', { class: 'att-files' }, r.files.map(a => { const url = `/api/cases/${c.id}/attachments/${a.id}`; return h('span', { class: 'att-file' },
              h('a', { href: url + (isImg(a) ? '' : '?dl=1'), target: '_blank', rel: 'noopener', title: a.name + (isImg(a) ? ' 보기' : ' 내려받기') }, ext(a).toUpperCase()),
              /\.hwpx$/i.test(a.file) ? h('button', { class: 'lnk', onclick: () => viewHwpx(c.attachments.map(att => ({ caseId: c.id, att })), c.attachments.filter(x => /\.hwpx$/i.test(x.file)).indexOf(a)) }, '표 보기') : null,
              h('button', { class: 'x', 'aria-label': a.name + ' 삭제', onclick: () => del(a) }, '×')); }))); })); })()
        : h('div', { class: 'empty' }, h('b', {}, '첨부된 파일이 없습니다'), '“파일 첨부”를 눌러 현장사진이나 증빙서류를 붙여 두세요.'));
  }
  const panel = h('div', { class: 'drawer' + (w.hidden ? ' in' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': '건 상세' },
    h('div', { class: 'd-head' }, h('div', { class: 'row' }, h('div', { style: 'flex:1;min-width:0' }, h('h2', {}, D.isNew ? '신규 등록' : (c.address || '(주소 없음)')), h('div', { class: 'sub' }, D.isNew ? '위반건축물을 대장에 새로 올립니다.' : [c.mgmtNo, ' · ', h('span', { class: 'chip ' + stageCls(c.stage) }, c.stage), ddayEl(c)])),
      h('button', { class: 'x', 'aria-label': '닫기', onclick: () => closeDrawer() }, '×')),
      h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, n]) => h('button', { role: 'tab', class: D.tab === k ? 'on' : '', 'aria-selected': String(D.tab === k), onclick: () => { D.tab = k; drawDrawer(); } }, n)))),
    h('div', { class: 'd-body' }, body),
    h('div', { class: 'd-foot' },
      h('button', { class: 'btn pri', onclick: () => saveDrawer() }, D.isNew ? '등록' : '저장'),
      !D.isNew ? h('button', { class: 'btn', onclick: async () => { if (D.dirty && !(await saveDrawer(true))) return; S.docCase = c.id; await closeDrawer(true); go('docs'); } }, '공문 생성') : null,
      !D.isNew ? h('button', { class: 'btn', onclick: async () => { if (D.dirty && !(await saveDrawer(true))) return; S.lookupAddr = c.address; await closeDrawer(true); go('lookup'); } }, '지번 조회') : null,
      h('div', { style: 'flex:1' }),
      !D.isNew ? h('button', { class: 'btn danger', onclick: async () => { if (!(await confirmBox('이 건을 삭제할까요?', `${c.mgmtNo} ${c.address}\n처분 이력·이행강제금·첨부파일이 함께 삭제됩니다. (자동 백업에서 복원할 수 있으나 첨부파일은 복원되지 않습니다)`, '삭제', true))) return;
        try { await api('DELETE', '/api/cases/' + c.id); S.cases = S.cases.filter(x => x.id !== c.id); toast('삭제했습니다'); closeDrawer(true); } catch (e) { fail(e); } } }, '삭제') : null));
  w.replaceChildren(panel); w.hidden = false;
  w.onmousedown = e => { if (e.target === w) closeDrawer(); };
}
function articleChecks(arr, onchange) {
  const all = [...ARTICLES, ...arr.filter(a => !ARTICLES.includes(a))];
  const box = h('div', { class: 'checks' });
  const draw = () => box.replaceChildren(...all.map(a => h('label', {}, h('input', { type: 'checkbox', checked: arr.includes(a), onchange: e => { if (e.target.checked) arr.push(a); else arr.splice(arr.indexOf(a), 1); onchange && onchange(); } }), a)),
    h('button', { class: 'btn sm', type: 'button', onclick: async () => { const i = h('input', { type: 'text', placeholder: '예) 제48조(구조내력 등)' }); const v = await modal({ title: '조항 직접 입력', body: i, buttons: [{ label: '취소', value: null }, { label: '추가', cls: 'pri', onclick: () => i.value.trim() || false }] });
      if (v && !arr.includes(v)) { if (!all.includes(v)) all.push(v); arr.push(v); onchange && onchange(); draw(); } } }, '+ 직접 입력'));
  draw(); return box;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && D && $('#modalWrap').hidden) closeDrawer(); });

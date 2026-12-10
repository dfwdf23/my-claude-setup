'use strict';
// ───────── 민원 지번 조회 ─────────
function fullAddr(a) {
  a = String(a || '').trim().replace(/\s+/g, ' ');
  const pre = (S.set.sigungu || '').trim();
  if (!a || !pre) return a;
  const lastWord = pre.split(' ').pop();
  return a.includes(lastWord) ? a : pre + ' ' + a;
}
const siteURL = (s, addr) => s.url.split('{주소}').join(encodeURIComponent(addr));
const L = { opened: false, remote: false };
function viewLookup() {
  const input = h('input', { type: 'text', placeholder: '지번 입력  예) ○○동 123-4', value: S.lookupAddr, 'aria-label': '지번', autofocus: true });
  const out = h('div', {});
  const addr = () => fullAddr(input.value);
  const typeTo = async s => {
    if (!addr()) return toast('지번을 입력해 주세요', true);
    try { await api('POST', '/api/lookup/type', { key: s.key, text: addr(), selector: s.selector || '' }); toast(`${s.name} 탭에 지번을 입력했습니다`); }
    catch (e) { fail(e); }
  };
  const drawOut = () => {
    const a = addr(), key = norm(input.value);
    const hits = key.length >= 2 ? S.cases.filter(c => norm(c.address).includes(key) || (norm(c.address).length >= 4 && key.includes(norm(c.address)))) : [];
    out.replaceChildren(
      L.opened ? h('div', { class: 'card', style: 'margin-bottom:16px' }, h('h3', {}, '조회 창 리모컨'),
        L.remote ? h('p', { class: 'small muted', style: 'margin-top:-6px' }, `조회 창은 탭 ${S.set.sites.length}개가 한 창에 묶여 열립니다. 로그인(인증서)이 필요한 사이트는 직접 로그인한 뒤, 그 사이트의 주소 입력칸을 한 번 클릭해 두고 아래 버튼을 누르면 지번이 대신 입력됩니다.`)
          : h('div', { class: 'note warn', style: 'margin-bottom:10px' }, 'Edge/Chrome을 찾지 못해 기본 브라우저로 열었습니다. 이 경우 탭 자동입력(리모컨)은 쓸 수 없고, 지번은 복사되어 있으니 Ctrl+V로 붙여 넣으세요.'),
        h('div', { class: 'sitecards' }, S.set.sites.map(s => h('div', { class: 'sitecard' }, h('b', {}, s.name), h('div', { class: 'u' }, s.url.includes('{주소}') || (s.key === 'eum' && L.parcel) ? '지번으로 바로 검색되어 열립니다' : s.key === 'eum' && L.why ? L.why : '로그인 후 입력칸 클릭 → 지번 입력'),
          h('button', { class: 'btn sm', disabled: !L.remote, onclick: () => typeTo(s) }, '이 탭으로 가서 지번 입력'))))) : null,
      a ? h('div', { class: 'card' }, h('div', { class: 'row', style: 'margin-bottom:10px' }, h('h3', { style: 'margin:0;flex:1' }, `이 지번의 기존 위반 이력 — ${hits.length}건`),
        h('button', { class: 'btn sm pri', onclick: () => openDrawer(null, { address: input.value.trim(), source: '민원' }) }, '이 지번으로 신규 등록')),
        hits.length ? h('div', { class: 'alist' }, hits.slice(0, 30).map(c => h('button', { onclick: () => openDrawer(c.id) }, h('span', { class: 'chip ' + stageCls(c.stage) }, c.stage), h('span', { class: 'a1' }, c.address, h('span', { class: 'muted' }, ` · ${c.vtype || ''} · ${c.owner || '-'}`)), h('span', { class: 'small muted num' }, c.receivedDate))))
          : h('div', { class: 'muted small' }, '대장에 같은 지번으로 등록된 건이 없습니다.')) : null);
  };
  const open = async () => {
    const a = addr();
    if (!a) { input.focus(); return toast('지번을 입력해 주세요', true); }
    S.lookupAddr = input.value;
    try { await navigator.clipboard.writeText(a); } catch {}
    try {
      // 토지이음은 지번을 필지고유번호(PNU)로 바꿔 그 필지 화면을 바로 연다. 바꾸지 못하면 첫 화면을 연다.
      const eum = S.set.sites.find(s => s.key === 'eum'); let parcel = null, why = '';
      if (eum) { try { parcel = await api('POST', '/api/lookup/pnu', { addr: a, site: eum.url }); } catch (e) { why = e.message; } }
      L.parcel = parcel; L.why = why;
      const r = await api('POST', '/api/lookup/open', { sites: S.set.sites.map(s => s.key === 'eum' && parcel && parcel.url ? { key: s.key, url: parcel.url, navigate: true } : { key: s.key, url: siteURL(s, a), navigate: s.url.includes('{주소}') }) });
      L.opened = true; L.remote = r.remote;
      toast(parcel ? `조회 창을 열었습니다 · 토지이음은 ${parcel.name} ${parcel.lot} 필지 화면으로 열었습니다` : '조회 창을 열었습니다 · 지번을 클립보드에 복사했습니다' + (why ? ` (토지이음 자동 조회 안 됨: ${why})` : ''), !parcel && !!why);
    } catch (e) { fail(e); }
    drawOut();
  };
  input.addEventListener('input', () => { S.lookupAddr = input.value; drawOut(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) open(); });
  drawOut();
  return [
    header('민원 지번 조회', '지번만 넣으면 필요한 사이트를 창 하나에 탭으로 묶어 엽니다.'),
    h('div', { class: 'card', style: 'margin-bottom:16px' }, h('div', { class: 'bigsearch' }, input, h('button', { class: 'btn pri', onclick: open }, '조회 창 열기')),
      h('p', { class: 'small muted', style: 'margin:10px 0 0' }, S.set.sigungu ? `시·군·구 “${S.set.sigungu}”가 자동으로 앞에 붙습니다. ` : '설정에서 시·군·구를 지정하면 동·지번만 입력해도 됩니다. ', '열리는 사이트: ' + S.set.sites.map(s => s.name).join(' · '))),
    out,
  ];
}

// ───────── 공문 생성 ─────────
const blankUnit = () => ({ kind: '', dong: '', floor: '', use: '', structure: '', area: '', year: '', note: '', fixed: '' });
const fixNote = () => '시정완료'; // 양식의 비고 칸이 좁아 날짜는 넣지 않는다(날짜는 줄별 시정일로 보관)
const unitArea = u => parseFloat(String(u.area).replace(/,/g, '')) || 0;
const UNIT_COLS = [['kind', '구분', '증축'], ['dong', '동별', '1'], ['floor', '층별', '1'], ['use', '용도', '창고'], ['structure', '구조', '경량철골구조'], ['area', '위반면적(㎡)', ''], ['year', '행위년도', ''], ['note', '비고', '']];
const DOCF = { type: 'prior', docNo: '', owner: '', ownerAddr: '', address: '', siteDesc: '', zone: '', tag: '', refNo: '', refDate: '', line1: '', srcDoc: '', units: [blankUnit()], desc: '', area: '', structure: '', use: '', date: '', period: '30', due: '', articles: [], amount: '', caseId: '' };
// 행정절차 순서: [공문 종류, 이력에 남는 이름]
const FLOW = [['prior', '사전통지'], ['order', '시정명령'], ['urge', '시정촉구'], ['notice', '부과예고'], ['levy', '이행강제금 부과']];
const nextDoc = c => CLOSED.includes(c.stage) ? null : ({ 사전통지: 'order', 시정명령: 'urge', 시정촉구: 'notice', 부과예고: 'levy', '이행강제금 부과': 'notice' })[c.stage] || 'prior';
const dongShort = c => { const d = String(c.dong || '').trim() || ((/(\S+(?:읍|면|동))(?:\s|$)/.exec(c.address || '') || [])[1] || ''); return d.replace(/(읍|면)$/, ''); };
const nameTag = n => { n = String(n || '').trim(); return !n ? '' : n.length >= 3 ? n.slice(0, -1) + '#' : n[0] + '#'; };
// 합계는 위반 부분만: 구분이 '기존'인 줄(적법한 기존 건축물)은 넣지 않는다
// 세로로 합친 칸: 줄의 m 에 열 이름이 있으면 그 칸은 윗줄 칸에 합쳐진 것이다
const groupTop = (us, r, k) => { while (r > 0 && (us[r].m || []).includes(k)) r--; return r; };
const groupEnd = (us, r, k) => { while (r + 1 < us.length && (us[r + 1].m || []).includes(k)) r++; return r; };
// 줄마다 8칸의 세로 폭: 0 = 윗칸에 합쳐짐, n = 아래로 n줄 차지
const unitSpans = us => us.map((u, i) => UNIT_COLS.map(([k]) => i > 0 && (u.m || []).includes(k) ? 0 : groupEnd(us, i, k) - i + 1));
const isViol = u => String(u.kind || '').trim() !== '기존';
const unitSum = us => { const t = us.filter((u, i) => isViol(u) && !(i > 0 && (u.m || []).includes('area'))).reduce((s, u) => s + (parseFloat(String(u.area).replace(/,/g, '')) || 0), 0); return t ? (+t.toFixed(2)).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : ''; };
function fillDocFromCase(c, keepType) {
  // 바로 앞 단계 공문(사전통지 → 시정명령 → 2차 …)의 문서번호·시행일이 1번 문장에 들어간다
  const prior = [...c.history].filter(x => ['사전통지', '시정명령', '시정촉구'].includes(x.kind)).sort((a, b) => String(a.date).localeCompare(String(b.date))).pop();
  const units = (c.units || []).length ? structuredClone(c.units) : [{ ...blankUnit(), use: c.use || '', structure: c.structure || '', area: c.area ? String(c.area) : '' }];
  Object.assign(DOCF, { caseId: c.id, owner: c.owner, ownerAddr: c.ownerAddr, address: fullAddr(c.address), siteDesc: c.siteDesc || '', zone: c.zone || '', tag: [dongShort(c), nameTag(c.owner)].filter(Boolean).join('-'), units,
    refNo: prior ? ((/-(\d{2,})/.exec(prior.note || '') || [])[1] || '') : '', refDate: prior ? prior.date : '',
    desc: c.desc, area: c.area ? String(c.area) : '', structure: c.structure, use: c.use, articles: [...c.articles] });
  const last = [...c.fines].sort((a, b) => b.round - a.round)[0];
  Object.assign(DOCF, { amount: last ? String(last.amount) : '', docNo: '', due: '' });
  if (!keepType) { const n = nextDoc(c); if (n) DOCF.type = n; }
  DOCF.stepKey = ''; DOCF.seen = {}; DOCF.line1 = ''; DOCF.srcDoc = ''; DOCF.srcName = '';
}
function docValues() {
  const f = DOCF, days = +f.period;
  const due = days ? addDays(f.date, days) : f.due;
  return { due, map: {
    기관명: S.set.org, 기관장: S.set.head, 담당부서: S.set.dept, 담당자: S.set.officer, 연락처: S.set.tel, 기관주소: S.set.orgAddr,
    문서번호: f.docNo, 건축주: f.owner, 수신: f.owner, 건축주주소: f.ownerAddr, 대지위치: f.siteDesc || f.address, 지번: f.address, 지역지구: f.zone, 제목꼬리: f.tag, 위반내용: f.desc, 위반면적: f.area, 구조: f.structure, 용도: f.use,
    조항: f.articles.join(', '), 관련문서: `${S.set.org} ${S.set.dept}-${f.refNo || '____'}(${korDate(f.refDate) || '____'})`,
    위반조항: f.articles.length ? f.articles.map(a => '「건축법」 ' + a).join(', ') : '', 시행일자: korDate(f.date), 시정기간: days ? `통지일로부터 ${days}일 이내` : '지정 기한 내', 시정기한: korDate(due),
    이행강제금액: f.amount ? won(f.amount) : '',
  } };
}
// 1번 문장(이전 공문을 가리키는 줄). 직접 고친 문장이 있으면 그대로 쓴다.
const line1Default = () => `1. 귀하의 건강과 무궁한 발전을 기원하며, ${docValues().map.관련문서}호와 관련입니다.`;
const docLine1 = () => (DOCF.line1 || '').trim() || line1Default();
const bodyOf = t => DOCF.type !== 'prior' && DOCS[DOCF.type].odt && (DOCF.line1 || '').trim() ? String(t.body).replace(/^1\.[^\n]*/, () => DOCF.line1.trim().replace(/\{\{/g, '{ {')) : String(t.body);
const fillTpl = (text, map) => String(text).replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (m, k) => k === '표' ? m : k in map ? (map[k] || '____') : m);
const docRecv = () => (DOCF.owner || '____') + ' 귀하' + (DOCF.ownerAddr ? ` (${DOCF.ownerAddr})` : '');
const docUnits = () => DOCF.units.filter(u => UNIT_COLS.some(([k]) => String(u[k] || '').trim()));
// 틀의 {{키}} 자리를 값으로 바꾸되, 값마다 표시(span)를 달아 "지금 입력 중인 칸"을 미리보기에서 짚어 줄 수 있게 한다
function fillNodes(text, map, hl) {
  const out = []; let last = 0; text = String(text);
  text.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (m, k, pos) => { if (!(k in map)) return m; out.push(text.slice(last, pos)); last = pos + m.length; out.push(h('span', { class: 'fv' + (hl && hl.has(k) ? ' cur' : '') + (map[k] ? '' : ' empty') }, map[k] || '____')); return m; });
  out.push(text.slice(last)); return out;
}
function unitTable(map, hl) {
  const on = k => hl && hl.has(k) ? ' cur' : '';
  return h('div', { class: 'utable' }, h('div', {}, '가. 위반건축물 내용'), h('div', {}, '  - 대지위치 : ', h('span', { class: 'fv' + on('대지위치') }, map.대지위치 || '____')), h('div', {}, '  - 지역지구 : ', h('span', { class: 'fv' + on('지역지구') }, map.지역지구 || '____')), h('div', {}, '  - 동(층)별개요'),
    h('table', { class: on('표').trim() }, h('thead', {}, h('tr', {}, UNIT_COLS.map(([, n]) => h('th', {}, n)))),
      h('tbody', {}, (us => { const sp = unitSpans(us); return us.map((u, i) => h('tr', {}, UNIT_COLS.map(([k], j) => sp[i][j] === 0 ? null : h('td', { rowspan: sp[i][j] }, u[k])))); })(docUnits()), h('tr', {}, h('td', { colspan: 5 }, '합 계'), h('td', {}, unitSum(DOCF.units)), h('td', {}), h('td', {})))));
}
function buildPaper(hl) {
  const t = tpl(DOCF.type), { map } = docValues(), parts = bodyOf(t).split('{{표}}');
  return h('div', { class: 'paper' },
    h('div', { class: 'org' }, S.set.org),
    h('div', { class: 'meta' }, h('div', {}, h('b', {}, '수신'), h('span', { class: 'fv' + (hl && hl.has('수신') ? ' cur' : '') }, docRecv())), h('div', {}, h('b', {}, '(경유)'), h('span', {})), h('div', { class: 'title-line' }, h('b', {}, '제목'), h('span', { class: hl && hl.has('제목') ? 'fv cur' : '' }, fillNodes(t.title, map, hl)))),
    h('div', { class: 'body' }, parts.flatMap((p, i) => i ? [unitTable(map, hl), ...fillNodes(p.replace(/^\n/, ''), map, hl)] : fillNodes(p.replace(/\n$/, ''), map, hl))),
    h('div', { class: 'sign' }, S.set.head),
    h('div', { class: 'foot' }, h('div', {}, `담당 ${S.set.officer || '____'}   ${S.set.dept}`), h('div', {}, '시행 ', h('span', { class: 'fv' + (hl && hl.has('문서번호') ? ' cur' : '') }, `${S.set.dept}-${DOCF.docNo || '____'}`), ` (${korDate(DOCF.date)})`), h('div', {}, [S.set.orgAddr, S.set.tel && '전화 ' + S.set.tel].filter(Boolean).join(' / '))));
}
// 대상 건의 행정절차 진행 현황: 지금 단계, 이전에 보낸 공문, 다음 공문을 만들었는지
function flowPanel(c) {
  const hist = [...c.history].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const of = kind => hist.filter(x => x.kind === kind), nd = nextDoc(c), cur = FLOW.findIndex(([, k]) => k === c.stage);
  const sent = hist.filter(x => FLOW.some(([, k]) => k === x.kind)).reverse();
  return h('div', { class: 'card flow' },
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('h3', { style: 'margin:0' }, '행정절차 진행 현황'), h('span', {}, '현재 단계 ', h('span', { class: 'chip ' + stageCls(c.stage) }, c.stage), c.dueDate && !CLOSED.includes(c.stage) ? h('span', { class: 'small muted' }, ` 기한 ${c.dueDate} `) : null, ddayEl(c))),
    h('ol', { class: 'steps' }, FLOW.map(([type, kind], i) => { const done = of(kind), last = done[done.length - 1];
      return h('li', { class: (done.length ? 'done' : '') + (i === cur ? ' cur' : '') + (nd === type ? ' next' : '') },
        h('b', {}, kind === '이행강제금 부과' ? '부과' : kind), h('span', { class: 'small' }, done.length ? `생성 ${last.date}${done.length > 1 ? ` (${done.length}회)` : ''}` : '미생성'),
        nd === type ? h('button', { class: 'btn sm pri', onclick: () => { fillDocFromCase(c); render(); } }, DOCF.type === type ? '작성 중' : '다음 작성') : null); })),
    CLOSED.includes(c.stage) ? h('p', { class: 'small muted', style: 'margin:10px 0 0' }, '종결된 건입니다. 다음 단계 공문이 없습니다.') : null,
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn sm', onclick: () => importFixDoc(c.id) }, '시정완료·일부시정 문서 넣기'),
      h('span', { class: 'small muted' }, (c.units || []).some(u => u.fixed) ? `시정된 부분 ${c.units.filter(u => u.fixed).length} / ${c.units.length}줄 — 다음 공문 비고에 들어갑니다` : '시정 확인 공문(PDF·한글)을 넣으면 시정된 부분을 찾아 다음 공문 비고에 반영합니다')),
    h('div', { class: 'small', style: 'font-weight:600;color:var(--ink2);margin:14px 0 4px' }, '이전 공문'),
    sent.length ? h('ul', { class: 'sent' }, sent.slice(0, 8).map(x => h('li', {}, h('span', { class: 'num muted' }, x.date), h('b', {}, x.kind), h('span', {}, [x.note, x.due && `기한 ${x.due}`].filter(Boolean).join(' · ')))))
      : h('p', { class: 'small muted', style: 'margin:0' }, '아직 보낸 공문 기록이 없습니다. 공문을 만든 뒤 “대장에 반영”을 누르면 여기에 쌓입니다.'));
}
// 시정완료(또는 일부 시정) 문서를 넣으면: 건에 첨부해 보관하고, 글자를 읽어 어느 줄이 시정됐는지 찾아 확인받은 뒤 반영한다.
function guessFix(text, units) {
  const t = String(text || ''), flat = t.replace(/\s+/g, ' ');
  const dm = /(?:시정|철거|원상복구|완료|확인)[^0-9]{0,40}((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(flat) || /((?:19|20)\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/.exec(flat);
  const date = dm ? `${dm[1]}-${pad(+dm[2])}-${pad(+dm[3])}` : today();
  const partial = /일부/.test(flat), done = /(시정|철거|원상\s*복구)[가-힣\s]{0,8}(완료|확인|되었|하였|됨)/.test(flat);
  // 문장 단위로 본다: 그 줄의 면적(또는 "N동")이 나온 문장에 철거·시정·원상복구가 있고 "미시정" 같은 말이 없으면 시정된 줄로 본다
  const sents = t.split(/\n+|(?<=[다음함됨])\.\s*/).map(x => x.replace(/\s+/g, ' ').replace(/(\d),(?=\d{3})/g, '$1')).filter(Boolean);
  const fixedIn = x => /(철거|시정|원상\s*복구|멸실|제거)/.test(x) && !/(미\s*시정|미\s*이행|시정되지|하지\s*않|않았|불이행)/.test(x);
  const hit = units.map(u => { const a = unitArea(u);
    const byArea = a ? new RegExp(`(^|[^0-9.])${String(a).replace('.', '\\.')}0*\\s*(㎡|m2|m²|제곱)`) : null, byDong = u.dong ? new RegExp(`(^|[^0-9])${u.dong}\\s*동`) : null;
    const mine = sents.filter(x => (byArea && byArea.test(x)) || (byDong && byDong.test(x)));
    return mine.length > 0 && mine.every(fixedIn); });
  const any = hit.some(Boolean);
  // 줄을 특정하지 못했고 "일부"라는 말도 없이 시정완료라고 적혀 있으면 전부 시정으로 본다
  const picks = units.map((u, i) => u.fixed ? false : any ? hit[i] : (done && !partial));
  return { date, partial, done, picks };
}
async function importFixDoc(caseId, pre) {
  const c0 = S.cases.find(x => x.id === caseId); if (!c0) return;
  const file = h('input', { type: 'file', accept: '.pdf,.hwp,.hwpx,.odt,.docx,.txt' });
  const picked = pre || await modal({ title: '시정완료·일부시정 문서 넣기', body: h('div', {}, h('p', { style: 'margin-top:0' }, '시정 확인 공문이나 결과 보고(PDF, 한글 hwp·hwpx, odt, docx)를 선택하세요. 파일은 이 건의 첨부로 보관하고, 내용을 읽어 시정된 부분을 찾아 드립니다.'), file),
    buttons: [{ label: '취소', value: null }, { label: '읽기', cls: 'pri', onclick: () => file.files[0] || (toast('파일을 선택해 주세요', true), false) }] });
  if (!picked) return;
  let text = '', note = '';
  try { const fd = new FormData(); fd.append('file', picked, picked.name); const r = await api('POST', '/api/extract', fd); if (r.ok) text = r.text || ''; else note = r.note || ''; } catch (e) { note = e.message; }
  try { const fd = new FormData(); fd.append('file', picked, picked.name); const out = await api('POST', `/api/cases/${caseId}/attachments`, fd); putLocal(structuredClone({ ...S.cases.find(x => x.id === caseId), attachments: out.attachments, updatedAt: out.updatedAt })); }
  catch (e) { return fail(e); }
  const c = structuredClone(S.cases.find(x => x.id === caseId)); c.units = c.units || [];
  const g = guessFix(text, c.units), dateIn = h('input', { type: 'date', value: g.date }), allBox = h('input', { type: 'checkbox', style: 'width:auto' });
  const boxes = c.units.map((u, i) => h('input', { type: 'checkbox', style: 'width:auto', checked: g.picks[i], disabled: !!u.fixed }));
  const sync = () => { allBox.checked = c.units.length ? boxes.every((b, i) => b.checked || c.units[i].fixed) : (g.done && !g.partial); }; sync(); boxes.forEach(b => b.addEventListener('change', sync));
  const ok = await modal({ title: `시정 내용 확인 — ${picked.name}`, wide: true, body: h('div', {},
    h('p', { style: 'margin-top:0' }, text.trim() ? '문서에서 찾은 내용입니다. 시정된 줄이 맞는지 확인하고 틀리면 고쳐 주세요. 체크한 줄은 다음 공문의 비고에 “시정완료”로 들어갑니다.' : `문서의 글자를 읽지 못했습니다${note ? ` (${note})` : ''}. 파일은 첨부로 보관했으니, 시정된 줄을 직접 체크해 주세요.`),
    h('div', { class: 'form', style: 'margin-bottom:12px' }, field('시정 확인일', dateIn)),
    c.units.length ? h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['시정', ...UNIT_COLS.slice(0, 7).map(x => x[1]), '상태'].map(x => h('th', { style: 'cursor:default' }, x)))),
      h('tbody', {}, c.units.map((u, i) => h('tr', { style: 'cursor:default' }, h('td', {}, boxes[i]), UNIT_COLS.slice(0, 7).map(([k]) => h('td', {}, u[k])), h('td', {}, u.fixed ? `이미 시정 ${u.fixed}` : ''))))))
      : h('p', { class: 'note warn' }, '이 건에는 저장된 동(층)별개요가 없습니다. 사전통지·시정명령 공문에서 “대장에 반영”을 한 번 하면 줄별로 시정 여부를 관리할 수 있습니다.'),
    h('label', { class: 'row small', style: 'margin-top:12px;font-weight:600' }, allBox, '모든 위반사항이 시정되었습니다 (처리단계를 “시정완료”로 바꿈)'),
    text.trim() ? h('details', { style: 'margin-top:10px' }, h('summary', { class: 'small muted', style: 'cursor:pointer' }, '읽은 글자 보기'), h('pre', { class: 'small', style: 'white-space:pre-wrap;max-height:200px;overflow:auto;background:var(--fill);padding:10px;border-radius:6px' }, text.slice(0, 4000))) : null),
    buttons: [{ label: '반영하지 않음 (첨부만)', value: false }, { label: '반영', cls: 'pri', value: true }] });
  if (!ok) { toast('파일은 첨부로 보관했습니다'); return render(); }
  const d = dateIn.value || today(); let n = 0;
  c.units.forEach((u, i) => { if (boxes[i].checked && !u.fixed) { u.fixed = d; if (!u.note) u.note = fixNote(d); n++; } });
  const all = allBox.checked;
  c.history.push({ id: uid(), date: d, kind: all ? '시정완료 확인' : '기타', note: (all ? '전부 시정' : `일부 시정 ${n}줄`) + ` · ${picked.name}` });
  if (all) { c.stage = '시정완료'; c.dueDate = ''; }
  try { const saved = await saveCase(c); if (DOCF.caseId === caseId) fillDocFromCase(saved); toast(all ? '시정완료로 반영했습니다' : `일부 시정 ${n}줄을 반영했습니다 · 다음 공문 비고에 들어갑니다`); render(); } catch (e) { fail(e); }
}
// 건에 붙어 있는 사전통지 공문(가져온 폴더의 "사전통지" 단계 파일 등)을 읽어 그 내용을 다음 공문에 그대로 반영한다.
// 대장에 이미 저장된 값(일부 시정 표시가 있는 동(층)별개요 등)이 있으면 그것을 우선하고, 비어 있는 항목만 공문에서 채운다.
function priorAttachment(c) {
  const ok = (c.attachments || []).filter(a => /\.(odt|hwpx|docx|hwp|pdf)$/i.test(a.file) && (a.folder === '사전통지' || /사전\s*통지/.test(a.name)) && !/붙임|첨부/.test(a.name));
  const pref = ['odt', 'hwpx', 'docx', 'hwp', 'pdf'], ext = a => a.file.split('.').pop().toLowerCase();
  return ok.sort((a, b) => (ymdOfName(b.name) || '').localeCompare(ymdOfName(a.name) || '') || pref.indexOf(ext(a)) - pref.indexOf(ext(b)))[0] || null;
}
async function loadPriorDoc(c) {
  const a = priorAttachment(c); if (!a || DOCF.srcDoc === a.id || DOCF.type === 'prior') return false;
  // 같은 공문이 pdf·odt 둘 다 있으면 표까지 읽히는 쪽부터
  const same = (c.attachments || []).filter(x => x.folder === a.folder && baseOfName(x.name) === baseOfName(a.name)), pref = ['odt', 'hwpx', 'docx', 'hwp', 'pdf'];
  same.sort((x, y) => pref.indexOf(x.file.split('.').pop().toLowerCase()) - pref.indexOf(y.file.split('.').pop().toLowerCase()));
  let p = null, used = null;
  for (const x of same) { try { const blob = await (await fetch(`/api/cases/${c.id}/attachments/${x.id}?dl=1`)).blob(); const fd = new FormData(); fd.append('file', new File([blob], x.name), x.name);
      const r = await api('POST', '/api/extract', fd); const q = r.ok ? parseGongmun(r.text, r.tables, r.merged) : null; if (q && (!p || q.units.length > p.units.length)) { p = q; used = x; if (q.units.length) break; } } catch {} }
  if (DOCF.caseId !== c.id) return false; // 읽는 사이에 다른 건을 골랐다
  DOCF.srcDoc = a.id; if (!p) return false;
  const f = DOCF, has = u => (u || []).some(x => UNIT_COLS.some(([k]) => String(x[k] || '').trim()) && (x.area || x.kind || x.dong));
  if (p.owner && !f.owner) f.owner = p.owner; if (p.ownerAddr && !f.ownerAddr) f.ownerAddr = p.ownerAddr;
  if (p.address && (!f.address || !/(리|동|가)\s*(산\s*)?\d/.test(f.address))) f.address = p.address; // 폴더 이름에는 리가 없으므로 공문의 지번을 쓴다
  if (p.siteDesc && !f.siteDesc && norm(p.siteDesc) !== norm(f.address)) f.siteDesc = p.siteDesc;
  if (p.zone && !f.zone) f.zone = p.zone;
  if (p.units.length && !has(c.units)) f.units = p.units.map(u => ({ ...blankUnit(), ...u }));
  if (p.articles.length && !f.articles.length) f.articles = [...p.articles];
  if (p.tag && !/#$/.test(f.tag || '')) f.tag = p.tag;
  // 1번 문장에 들어갈 "이전 공문": 바로 앞 단계가 사전통지일 때만 이 공문의 번호·시행일을 쓴다
  const lastSent = [...c.history].filter(x => ['사전통지', '시정명령', '시정촉구'].includes(x.kind)).sort((x, y) => String(x.date).localeCompare(String(y.date))).pop();
  if (!lastSent || lastSent.kind === '사전통지') { if (p.docNo) f.refNo = p.docNo; const d = p.date || ymdOfName(used.name) || (lastSent && lastSent.date) || ''; if (d) f.refDate = d; }
  f.srcName = used.name; f.seen = { case: 1, type: 1, recv: 1, addr: 1, site: 1, zone: 1, units: 1, arts: 1 }; f.stepKey = 'ref';
  return true;
}
function viewDocs() {
  if (!DOCF.date) DOCF.date = today();
  if (S.docCase) { const c = S.cases.find(x => x.id === S.docCase); if (c) fillDocFromCase(c); S.docCase = null; }
  const f = DOCF, paperBox = h('div', { class: 'paperbox' }), isOdt = () => !!DOCS[f.type].odt;
  const dueInput = h('input', { type: 'date', oninput: e => { f.due = e.target.value; redraw(); } });
  const dueLabel = h('span', {});
  let hl = new Set();
  function redraw() {
    const { due } = docValues();
    dueInput.value = due; dueInput.disabled = !!+f.period;
    dueLabel.textContent = DOCS[f.type].dueLabel;
    const paper = buildPaper(hl); paperBox.replaceChildren(paper);
    // 미리보기 영역 너비에 맞춰 A4 용지를 축소해 한눈에 보이게 한다(인쇄는 항상 실제 크기).
    const fit = () => { if (paperBox.clientWidth) paper.style.zoom = Math.min(1, (paperBox.clientWidth - 56) / paper.offsetWidth * (+paper.style.zoom || 1)).toFixed(3); };
    paper.style.zoom = 1; requestAnimationFrame(() => { paper.style.zoom = 1; fit(); });
  }
  const bind = (k, el) => { el.addEventListener('input', () => { f[k] = el.value; redraw(); }); return el; };
  const tin = (k, ph) => bind(k, h('input', { type: 'text', value: f[k], placeholder: ph || '' }));
  const listId = 'caseList', picked = S.cases.find(x => x.id === f.caseId);
  const pick = h('input', { type: 'text', list: listId, placeholder: '관리번호·지번·건축주로 찾기', value: picked ? caseLabel(picked) : '',
    oninput: e => { const c = S.cases.find(x => caseLabel(x) === e.target.value); if (c) { fillDocFromCase(c); render(); } else if (f.caseId) { f.caseId = ''; render(); } } });
  if (picked && f.type !== 'prior' && f.srcDoc === '' && priorAttachment(picked)) { f.srcDoc = 'loading'; loadPriorDoc(picked).then(ok => { if (f.srcDoc === 'loading') f.srcDoc = 'none'; if (ok) { toast(`기존 사전통지 공문(${f.srcName})의 내용을 반영했습니다 · 1번 문장과 시정기간을 확인하세요`); if (S.view === 'docs') render(); } }); }
  const record = async () => {
    const c = S.cases.find(x => x.id === f.caseId);
    if (!c) return toast('대장에서 대상 건을 먼저 선택해 주세요', true);
    const d = DOCS[f.type], { due } = docValues();
    const msg = `${c.mgmtNo} ${c.address}\n\n· 처분 이력에 “${d.name}” (${f.date}) 추가\n· 처리단계 → ${d.stage}\n· 시정기한 → ${due || '(변경 없음)'}` + (isOdt() ? '\n· 건축주 주소·지역지구·동(층)별개요 저장 (다음 공문에서 그대로 사용)' : '');
    if (!(await confirmBox('대장에 반영할까요?', msg, '반영'))) return;
    const n = structuredClone(c);
    const it = { id: uid(), date: f.date, kind: HKINDS.includes(d.stage) ? d.stage : d.name, note: f.docNo ? `${S.set.dept}-${f.docNo}` : '' };
    if (due) it.due = due;
    n.history.push(it);
    n.stage = d.stage; if (due) n.dueDate = due;
    n.articles = [...f.articles];
    if (isOdt()) { n.owner = f.owner; n.ownerAddr = f.ownerAddr; n.zone = f.zone; n.siteDesc = f.siteDesc; n.units = structuredClone(docUnits()); const a = parseFloat(unitSum(f.units).replace(/,/g, '')); if (a) n.area = a; }
    try { await saveCase(n); toast('대장에 반영했습니다'); render(); } catch (e) { fail(e); }
  };
  const printDoc = () => { $('#printArea').replaceChildren(buildPaper()); window.print(); };
  const textOf = () => { const t = tpl(f.type), { map } = docValues(); const tbl = ['가. 위반건축물 내용', `  - 대지위치 : ${map.대지위치}`, `  - 지역지구 : ${map.지역지구}`, '  - 동(층)별개요', UNIT_COLS.map(c => c[1]).join('\t'), ...docUnits().map(u => UNIT_COLS.map(([k]) => u[k]).join('\t')), `합 계\t\t\t\t\t${unitSum(f.units)}`].join('\n');
    return `제목  ${fillTpl(t.title, map)}\n\n${fillTpl(bodyOf(t), map).replace('{{표}}', tbl)}`; };
  const copyDoc = async () => { try { await navigator.clipboard.writeText(textOf()); toast('제목과 본문을 복사했습니다 · 한글/온나라에 붙여 넣으세요'); } catch { toast('복사에 실패했습니다', true); } };
  const saveOdt = async () => {
    if (!f.owner.trim() || !f.address.trim()) return toast('건축주와 지번을 입력해 주세요', true);
    if (!f.articles.length) return toast('건축법 위반조항을 선택해 주세요', true);
    if (f.type !== 'prior' && !f.refNo.trim()) return toast('이전 공문 문서번호를 입력해 주세요(1번 문장에 들어갑니다)', true);
    const { map } = docValues(), title = fillTpl(tpl(f.type).title, map);
    const vals = { 머리말: S.set.slogan || '', 수신: docRecv(), 제목: title, 관련문서: map.관련문서, 첫문장: docLine1(), 지번: map.지번, 조항: map.조항, 기한: map.시정기한, 대지위치: map.대지위치, 지역지구: map.지역지구, 합계: unitSum(f.units),
      건축주: f.owner, 건축주주소: f.ownerAddr, 시행번호: f.docNo ? `${S.set.dept}-${f.docNo}` : '', 전화: S.set.tel || '', 팩스: S.set.fax || '', 전자우편: S.set.email || '' };
    try { const n = await download('/api/doc/odt', { type: f.type, name: title.replace(/#/g, ''), vals, units: docUnits().map(u => UNIT_COLS.map(([k]) => String(u[k] ?? ''))), spans: unitSpans(docUnits()) }, '공문.odt'); toast(`양식 파일 저장: ${n}`); } catch (e) { fail(e); }
  };
  // 동(층)별개요 편집: 칸을 Ctrl+클릭으로 여러 개 고른 뒤 "칸 합치기"를 누르면 같은 열의 이어진 칸이 세로로 합쳐진다.
  const usel = new Set();
  const unitEditor = () => { const box = h('div', { class: 'uedit' });
    const sum = h('b', {}, unitSum(f.units) || '-');
    const changed = () => { sum.textContent = unitSum(f.units) || '-'; redraw(); };
    const merge = () => { let n = 0;
      for (const [k] of UNIT_COLS) { const rows = [...usel].filter(x => x.endsWith(':' + k)).map(x => +x.split(':')[0]).sort((a, b) => a - b);
        for (let a = 0; a < rows.length; a++) { let b = a; while (b + 1 < rows.length && rows[b + 1] <= groupEnd(f.units, rows[b], k) + 1) b++;
          const top = groupTop(f.units, rows[a], k), end = groupEnd(f.units, rows[b], k);
          for (let r = top + 1; r <= end; r++) { const u = f.units[r]; if (!(u.m || []).includes(k)) { u.m = [...(u.m || []), k]; n++; } u[k] = f.units[top][k]; }
          a = b; } }
      usel.clear(); if (!n) toast('같은 열에서 위아래로 이어진 칸을 두 개 이상 Ctrl+클릭으로 고른 뒤 눌러 주세요', true); draw(); changed(); };
    const split = () => { let n = 0;
      for (const x of usel) { const [r, k] = [+x.split(':')[0], x.split(':')[1]], top = groupTop(f.units, r, k), end = groupEnd(f.units, r, k);
        for (let q = top + 1; q <= end; q++) { f.units[q].m = (f.units[q].m || []).filter(y => y !== k); n++; } }
      usel.clear(); if (!n) toast('합쳐진 칸을 Ctrl+클릭으로 고른 뒤 눌러 주세요', true); draw(); changed(); };
    const delRow = i => { const u = f.units[i], nx = f.units[i + 1];
      if (nx) nx.m = (nx.m || []).filter(k => (u.m || []).includes(k)); // 합친 칸의 맨 윗줄을 지우면 다음 줄이 맨 윗줄이 된다
      f.units.splice(i, 1); if (!f.units.length) f.units.push(blankUnit()); usel.clear(); draw(); changed(); };
    const draw = () => { const sp = unitSpans(f.units);
      box.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, UNIT_COLS.map(([, n]) => h('th', {}, n)), h('th', {}, '시정일'), h('th', {}))),
        h('tbody', {}, f.units.map((u, i) => h('tr', {}, UNIT_COLS.map(([k, n, ph], j) => sp[i][j] === 0 ? null : h('td', { rowspan: sp[i][j], class: (usel.has(i + ':' + k) ? 'sel' : '') + (sp[i][j] > 1 ? ' mg' : ''),
            onmousedown: e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); const key = i + ':' + k; usel.has(key) ? usel.delete(key) : usel.add(key); draw(); } } },
            h('input', { type: 'text', value: u[k], placeholder: ph, 'aria-label': `${i + 1}번째 줄 ${n}`, oninput: e => { u[k] = e.target.value; for (let q = i + 1; q <= groupEnd(f.units, i, k); q++) f.units[q][k] = u[k]; changed(); } }))),
          h('td', {}, h('input', { type: 'date', value: u.fixed || '', title: '이 줄이 시정된 날(일부 시정). 넣으면 비고에 시정완료로 적힙니다', 'aria-label': `${i + 1}번째 줄 시정일`, onchange: e => { const was = u.fixed; u.fixed = e.target.value; if (u.fixed && (!u.note || u.note === fixNote(was))) u.note = fixNote(u.fixed); else if (!u.fixed && u.note === fixNote(was)) u.note = ''; draw(); changed(); } })),
          h('td', {}, h('button', { class: 'x', 'aria-label': `${i + 1}번째 줄 삭제`, onclick: () => delRow(i) }, '×')))))),
        h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn sm', onclick: () => { const p = f.units[f.units.length - 1] || {}; f.units.push({ ...blankUnit(), kind: p.kind || '', use: p.use || '', structure: p.structure || '' }); draw(); changed(); } }, '+ 줄 추가'),
          h('button', { class: 'btn sm', disabled: usel.size < 2, onclick: merge }, `칸 합치기${usel.size ? ` (${usel.size}칸 선택)` : ''}`), h('button', { class: 'btn sm', disabled: !usel.size, onclick: split }, '합치기 풀기'),
          h('span', { style: 'flex:1' }), h('span', { class: 'small' }, f.units.some(u => u.fixed) ? `시정된 줄 ${f.units.filter(u => u.fixed).length}개 · ` : '', '위반면적 합계 ', sum, '㎡')),
        h('p', { class: 'small muted', style: 'margin:6px 0 0' }, 'Ctrl 키를 누른 채 칸을 클릭해 여러 칸을 고르면 세로로 합칠 수 있습니다(예: 구분 “증축”을 여러 줄에 걸쳐 한 칸으로).')); };
    draw(); return box; };
  // ── 한 칸씩 입력: 지금 칸만 펼치고, 채운 칸은 한 줄 요약으로 접는다. 오른쪽 미리보기에는 지금 칸이 들어가는 자리가 표시된다. ──
  const typeSel = sel(Object.entries(DOCS).map(([k, d]) => [k, d.name]), f.type); typeSel.addEventListener('input', () => { f.type = typeSel.value; render(); });
  const periodSel = () => bind('period', sel([['10', '10일'], ['15', '15일'], ['20', '20일'], ['30', '30일'], ['60', '60일'], ['90', '90일'], ['0', '기한 직접 지정']], f.period));
  const odt = isOdt(), steps = [];
  const step = (key, label, o) => steps.push({ key, label, ...o });
  step('case', '대상 건', { opt: true, hl: [], val: () => picked ? caseLabel(picked) : '', body: () => [field('대장에서 불러오기 (없으면 건너뛰고 직접 입력)', [pick, h('datalist', { id: listId }, caseOptions())], 'full')] });
  step('type', '공문 종류', { hl: ['제목'], val: () => DOCS[f.type].name, body: () => [field('공문 종류', typeSel, 'full')] });
  step('recv', '건축주(수신)', { hl: ['수신', '건축주', '건축주주소'], val: () => [f.owner, f.ownerAddr].filter(Boolean).join(' · '), body: () => [field('건축주(수신)', tin('owner', '홍길동')), field('건축주 주소', tin('ownerAddr', '도로명 주소'))] });
  if (odt) {
    step('addr', '지번', { hl: ['지번'], val: () => f.address, body: () => [field('지번 (2번 문장에 들어갑니다)', tin('address', '완주군 ○○면 ○○리 123번지'), 'full')] });
    step('site', '가. 대지위치', { opt: true, hl: ['대지위치'], val: () => f.siteDesc, body: () => [field('가. 대지위치 (비우면 지번과 같게)', tin('siteDesc', '완주군 ○○면 ○○리 123번지 외 2필지(124, 125-1)'), 'full')] });
    step('zone', '지역지구', { hl: ['지역지구'], val: () => f.zone, body: () => [field('지역지구', tin('zone', '보전관리지역/준보전산지'), 'full')] });
    step('units', '동(층)별개요', { hl: ['표'], val: () => docUnits().length && unitSum(f.units) ? `${docUnits().length}줄 · 합계 ${unitSum(f.units)}㎡` : '', body: () => [h('div', { class: 'f full' }, unitEditor())] });
  } else {
    step('addr', '대지위치', { hl: ['대지위치', '지번'], val: () => f.address, body: () => [field('대지위치', tin('address'), 'full')] });
    step('desc', '위반내용', { hl: ['위반내용'], val: () => f.desc, body: () => [field('위반내용', bind('desc', h('textarea', {}, f.desc)), 'full')] });
    step('spec', '위반규모', { opt: true, hl: ['위반면적', '구조', '용도'], val: () => [f.area && f.area + '㎡', f.structure, f.use].filter(Boolean).join(' / '), body: () => [field('위반면적(㎡)', tin('area')), field('구조', tin('structure')), field('용도', tin('use'))] });
    if (['notice', 'levy'].includes(f.type)) step('amount', '이행강제금액', { hl: ['이행강제금액'], val: () => f.amount ? won(f.amount) + '원' : '', body: () => [field('이행강제금액(원)', bind('amount', h('input', { type: 'number', min: 0, step: 10, value: f.amount })))] });
  }
  step('arts', '위반조항', { hl: ['조항', '위반조항'], val: () => f.articles.join(', '), body: () => [h('div', { class: 'f full' }, h('span', {}, '건축법 위반조항'), articleChecks(f.articles, () => redraw()))] });
  if (odt && f.type !== 'prior') step('ref', '1번 문장 (이전 공문)', { hl: ['관련문서'], val: () => f.line1.trim() ? f.line1.trim() : f.refNo ? `${S.set.dept}-${f.refNo} (${f.refDate || '시행일 미입력'})` : '',
    body: () => { const ta = h('textarea', { rows: 2, placeholder: line1Default() }, f.line1); ta.addEventListener('input', () => { f.line1 = ta.value; redraw(); });
      return [field('이전 공문 문서번호', tin('refNo', '예) 40167')), field('이전 공문 시행일', bind('refDate', h('input', { type: 'date', value: f.refDate }))),
        h('label', { class: 'f full' }, h('span', {}, '1번 문장 직접 고치기 (비워 두면 위 번호·시행일로 자동 작성)'), ta)]; } });
  step('dates', '시행일·기한', { visit: true, hl: ['시정기한', '시행일자', '시정기간'], val: () => `시행 ${f.date} · ${DOCS[f.type].dueLabel} ${docValues().due || '미정'}`,
    body: () => [field('시행일자', bind('date', h('input', { type: 'date', value: f.date }))), field('시정기간', periodSel()), h('label', { class: 'f full' }, dueLabel, dueInput)] });

  step('no', odt ? '제목 꼬리표·문서번호' : '문서번호', { opt: !odt, hl: ['제목꼬리', '문서번호'], val: () => [odt && f.tag, f.docNo && `${S.set.dept}-${f.docNo}`].filter(Boolean).join(' · '),
    body: () => [odt ? field('제목 꼬리표 (읍면-이름)', tin('tag', '고산-홍길#')) : null, field(odt ? '문서번호 (시행) — 나중에 넣어도 됩니다' : '문서번호', tin('docNo', '예) 12345'))] });
  f.seen = f.seen || {};
  const filled = st => !!st.val() && (!st.visit || f.seen[st.key]);
  if (!f.stepKey && !f.caseId && !f.seen.case) f.stepKey = 'case';
  if (!f.stepKey || (f.stepKey !== '__done' && !steps.some(s => s.key === f.stepKey))) f.stepKey = (steps.find(st => !st.opt && !filled(st)) || { key: '__done' }).key;
  const stepsBox = h('div', { class: 'wiz' }), prog = h('span', { class: 'small muted' });
  const go2 = key => { f.stepKey = key; drawSteps(true); };
  const next = () => { const i = steps.findIndex(s => s.key === f.stepKey); if (i < 0) return; f.seen[steps[i].key] = true; go2(i + 1 < steps.length ? steps[i + 1].key : '__done'); };
  function drawSteps(focus) {
    const cur = steps.findIndex(s => s.key === f.stepKey), done = f.stepKey === '__done';
    hl = new Set(!f.showAll && cur >= 0 ? steps[cur].hl : []);
    prog.textContent = f.showAll ? '모든 칸 보기' : done ? '입력 완료 · 고칠 칸을 누르면 다시 열립니다' : `${cur + 1} / ${steps.length} 단계`;
    stepsBox.replaceChildren(...steps.map((st, i) => {
      if (f.showAll || i === cur) return h('div', { class: 'stp open' + (i === cur && !f.showAll ? ' cur' : '') },
        h('div', { class: 'stp-h' }, h('span', { class: 'n' }, String(i + 1)), st.label, st.opt ? h('span', { class: 'small muted', style: 'font-weight:400' }, '선택') : null),
        h('div', { class: 'form' }, st.body()),
        f.showAll ? null : h('div', { class: 'row', style: 'margin-top:12px' }, i > 0 ? h('button', { class: 'btn sm', onclick: () => go2(steps[i - 1].key) }, '이전') : null,
          h('button', { class: 'btn sm pri', 'data-next': '1', onclick: next }, i === steps.length - 1 ? '완료' : st.opt && !st.val() ? '건너뛰기' : '다음'), h('span', { class: 'small muted' }, 'Enter 키로도 넘어갑니다')));
      if (i < cur || done) return h('button', { class: 'stp sum', onclick: () => go2(st.key) }, h('span', { class: 'n ok' }, '✓'), h('span', { class: 'l' }, st.label), h('span', { class: 'v' }, st.val() || '비움'), h('span', { class: 'e' }, '수정'));
      return null; }).filter(Boolean));
    redraw();
    if (focus) { const el = stepsBox.querySelector('.stp.cur input:not([type=checkbox]),.stp.cur select,.stp.cur textarea'); if (el) el.focus({ preventScroll: false }); const m = paperBox.querySelector('.cur'); if (m) m.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }
  stepsBox.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && !f.showAll && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && e.target !== pick) { e.preventDefault(); const ins = [...stepsBox.querySelectorAll('.stp.cur input:not([type=checkbox]):not(:disabled),.stp.cur select')], k = ins.indexOf(e.target); if (k >= 0 && k < ins.length - 1 && !e.target.closest('.uedit')) ins[k + 1].focus(); else next(); } });
  stepsBox.addEventListener('input', () => { const b = stepsBox.querySelector('[data-next]'), st = steps.find(s => s.key === f.stepKey); if (b && st && st.opt) b.textContent = st.val() ? '다음' : '건너뛰기'; });
  const left = h('div', {}, picked ? flowPanel(picked) : null, h('div', { class: 'card', style: picked ? 'margin-top:16px' : '' },
    h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' }, prog, h('button', { class: 'btn sm', onclick: () => { f.showAll = !f.showAll; render(); } }, f.showAll ? '한 칸씩 입력' : '한 번에 보기')),
    f.srcName && picked && f.type !== 'prior' ? h('p', { class: 'note', id: 'srcNote', style: 'margin:0 0 12px' }, `기존 사전통지 공문 “${f.srcName}”의 내용(수신·지번·대지위치·지역지구·동(층)별개요·위반규정)을 그대로 반영했습니다. 1번 문장과 시정기간만 확인해 고치면 됩니다.`) : null,
    stepsBox,
    h('div', { class: 'row', style: 'margin-top:16px' }, odt ? h('button', { class: 'btn pri', onclick: saveOdt }, '양식 파일(.odt) 저장') : null, h('button', { class: 'btn' + (odt ? '' : ' pri'), onclick: printDoc }, '인쇄 / PDF 저장'), h('button', { class: 'btn', onclick: copyDoc }, '본문 복사'), h('button', { class: 'btn', onclick: record }, '대장에 반영')),
    h('p', { class: 'note', style: 'margin:14px 0 0' }, odt ? '양식 파일(.odt)은 보내주신 기안문 틀 그대로이며 제목·1번·2번·가·나·다 항목만 바뀝니다. 한글이나 온나라 문서편집기에서 열어 쓰세요. 오른쪽은 내용 확인용 미리보기입니다.'
      : '이 종류는 아직 실제 양식을 받지 못해 임시 문안입니다. 문안은 설정 › 공문 문안에서 직접 고칠 수 있습니다.')));
  drawSteps(false);
  return [header('공문 생성', '한 칸씩 채우면 오른쪽 공문에 바로 반영됩니다. 대상 건을 고르면 절차 단계와 이전 공문도 함께 보입니다.', h('button', { class: 'btn', onclick: importGongmun }, '기존 공문 가져오기 (파일·폴더)')), h('div', { class: 'docwrap' }, left, paperBox)];
}
const caseLabel = c => { // 관리번호·지번·건축주가 모두 같은 건이 있으면 번호를 붙여 구분한다
  const base = `${c.mgmtNo} | ${c.address} | ${c.owner || '-'}`;
  const same = S.cases.filter(x => `${x.mgmtNo} | ${x.address} | ${x.owner || '-'}` === base);
  return same.length > 1 ? `${base} #${same.indexOf(c) + 1}` : base;
};
const caseOptions = () => { const out = []; for (const c of S.cases.slice(0, 3000)) out.push(h('option', { value: caseLabel(c) })); return out; };

// ───────── 자료 합치기 · 백업 ─────────
function viewData() {
  const bakBox = h('div', {}, h('span', { class: 'muted small' }, '불러오는 중…'));
  const bakName = n => { const m = /^db-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-([a-z]+))?/.exec(n); const tag = { manual: '수동', premerge: '합치기 전', preimport: '엑셀 가져오기 전', prerestore: '복원 전' }; return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` + (m[7] ? ` (${tag[m[7]] || m[7]})` : ' (자동)') : n; };
  const drawBak = list => bakBox.replaceChildren(list.length ? h('div', { class: 'tablewrap', style: 'box-shadow:none;max-height:340px' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['백업 시점', '건수', ''].map(x => h('th', { style: 'cursor:default' }, x)))),
    h('tbody', {}, list.map(b => h('tr', { style: 'cursor:default' }, h('td', { class: 'num' }, bakName(b.name)), h('td', { class: 'num' }, b.cases < 0 ? '읽기 오류' : b.cases + '건'),
      h('td', { class: 'r' }, h('button', { class: 'btn sm', onclick: async () => { if (!(await confirmBox('이 시점으로 되돌릴까요?', `${bakName(b.name)} · ${b.cases}건\n\n현재 자료는 “복원 전” 백업으로 먼저 보관한 뒤 되돌립니다.`, '복원'))) return;
        try { await api('POST', '/api/backups/restore', { name: b.name }); await load(); toast('복원했습니다'); render(); } catch (e) { fail(e); } } }, '이 시점으로 복원'))))))) : h('div', { class: 'muted small' }, '아직 백업이 없습니다. 자료가 생기면 실행할 때마다 자동으로 쌓입니다.'));
  api('GET', '/api/backups').then(drawBak).catch(fail);
  const summary = (f, r) => `■ ${f.name}${r.from ? ` (${r.from})` : ''}\n   새로 추가 ${r.added}건 · 최신본으로 갱신 ${r.updated}건 · 삭제 반영 ${r.deleted}건 · 변동 없음 ${r.skipped}건` + (r.invalid ? ` · 형식 오류로 제외 ${r.invalid}건` : '')
    + (r.updatedList.length ? `\n   갱신: ${r.updatedList.slice(0, 5).join(', ')}${r.updatedList.length > 5 ? ' 외' : ''}` : '')
    + (r.lostList.length ? `\n   ⚠ 내 쪽에만 있던 처분 이력·부과 내역이 보낸 쪽 내용으로 바뀌는 건 ${r.lostList.length}건: ${r.lostList.slice(0, 5).join(', ')}${r.lostList.length > 5 ? ' 외' : ''}` : '')
    + (r.dupNoList.length ? `\n   ⚠ 관리번호가 내 대장의 다른 건과 겹치는 건 ${r.dupNoList.length}건(합친 뒤 번호를 정리해 주세요): ${r.dupNoList.slice(0, 5).join(', ')}${r.dupNoList.length > 5 ? ' 외' : ''}` : '')
    + (r.deletedList.length ? `\n   ⚠ 내 대장에서 삭제되는 건: ${r.deletedList.slice(0, 5).join(', ')}${r.deletedList.length > 5 ? ' 외' : ''}` : '')
    + (r.suspected.length ? `\n   ⚠ 같은 지번이 이미 있어 중복이 의심되는 건 ${r.suspected.length}건: ${r.suspected.slice(0, 5).join(', ')}${r.suspected.length > 5 ? ' 외' : ''}` : '');
  const send = (f, dry) => { const fd = new FormData(); fd.append('file', f); return api('POST', '/api/import/bundle' + (dry ? '?dry=1' : ''), fd); };
  const mergeFiles = async files => {
    if (!files.length) return;
    // 1) 미리보기: 무엇이 바뀌는지 먼저 보여 주고 확인받는다.
    const pre = [], good = [];
    for (const f of files) { try { pre.push(summary(f, await send(f, true))); good.push(f); } catch (err) { pre.push(`■ ${f.name}\n   가져올 수 없음: ${err.message}`); } }
    if (!good.length) return void modal({ title: '합칠 수 있는 파일이 없습니다', body: pre.join('\n\n'), buttons: [{ label: '확인', cls: 'pri', value: true }] });
    if (!(await confirmBox('이렇게 합칠까요?', pre.join('\n\n') + '\n\n합치기 직전 상태는 자동 백업되어 되돌릴 수 있습니다.', '합치기'))) return;
    // 2) 적용
    const lines = [];
    for (const f of good) { try { lines.push(summary(f, await send(f, false))); } catch (err) { lines.push(`■ ${f.name}\n   실패: ${err.message}`); } }
    try { await load(); } catch (err) { fail(err); }
    render();
    modal({ title: '합치기 결과', body: lines.join('\n\n'), buttons: [{ label: '확인', cls: 'pri', value: true }] });
  };
  const file = h('input', { type: 'file', accept: '.vbx', multiple: true, hidden: true, onchange: e => { const files = [...e.target.files]; e.target.value = ''; mergeFiles(files); } });
  if (S.dropBundles) { const fs = S.dropBundles; S.dropBundles = null; setTimeout(() => mergeFiles(fs)); } // 끌어다 놓은 합치기 파일
  return [header('자료 합치기 · 백업', '담당자별 자료를 파일로 주고받아 하나로 합치고, 실수에 대비해 되돌릴 수 있습니다.'),
    h('div', { class: 'grid g2', style: 'margin-bottom:16px' },
      h('div', { class: 'card' }, h('h3', {}, '① 내 자료 내보내기'), h('p', { class: 'small muted', style: 'margin-top:-4px' }, '대장 전체(이력·이행강제금·첨부파일 포함)를 파일 하나(.vbx)로 저장합니다. 이 파일을 취합 담당자에게 전달하세요.'),
        h('button', { class: 'btn pri', onclick: async () => { try { const n = await download('/api/export/bundle', { by: [S.set.dept, S.set.officer].filter(Boolean).join(' ') }, '위반건축물_내보내기.vbx'); toast('내보내기 파일 저장: ' + n); } catch (e) { fail(e); } } }, '내보내기 파일 만들기'),
        h('p', { class: 'note warn', style: 'margin:14px 0 0' }, '내보내기 파일에는 건축주 성명·주소·연락처 등 개인정보가 들어 있습니다. 업무망 안에서만 전달하고, 전달 후에는 받은 편지함·USB에 남기지 마세요.')),
      h('div', { class: 'card' }, h('h3', {}, '② 받은 자료 합치기'), h('p', { class: 'small muted', style: 'margin-top:-4px' }, '여러 담당자의 .vbx 파일을 한꺼번에 선택하면 하나의 대장으로 합칩니다. 같은 건은 더 최근에 수정한 쪽이 남고, 합치기 직전 상태는 자동 백업됩니다.'),
        file, h('button', { class: 'btn pri', onclick: () => file.click() }, '파일 선택해서 합치기'))),
    h('div', { class: 'card' }, h('div', { class: 'row', style: 'margin-bottom:10px' }, h('h3', { style: 'margin:0;flex:1' }, '백업 · 복원'), h('button', { class: 'btn sm', onclick: async () => { try { drawBak(await api('POST', '/api/backups')); toast('지금 상태를 백업했습니다'); } catch (e) { fail(e); } } }, '지금 백업')),
      h('p', { class: 'small muted', style: 'margin-top:-4px' }, '프로그램을 실행할 때마다 변경이 있으면 자동 백업합니다(최근 40개 보관). 자료 폴더: ', h('code', {}, S.dataDir)), bakBox)];
}

// ───────── 설정 ─────────
function viewSettings() {
  const d = structuredClone(S.set);
  let tk = 'order';
  const box = h('div', { oninput: () => { S.setDirty = true; } });
  const tin = (k, ph) => h('input', { type: 'text', value: d[k] ?? '', placeholder: ph || '', oninput: e => { d[k] = e.target.value; } });
  const sitesBox = h('div', {}), tplBox = h('div', {});
  const drawSites = () => sitesBox.replaceChildren(...d.sites.map((s, i) => h('div', { class: 'row', style: 'margin-bottom:8px;flex-wrap:nowrap' },
    h('input', { type: 'text', value: s.name, style: 'width:170px;flex:none', 'aria-label': '사이트 이름', oninput: e => { s.name = e.target.value; } }),
    h('input', { type: 'text', value: s.url, 'aria-label': '주소(URL)', oninput: e => { s.url = e.target.value; } }),
    h('input', { type: 'text', value: s.selector || '', style: 'width:190px;flex:none', placeholder: '입력칸 지정(선택)', 'aria-label': '입력칸 CSS 선택자', oninput: e => { s.selector = e.target.value; } }),
    h('button', { class: 'btn sm danger', onclick: () => { d.sites.splice(i, 1); S.setDirty = true; drawSites(); } }, '삭제'))),
    h('button', { class: 'btn sm', onclick: () => { d.sites.push({ key: 's' + uid().slice(0, 8), name: '', url: 'https://', selector: '' }); drawSites(); } }, '+ 사이트 추가'));
  const drawTpl = () => { const t = { title: DOCS[tk].title, body: DOCS[tk].body, ...(d.templates[tk] || {}) };
    const upd = (k, v) => { d.templates[tk] = { ...t, ...(d.templates[tk] || {}), [k]: v }; };
    tplBox.replaceChildren(h('div', { class: 'form' },
      field('공문 종류', sel(Object.entries(DOCS).map(([k, x]) => [k, x.name]), tk, { oninput: e => { tk = e.target.value; drawTpl(); } })), h('div', { class: 'f', style: 'justify-content:flex-end' }, h('button', { class: 'btn sm', style: 'align-self:flex-start', onclick: () => { delete d.templates[tk]; S.setDirty = true; drawTpl(); } }, '이 문안을 기본 샘플로 되돌리기')),
      field('제목', h('input', { type: 'text', value: t.title, oninput: e => upd('title', e.target.value) }), 'full'),
      field('본문', h('textarea', { style: 'min-height:300px;font-family:inherit', oninput: e => upd('body', e.target.value) }, t.body), 'full')),
      h('p', { class: 'small muted' }, '자동으로 채워지는 칸: {{건축주}} {{건축주주소}} {{대지위치}} {{위반내용}} {{위반면적}} {{구조}} {{용도}} {{위반조항}} {{시행일자}} {{시정기간}} {{시정기한}} {{이행강제금액}} {{기관명}} {{기관장}} {{담당부서}} {{담당자}} {{연락처}} {{문서번호}}')); };
  drawSites(); drawTpl();
  const save = async () => {
    d.sites = d.sites.filter(s => s.name.trim() && s.url.trim());
    const bad = d.sites.find(s => !/^https?:\/\/[^\s]+$/i.test(s.url.trim()));
    if (bad) return toast(`“${bad.name}” 주소는 http:// 또는 https:// 로 시작해야 합니다`, true);
    if (!d.sites.length) d.sites = structuredClone(DEF.sites);
    d.sites.forEach(s => { s.url = s.url.trim(); s.name = s.name.trim(); });
    d.soonDays = Math.min(60, Math.max(1, Math.round(+d.soonDays) || 7));
    d.ai.url = (d.ai.url || '').trim() || DEF.ai.url; d.ai.model = (d.ai.model || '').trim();
    if (d.ai.enabled && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(d.ai.url)) return toast('로컬 AI 주소는 이 컴퓨터(http://127.0.0.1:포트)만 쓸 수 있습니다', true);
    try { await api('PUT', '/api/settings', d); S.set = d; S.setDirty = false; toast('설정을 저장했습니다'); render(); } catch (e) { fail(e); }
  };
  return [header('설정', '기관 정보와 조회 사이트, 공문 문안을 관리합니다.', h('button', { class: 'btn pri', onclick: save }, '설정 저장')),
    (box.append(
    h('div', { class: 'card', style: 'margin-bottom:16px' }, h('h3', {}, '기관 · 담당자'), h('div', { class: 'form' },
      field('기관명 (공문 머리)', tin('org', '○○시 ○○구')), field('발신명의', tin('head', '○○구청장')),
      field('부서', tin('dept', '건축과')), field('담당자', tin('officer')),
      field('전화', tin('tel', '02-000-0000')), field('기관 주소', tin('orgAddr')),
      field('팩스', tin('fax')), field('전자우편', tin('email')), field('공문 머리말(문서 맨 위 문구)', tin('slogan', '예) 모두가 누리는 미래행복도시 완주'), 'full'),
      field('시·군·구 (지번 앞에 자동으로 붙임)', tin('sigungu', '예) 서울특별시 ○○구')), field('기한 임박 기준(일)', h('input', { type: 'number', min: 1, max: 60, value: d.soonDays, oninput: e => { d.soonDays = e.target.value; } })))),
    h('div', { class: 'card', style: 'margin-bottom:16px' }, h('h3', {}, '민원 조회 사이트'), h('p', { class: 'small muted', style: 'margin-top:-4px' }, '주소에 {주소}를 넣으면 그 자리에 지번이 들어가 바로 검색됩니다. 업무망에서 접속 주소가 다르면 여기서 바꾸세요. “입력칸 지정”은 비워 두어도 됩니다(비우면 클릭해 둔 칸에 입력).'), sitesBox),
    h('div', { class: 'card', style: 'margin-bottom:16px' }, h('h3', {}, '로컬 AI (선택)'),
      h('p', { class: 'small muted', style: 'margin-top:-4px' }, '“폴더에서 가져오기”에서 문서를 한 번 더 읽어 빈칸을 채우는 데 씁니다. 이 PC에 설치된 Ollama에만 연결하며, 주소가 내 컴퓨터(127.0.0.1)가 아니면 프로그램이 연결을 거부합니다. 문서 내용은 외부로 나가지 않습니다. 켜지 않아도 규칙 기반 읽기는 그대로 동작합니다.'),
      h('div', { class: 'form' },
        h('label', { class: 'f full' }, h('span', { class: 'row', style: 'font-weight:600;color:var(--ink)' }, h('input', { type: 'checkbox', style: 'width:auto', checked: !!d.ai.enabled, onchange: e => { d.ai.enabled = e.target.checked; S.setDirty = true; } }), '로컬 AI 사용')),
        field('AI 주소 (이 컴퓨터만 가능)', h('input', { type: 'text', value: d.ai.url, oninput: e => { d.ai.url = e.target.value; } })),
        field('모델 이름', h('input', { type: 'text', value: d.ai.model, placeholder: '예) gemma3:4b', oninput: e => { d.ai.model = e.target.value; } }))),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn sm', onclick: async () => { try { const r = await api('POST', '/api/ai/status', { url: d.ai.url }); toast(r.ok ? (r.models.length ? '연결됨 · 설치된 모델: ' + r.models.slice(0, 6).join(', ') : '연결됨 · 설치된 모델이 없습니다') : '이 PC에서 Ollama를 찾지 못했습니다. 설치·실행 여부를 확인해 주세요.', !r.ok); } catch (e) { fail(e); } } }, '연결 확인')),
      h('p', { class: 'note warn', style: 'margin:12px 0 0' }, 'AI 프로그램(Ollama)과 모델 파일(수 GB)은 이 프로그램에 들어 있지 않습니다. 기관 전산 담당자의 승인을 받아 PC에 따로 설치해야 하며, 일반 사무용 PC에서는 건당 수십 초가 걸릴 수 있습니다.')),
    h('div', { class: 'card' }, h('h3', {}, '공문 문안', h('span', { class: 'sample-tag' }, '임시 샘플')), tplBox)), box)];
}

// ───────── 엑셀 대장 가져오기 ─────────
const IMPORT_FIELDS = [
  ['ownerAddr', '건축주 주소', ['건축주주소', '소유자주소', '위반자주소', '거주지']], ['mgmtNo', '관리번호', ['관리번호', '대장번호']], ['receivedDate', '접수(적발)일', ['접수일', '적발일', '발생일', '단속일', '일자']],
  ['dueDate', '시정기한', ['시정기한', '기한']], ['address', '대지위치(지번)', ['대지위치', '위치', '소재지', '지번', '주소']], ['dong', '행정동', ['행정동', '법정동', '동명', '=동', '=읍면동']],
  ['owner', '건축주', ['건축주', '소유자', '위반자', '성명']], ['phone', '연락처', ['연락처', '전화']], ['vtype', '위반유형', ['위반유형', '유형', '위반종류', '위반구분']], ['desc', '위반내용', ['위반내용', '위반사항', '내용']],
  ['structure', '구조', ['구조']], ['use', '용도', ['용도']], ['area', '위반면적(㎡)', ['면적']], ['stage', '처리단계', ['처리단계', '단계', '진행상태', '상태', '처리']], ['officer', '담당자', ['담당']], ['memo', '비고', ['비고', '메모']],
];
function toDate(v) {
  v = String(v ?? '').trim(); if (!v) return '';
  if (/^\d{5}(\.\d+)?$/.test(v) && +v > 20000 && +v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+v) * 864e5); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  let m = /^(\d{4})\D{0,2}(\d{1,2})\D{1,2}(\d{1,2})/.exec(v) || /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (!m) { const s = /^(\d{2})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})/.exec(v); if (s) m = [0, (+s[1] > 70 ? '19' : '20') + s[1], s[2], s[3]]; }
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return '';
  return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
}
async function importExcel(pre) {
  const file = h('input', { type: 'file', accept: '.xlsx,.xlsm' });
  const picked = pre || await modal({ title: '엑셀 대장 가져오기', body: h('div', {}, h('p', { style: 'margin-top:0' }, '쓰시던 위반건축물 대장 엑셀(.xlsx, .xlsm)을 선택하세요. 적발현황 양식은 자동으로 인식하고, 그 밖의 양식은 다음 화면에서 어느 열이 어떤 항목인지 확인한 뒤 가져옵니다.'), file),
    buttons: [{ label: '취소', value: null }, { label: '다음', cls: 'pri', onclick: () => file.files[0] || (toast('파일을 선택해 주세요', true), false) }] });
  if (!picked) return;
  let data;
  try { const fd = new FormData(); fd.append('file', picked); fd.append('all', '1'); data = await api('POST', '/api/import/xlsx', fd); } catch (e) { return fail(e); }
  if (await importJeokbal(picked.name, data.books || [])) return;
  { const b = (data.books || [])[0] || { name: '', rows: [] }; data = { sheet: b.name, rows: b.rows }; }
  const rows = (data.rows || []).map(r => r || []);
  let hi = 0, best = -1;
  rows.slice(0, 15).forEach((r, i) => { const sc = r.filter(c => IMPORT_FIELDS.some(f => f[2].some(k => k[0] === '=' ? norm(c) === k.slice(1) : norm(c).includes(k)))).length; if (sc > best) { best = sc; hi = i; } });
  if (!rows.length || best < 1) return toast('제목 줄(대지위치, 건축주 등)을 찾지 못했습니다. 첫 시트에 대장이 있는지 확인해 주세요.', true);
  const heads = rows[hi].map(x => String(x || '').trim()), map = {}, used = new Set();
  for (const [key, , kws] of IMPORT_FIELDS) { outer: for (const kw of kws) for (let i = 0; i < heads.length; i++) if (!used.has(i) && (kw[0] === '=' ? norm(heads[i]) === kw.slice(1) : norm(heads[i]).includes(kw))) { map[key] = i; used.add(i); break outer; } }
  const body = rows.slice(hi + 1).filter(r => r.some(c => String(c || '').trim()));
  const pv = h('div', { class: 'small muted', style: 'margin-top:10px' });
  const build = r => { const g = k => map[k] >= 0 && map[k] != null ? String(r[map[k]] ?? '').trim() : '';
    const stage = STAGES.find(s => norm(g('stage')).includes(norm(s))) || (/완료|철거|원상/.test(g('stage')) ? '시정완료' : /종결/.test(g('stage')) ? '종결' : '접수');
    return { ...blankCase(), mgmtNo: g('mgmtNo'), receivedDate: toDate(g('receivedDate')), dueDate: toDate(g('dueDate')), address: g('address'), dong: g('dong'), owner: g('owner'), ownerAddr: g('ownerAddr'), phone: g('phone'),
      vtype: g('vtype') || '기타', desc: g('desc'), structure: g('structure'), use: g('use'), area: parseFloat(g('area').replace(/[^\d.]/g, '')) || 0, stage, officer: g('officer'), memo: g('memo'), source: '기타' }; };
  // 이미 대장에 있는 건(지번과 접수일이 같음)은 기본으로 제외해, 같은 파일을 두 번 가져와도 중복되지 않게 한다.
  const have = new Set(S.cases.map(c => norm(c.address) + '|' + c.receivedDate));
  const isDup = c => have.has(norm(c.address) + '|' + c.receivedDate);
  const dupBox = h('input', { type: 'checkbox', style: 'width:auto', onchange: () => drawPv() });
  const picked2 = () => body.map(build).filter(c => c.address && (dupBox.checked || !isDup(c)));
  const drawPv = () => { const all = body.map(build), ok = all.filter(c => c.address), dup = ok.filter(isDup).length;
    pv.textContent = `가져올 건: ${picked2().length.toLocaleString()}건` + (all.length - ok.length ? ` · 대지위치가 비어 제외되는 줄: ${all.length - ok.length}건` : '') + (dup ? ` · 이미 대장에 있어 보이는 건: ${dup}건` : '') + (all[0] ? `  |  첫 건 예시: ${all[0].address || '(대지위치 없음)'} / ${all[0].owner || '-'} / ${all[0].receivedDate || '-'}` : ''); };
  drawPv();
  const ok = await modal({ title: `열 확인 — ${picked.name}`, wide: true, body: h('div', {}, h('p', { style: 'margin-top:0' }, `“${data.sheet}” 시트의 ${hi + 1}번째 줄을 제목 줄로 인식했습니다. 항목별로 맞는 열인지 확인하고, 틀리면 바꿔 주세요.`),
    h('div', { class: 'form', style: 'grid-template-columns:repeat(4,minmax(0,1fr))' }, IMPORT_FIELDS.map(([k, n]) => field(n, sel([['-1', '(가져오지 않음)'], ...heads.map((x, i) => [String(i), x || `(${i + 1}번째 열)`])], String(map[k] ?? -1), { oninput: e => { map[k] = +e.target.value; drawPv(); } }), '', k === 'address'))),
    h('label', { class: 'row small', style: 'margin-top:12px;font-weight:600' }, dupBox, '이미 대장에 있어 보이는 건(지번·접수일 동일)도 다시 가져오기'), pv),
    buttons: [{ label: '취소', value: false }, { label: '가져오기', cls: 'pri', value: true }] });
  if (!ok) return;
  const cases = picked2();
  if (!cases.length) return toast('새로 가져올 건이 없습니다(대지위치가 비었거나 이미 대장에 있습니다).', true);
  toast(`${cases.length.toLocaleString()}건을 가져오는 중입니다…`);
  try { const r = await api('POST', '/api/cases/bulk', { cases }); S.cases = r.cases; toast(`${r.added.toLocaleString()}건을 가져왔습니다`); go('ledger'); } catch (e) { fail(e); }
}

// ───────── 시작 ─────────
(async () => {
  try { await load(); render(); }
  catch (e) { $('#main').replaceChildren(h('div', { class: 'card empty' }, h('b', {}, '자료를 불러오지 못했습니다'), e.message)); return; }
  mergeDuplicates(true).catch(() => {}); // 폴더 가져오기로 생긴 중복 건이 있으면 시작할 때 정리
  const wid = uid(); // 창마다 고유 번호: 창이 여러 개여도 마지막 창이 닫힐 때만 프로그램이 끝난다
  const ping = () => fetch('/api/ping?w=' + wid, { method: 'POST', headers: { 'X-VBX': '1' } }).catch(() => {});
  ping(); setInterval(ping, 5000);
  addEventListener('pagehide', () => { fetch('/api/bye?w=' + wid, { method: 'POST', headers: { 'X-VBX': '1' }, keepalive: true }).catch(() => {}); });
  addEventListener('pageshow', e => { if (e.persisted) ping(); });
  addEventListener('beforeunload', e => { if ((D && D.dirty) || S.setDirty) { e.preventDefault(); e.returnValue = ''; } });
})();

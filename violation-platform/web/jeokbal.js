// ───────── "적발현황" 양식 엑셀 가져오기 ─────────
// 머리글이 2줄(윗줄: 사전통지·시정명령(1차)·이행강제금 … / 아랫줄: 통지일·기간·부과일 …)인 대장을
// 열 이름으로 찾아 읽는다. 읍면별 시트처럼 열 위치가 한 칸씩 달라도 그대로 읽힌다.
// 내보내기(excel_jb.go)와 짝을 이루므로 이력 문구('공시송달(…)', '부과 후 …' 등)를 바꾸면 양쪽을 함께 고친다.
const JB_SIMPLE = [['적발년도', 'year'], ['세움터입력', '세움터입력'], ['건축물대장표시', '건축물대장표시'], ['건축주', 'owner'], ['비가림시설', '비가림시설'], ['읍면', 'dong'], ['대지위치', 'address'], ['용도', 'use'], ['위반내용', 'desc'],
  ['감경적용', '감경적용'], ['2023시정명령', '2023시정명령'], ['2023.12.31', '2023기준'], ['비고', 'memo'], ['인수인계', '인수인계'], ['시정완료', 'doneDate'], ['시정종류', '시정종류']];
const JB_EXT = ['세움터입력', '건축물대장표시', '비가림시설', '감경적용', '2023시정명령', '2023기준', '인수인계', '시정종류', '구분'];
const JB_EDIT = [['세움터입력', '세움터입력'], ['비가림시설', '비가림시설 해당'], ['감경적용', '이행강제금 감경적용'], ['시정종류', '시정종류(철거·추인)'], ['구분', '구분(하천계곡 등)'], ['인수인계', '인수인계']];
const JB_VTYPE = [[/용도변경/, '무단용도변경'], [/대수선/, '무단대수선'], [/가설/, '가설건축물'], [/조경|공지/, '조경·공지 훼손'], [/증축/, '무단증축'], [/신축/, '무단신축']];

function jbLayout(rows) {
  const hi = rows.slice(0, 8).findIndex(r => { const c = (r || []).map(norm); return c.includes('적발년도') && c.includes('대지위치'); });
  if (hi < 0) return null;
  const hd = rows[hi].map(norm), gr = (rows[hi - 1] || []).map(norm), L = { hi, col: {}, ev: [] };
  let g = '';
  hd.forEach((name, j) => {
    if (gr[j]) g = gr[j];
    if (g) return L.ev.push({ j, g, sub: name });
    const hit = name && JB_SIMPLE.find(([k]) => name.startsWith(k));
    if (hit && L.col[hit[1]] == null) L.col[hit[1]] = j;
    else if (name === '관리번호') L.col.no = j;
    else if (!name && L.col['시정종류'] === j - 1) L.col.status = j;
  });
  if (L.col.no != null) { // 관리번호는 머리글 없는 칸 2개가 뒤따른다: 연도 | 번호 | 구분
    if (!hd[L.col.no + 1]) L.col.no2 = L.col.no + 1;
    if (L.col.no2 && !hd[L.col.no + 2]) L.col.tag = L.col.no + 2;
  }
  return L.col.address != null && L.col.owner != null ? L : null;
}

function jbCase(r, L, blankPaid) {
  const g = k => L.col[k] == null ? '' : String(r[L.col[k]] ?? '').trim();
  const address = g('address'); if (!address) return null;
  const bad = [], ext = {}, hist = [], slots = [];
  const date = (v, label) => { v = String(v ?? '').trim(); if (!v) return ''; const d = toDate(v); if (!d || d < '1980' || d > '2100') { bad.push(`${label}=${v}`); return ''; } return d; };
  const ev = (d, kind, note, due) => { const it = { id: uid(), date: d, kind, note: note || '' }; if (due) it.due = due; hist.push(it); return it; };
  let cur = null, afterFine = false, lastLabel = '', ext2 = '';
  for (const { j, g: grp, sub } of L.ev) {
    const raw = String(r[j] ?? '').trim();
    const m = /^시정명령\((\d+)차\)/.exec(grp);
    if (grp === '공시송달' || sub === '공시송달') { const d = date(raw, '공시송달'); if (d) ev(d, '기타', `공시송달(${lastLabel || '통지'})`); continue; }
    if (grp === '사전통지' || m) {
      const label = m ? `시정명령(${m[1]}차)` : '사전통지';
      if (sub === '통지일') { lastLabel = label; const d = date(raw, label + ' 통지일'); cur = d ? ev(d, m ? (+m[1] >= 2 ? '시정촉구' : '시정명령') : '사전통지', m ? (afterFine ? '부과 후 ' : '') + label : '') : null; }
      else if (sub === '기간' && raw) { const d = date(raw, label + ' 기간'); if (d && cur) cur.due = d; else if (d) bad.push(`${label} 기간=${raw}(통지일 없음)`); }
    } else if (grp.startsWith('연장')) { const d = date(raw, '연장'); if (d) { ev(hist.length ? hist[hist.length - 1].date : d, '기타', '시정기한 연장', d); ext2 = d; } }
    else if (grp === '고발') { const d = date(raw, '고발일'); if (d) ev(d, '기타', '고발'); }
    else if (grp === '이행강제금' || grp === '재부과') {
      const re = grp === '재부과';
      if (sub === '계고일') { lastLabel = '이행강제금 계고'; const d = date(raw, (re ? '재부과 ' : '') + '계고일'); cur = d ? ev(d, '부과예고', re ? '재부과 계고' : '이행강제금 계고') : null; }
      else if (sub === '부과일') { lastLabel = '이행강제금 부과'; afterFine = true; slots.push({ date: date(raw, (re ? '재부과 ' : '') + '부과일'), re, notice: cur }); }
      else if (sub === '부과금액' && slots.length) { const s = slots[slots.length - 1]; s.raw = raw; s.amount = Math.floor(+((/[\d,]+/.exec(raw) || [''])[0].replace(/,/g, '')) || 0); }
      else if (sub === '수납' && slots.length) slots[slots.length - 1].paid = raw;
    }
  }
  const fines = [];
  for (const s of slots) {
    const odd = s.raw && !/^[\d,]+$/.test(s.raw) ? `원본 표기: ${s.raw}` : '';
    if (s.date) {
      const paid = s.paid === '수납' ? true : s.paid ? false : blankPaid;
      fines.push({ id: uid(), round: fines.length + 1, date: s.date, amount: s.amount || 0, paid, paidDate: '', note: [s.re ? '재부과' : '', s.paid || s.re ? '' : '수납 여부 미기재', odd].filter(Boolean).join(' · ') });
      ev(s.date, '이행강제금 부과', `${s.re ? '재부과 ' : ''}${fines.length}차 ${(s.amount || 0).toLocaleString()}원`);
    } else if (s.amount) { if (s.notice) s.notice.note += ` · 부과예정 ${s.amount.toLocaleString()}원` + (odd ? ` (${odd})` : ''); else bad.push(`부과금액=${s.raw}(부과일·계고일 없음)`); }
  }
  const done = date(g('doneDate'), '시정완료'); if (done) ev(done, '시정완료 확인', g('시정종류'));
  for (const k of JB_EXT) if (g(k)) ext[k] = g(k);
  const year = g('year'), y1 = L.col.no == null ? '' : String(r[L.col.no] ?? '').trim(), n1 = L.col.no2 == null ? '' : String(r[L.col.no2] ?? '').trim(), tag = L.col.tag == null ? '' : String(r[L.col.tag] ?? '').trim();
  ext['적발년도'] = year; ext['관리연도'] = y1; ext['관리번호'] = n1; if (tag) ext['구분'] = tag;
  const st = g('status'); if (st) ext['현재단계'] = st;
  const sorted = [...hist].sort((a, b) => a.date.localeCompare(b.date)), lastKind = sorted.length ? sorted[sorted.length - 1].kind : '';
  const stage = /완료/.test(st) || (!st && done) ? '시정완료' : /계고/.test(st) ? '부과예고' : /부과/.test(st) ? '이행강제금 부과' : /시정[2-9]차/.test(st) ? '시정촉구' : /시정/.test(st) ? '시정명령' : /사전/.test(st) ? '사전통지'
    : STAGES.includes(lastKind) ? lastKind : '접수';
  let dueDate = '';
  if (['사전통지', '시정명령', '시정촉구'].includes(stage)) { const o = sorted.filter(x => ['사전통지', '시정명령', '시정촉구'].includes(x.kind) && x.due).pop(); dueDate = o ? o.due : ''; if (ext2 > dueDate) dueDate = ext2; }
  const desc = g('desc'), vt = JB_VTYPE.find(([re]) => re.test(desc));
  let receivedDate = sorted.length ? sorted[0].date : '';
  const notes = [g('memo')];
  if (!receivedDate && /^(19|20)\d\d$/.test(year)) { receivedDate = `${year}-01-01`; notes.push('※ 원본에 날짜가 없어 접수일을 적발년도 1월 1일로 넣었습니다.'); }
  if (bad.length) notes.push('※ 읽지 못한 원본 값: ' + bad.join(', '));
  const mark = g('건축물대장표시');
  return { ...blankCase(), mgmtNo: /^\d{4}$/.test(y1) && /^\d+$/.test(n1) ? `${y1}-${n1.padStart(4, '0')}` : '', receivedDate, source: '기타', address, dong: g('dong'), owner: g('owner'), vtype: vt ? vt[1] : (desc || '기타'), desc, use: g('use'),
    stage, dueDate, registerMarked: /^(표시|있음|았음)$/.test(mark), officer: '', memo: notes.filter(Boolean).join('\n'), history: hist, fines, ext, _bad: bad.length };
}

const jbKey = c => norm(c.address) + '|' + norm(c.owner);

// data.books 에 이 양식 시트가 있으면 전용 화면으로 가져오고 true 를 돌려준다.
async function importJeokbal(fileName, books) {
  const found = books.map(b => ({ name: b.name, rows: (b.rows || []).map(r => r || []), L: jbLayout((b.rows || []).map(r => r || [])) })).filter(b => b.L);
  if (!found.length) return false;
  for (const b of found) b.n = b.rows.slice(b.L.hi + 1).filter(r => String(r[b.L.col.address] ?? '').trim()).length;
  found.sort((a, b) => b.n - a.n);
  const main = found[0], mainKeys = new Set(main.rows.slice(main.L.hi + 1).map(r => jbKey({ address: r[main.L.col.address], owner: r[main.L.col.owner] })));
  for (const b of found.slice(1)) b.extra = b.rows.slice(b.L.hi + 1).filter(r => String(r[b.L.col.address] ?? '').trim() && !mainKeys.has(jbKey({ address: r[b.L.col.address], owner: r[b.L.col.owner] }))).length;
  const picks = new Map(found.map((b, i) => [b.name, i === 0]));
  const paidSel = sel([['n', '미납으로 (확인 후 납부 처리)'], ['y', '납부한 것으로']], 'n', { oninput: () => draw() });
  const dupBox = h('input', { type: 'checkbox', style: 'width:auto', onchange: () => draw() });
  const pv = h('div', { class: 'small', style: 'margin-top:14px;line-height:1.7' });
  const have = new Set(S.cases.map(jbKey));
  const build = () => { const seen = new Set(), out = []; let dup = 0, same = 0;
    for (const b of found) if (picks.get(b.name)) for (const r of b.rows.slice(b.L.hi + 1)) { const c = jbCase(r, b.L, paidSel.value === 'y'); if (!c) continue;
      const k = jbKey(c) + '|' + c.receivedDate; if (seen.has(k)) { same++; continue; } seen.add(k);
      if (have.has(jbKey(c)) && !dupBox.checked) { dup++; continue; } out.push(c); }
    return { out, dup, same }; };
  const draw = () => { const { out, dup, same } = build(), by = s => out.filter(c => c.stage === s).length, fines = out.reduce((n, c) => n + c.fines.length, 0), bad = out.filter(c => c._bad).length;
    pv.replaceChildren(...[h('b', {}, `가져올 건: ${out.length.toLocaleString()}건`), ` (진행 중 ${out.filter(c => !CLOSED.includes(c.stage)).length} · 시정완료 ${by('시정완료')})`, h('br'),
      `처분 이력 ${out.reduce((n, c) => n + c.history.length, 0).toLocaleString()}건, 이행강제금 부과 ${fines.toLocaleString()}건이 함께 등록됩니다.`,
      same ? h('div', {}, `시트끼리 겹쳐 한 번만 가져오는 줄: ${same}건`) : null, dup ? h('div', {}, `이미 대장에 있어(지번·건축주 동일) 건너뛰는 건: ${dup}건`) : null,
      bad ? h('div', { style: 'color:var(--warn,#b45309)' }, `날짜·금액을 읽지 못한 칸이 있는 건: ${bad}건 — 원본 값은 각 건의 비고에 적어 둡니다.`) : null].filter(Boolean)); };
  draw();
  const ok = await modal({ title: `적발현황 양식 가져오기 — ${fileName}`, body: h('div', {},
    h('p', { style: 'margin-top:0' }, '위반건축물 적발현황 양식(머리글 2줄)을 인식했습니다. 사전통지·시정명령·계고·부과 날짜는 처분 이력과 이행강제금 내역으로, 세움터입력·감경적용 같은 칸은 추가 항목으로 옮깁니다.'),
    h('div', { class: 'small', style: 'font-weight:600;margin-bottom:6px' }, '가져올 시트'),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:4px 14px;max-height:180px;overflow:auto' }, found.map((b, i) => h('label', { class: 'row small', style: 'gap:6px' },
      h('input', { type: 'checkbox', style: 'width:auto', checked: i === 0, onchange: e => { picks.set(b.name, e.target.checked); draw(); } }), `${b.name} (${b.n}건${i ? `, 새로운 건 ${b.extra}` : ''})`))),
    found.length > 1 ? h('p', { class: 'small muted', style: 'margin:8px 0 0' }, '나머지 시트는 대부분 첫 시트와 같은 건입니다. 함께 선택해도 지번·건축주·접수일이 같은 줄은 한 번만 가져옵니다.') : null,
    h('div', { class: 'form', style: 'margin-top:14px' }, field('수납 칸이 비어 있는 부과 건', paidSel)),
    h('label', { class: 'row small', style: 'margin-top:10px;font-weight:600' }, dupBox, '이미 대장에 있는 건(지번·건축주 동일)도 다시 가져오기'), pv),
    buttons: [{ label: '취소', value: false }, { label: '가져오기', cls: 'pri', value: true }] });
  if (!ok) return true;
  const cases = build().out.map(({ _bad, ...c }) => c);
  if (!cases.length) { toast('새로 가져올 건이 없습니다.', true); return true; }
  cases.sort((a, b) => (b.mgmtNo ? 1 : 0) - (a.mgmtNo ? 1 : 0)); // 번호가 있는 건을 먼저 넣어 자동 부여 번호와 겹치지 않게 한다
  toast(`${cases.length.toLocaleString()}건을 가져오는 중입니다…`);
  try { const r = await api('POST', '/api/cases/bulk', { cases }); S.cases = r.cases; toast(`${r.added.toLocaleString()}건을 가져왔습니다`); go('ledger'); } catch (e) { fail(e); }
  return true;
}

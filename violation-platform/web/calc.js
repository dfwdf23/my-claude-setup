// ───────── 이행강제금 계산 ─────────
// 계산 방식은 "이행강제금_계산_v5.xlsm"의 수식을 그대로 옮긴 것이다(기준표: finedata.js).
//   ㎡당 시가표준액 = MAX(1,000, 절사(⑤기준액 × ①구조지수 × ②용도지수 × 위치지수 × 잔가율, 천원 미만))
//   시가표준액     = ㎡당 시가표준액 × 면적 × (1 + 가산율 − 감산율) × 증축 산정비율 × 대수선 산정비율
//   이행강제금     = 절사(시가표준액 × ⓑ위반계수 × ⓒ요율 × ⓓ가중 × ⓔ감경 × ⓕ특례, 10원 미만)
// 시가표준액을 직접 입력하면 ⓒ~ⓕ 없이 별표 15 비율(ⓑ)만 곱한다.
const CALC = { caseId: '', owner: '', addr: '', direct: '', struct: '', use: '', land: '', built: '', ext: '', add: [], sub: [], area: '', repair: '', repairKind: '대수선허가', viol: 0, rate: 0, heavy: 0, cut: 0, spec: 0 };
const xfix = x => +(+x).toPrecision(15);                       // 엑셀처럼 15자리에서 정리한 뒤 절사
const xdown = (x, unit) => Math.trunc(xfix(x) / unit) * unit;
const f2 = x => String(+(+x).toFixed(2));
const DEP = { 50: 0.018, 40: 0.0225, 30: 0.03, 20: 0.045, 10: 0.09 };
const NO_BASE = ['주거용7', '상업용21']; // 오피스텔은 별도 고시가격

function fineCalc(c) {
  const Y = FD.year, num = v => (String(v ?? '').trim() !== '' && isFinite(+v)) ? +v : null;
  const direct = num(c.direct) > 0, vi = +c.viol || 0, R = { Y, direct, vi, need: [] };
  R.AG = (vi === 0 || (direct && vi < 2)) ? null : FD.viol[vi - 1].k;
  R.areaLabel = direct ? '면적' : vi <= 1 ? '위반면적' : vi === 3 ? '용도변경한 부분의 면적' : vi === 5 ? '조경 위반면적 해당 바닥면적' : '건축물 연면적';
  const pickK = (list, i) => i > 0 && list[i - 1] ? list[i - 1].k : 1;
  if (direct) { R.C14 = num(c.direct); R.AH = R.AI = R.AJ = R.AK = 1; }
  else {
    const st = FD.struct.find(s => s.name === c.struct), u = FD.uses.find(x => x.code === c.use);
    R.C4 = st ? st.idx : null; R.C5 = u ? u.idx : null; R.C11 = u && !NO_BASE.includes(u.code) ? u.base : null; R.officetel = !!u && NO_BASE.includes(u.code);
    const land = num(c.land);
    if (land != null && land >= 0) { const m = FD.loc.filter(l => l[0] <= land).length; R.C6 = FD.loc[Math.min(FD.loc.length, m + 1) - 1][1]; } else R.C6 = null;
    const B7 = num(c.built), repOn = c.repair !== '' && c.repair !== '해당없음', B13 = num(c.repair);
    R.repOn = repOn; R.D13 = null;
    if (!repOn) { R.age = B7 > 0 && B7 <= Y ? Math.max(0, Y - B7) : null; R.AC13 = R.age != null && st ? (R.age >= st.life ? 0.1 : 1 - DEP[st.life] * R.age) : null; }
    else {
      if (B13 != null && B7 != null && B13 <= B7) R.D13 = Math.trunc(xfix(c.repairKind === '대수선허가' ? B13 + (B7 - B13) * 0.4 : B13 + (B7 - B13) * 0.4 * 0.7));
      R.age = R.D13 > 0 ? Math.max(0, Y - R.D13) : null; R.AC13 = R.age != null && st ? Math.max(0.1, 1 - DEP[st.life] * R.age) : null;
    }
    if (!c.ext || c.ext === '해당없음') R.C8 = 1;
    else { const row = FD.ext.find(x => x.name === c.struct), k = FD.extKinds.indexOf(c.ext); R.C8 = row && k >= 0 ? row.r[k] : null; }
    R.addSum = c.add.reduce((s, i) => s + FD.add[i].rate, 0); R.subSum = c.sub.reduce((s, i) => s + FD.sub[i].rate, 0);
    R.D9 = xfix(1 + R.addSum - R.subSum);
    R.C12 = num(c.area) ?? 0;
    R.rep = 1; R.repErr = false;
    if (repOn) { const row = FD.repair.find(x => x.name === c.struct); if (row) R.rep = row.r[c.repairKind === '대수선허가' ? 0 : 1]; else R.repErr = true; }
    if (R.C4 == null) R.need.push('구조'); if (R.C5 == null) R.need.push('용도'); else if (R.C11 == null) R.need.push('건물신축가격기준액(오피스텔은 별도 고시가격 → 직접입력 사용)');
    if (R.C6 == null) R.need.push('㎡당 토지공시가격'); if (R.AC13 == null) R.need.push(repOn ? '공사완료연도·기존 건축물 건축연도' : '공사완료연도'); if (R.C8 == null) R.need.push('증축 기초 구조시공여부');
    if (!(R.C12 > 0)) R.need.push(R.areaLabel);
    if (R.need.length) R.C14 = null;
    else if (R.repErr) { R.C14 = null; R.c14msg = '입력값 확인'; R.need.push('대수선 산정비율(이 구조는 기준표에 없음)'); }
    else { R.per = Math.max(1000, xdown(R.C11 * R.C4 * R.C5 * R.C6 * R.AC13, 1000)); R.C14 = R.per * R.C12 * R.D9 * R.C8 * R.rep; }
    R.AH = pickK(FD.rate, c.rate); R.AI = pickK(FD.heavy, c.heavy); R.AJ = pickK(FD.cut, c.cut); R.AK = pickK(FD.spec, c.spec);
  }
  R.AJ6 = R.AK < 1 && R.AJ === 0.25 ? 0.5 : R.AJ;
  if (R.C14 == null) R.msg = R.c14msg || '시가표준액 확인';
  else if (direct && vi < 2) R.msg = '별표 15 위반유형 선택';
  else if (R.AG == null) R.msg = '위반사유 선택';
  else R.total = xdown(R.C14 * R.AG * R.AH * R.AI * R.AJ6 * R.AK, 10);
  return R;
}

const calcName = (list, i) => i > 0 && list[i - 1] ? list[i - 1].name.replace(/\s*\n\s*/g, ' ') : '해당없음';
// 엑셀 Sheet1 의 "이행강제금 산정근거 및 계산내역"(A34~A40)과 같은 문장
function calcLines(c, R) {
  if (R.total == null || R.C14 === 0) return [];
  const v = FD.viol[R.vi - 1], L = [];
  L.push(`① 위반 법령: ${v.law.replace(/\s*\n\s*/g, ' ')}  /  위반계수 ${f2(R.AG)}` + (R.vi >= 2 ? '  /  법 제80조제1항제2호(시행령 별표 15) 적용' : '  /  법 제80조제1항제1호 적용'));
  if (R.direct) { L.push('②~⑤ 요율·가중·감경·주거용 특례: 미적용 (건축물 시가표준액 직접입력 → 시행령 별표 15 비율만 적용)'); L.push(`⑥ 산식: 건축물 시가표준액(직접입력) ${won(R.C14)}원 × 별표 15 비율 ${f2(R.AG)}`); }
  else {
    L.push(`② 건축법 제80조제1항 및 완주군 건축 조례 제34조(요율): ${calcName(FD.rate, c.rate)} → ${f2(R.AH)}`);
    L.push(`③ 건축법 제80조제2항(가중): ${calcName(FD.heavy, c.heavy)} → ${f2(R.AI)}`);
    L.push(`④ 건축법 제80조의2 및 건축법 시행령 제115조의4(감경): ${calcName(FD.cut, c.cut)} → ${f2(R.AJ6)}` + (R.AJ6 !== R.AJ ? ' (주거용 특례 대상: 시행령 제115조의4제2항 단서에 따라 50% 감경)' : ''));
    L.push(`⑤ 건축법 제80조제1항 단서 및 완주군 건축 조례 제34조(주거용 특례): ${calcName(FD.spec, c.spec)} → ${f2(R.AK)}`);
    L.push(`⑥ 산식: 시가표준액 ${won(R.C14)}원 × 위반 ${f2(R.AG)} × 요율 ${f2(R.AH)} × 가중 ${f2(R.AI)} × 감경 ${f2(R.AJ6)} × 특례 ${f2(R.AK)}`);
  }
  L.push(`최종 이행강제금 = ${won(R.total)}원`);
  return L;
}

// 엑셀 [산정근거] 시트와 같은 구성의 인쇄용 근거자료
function calcReport(c, R) {
  const tr = (...cells) => h('tr', {}, cells.map((x, i) => h(i === 0 ? 'th' : 'td', Array.isArray(x) ? { colspan: x[1] } : {}, Array.isArray(x) ? x[0] : x)));
  const sec = t => h('tr', {}, h('th', { colspan: 3, class: 'sec' }, t)), n = x => x == null ? '' : String(xfix(x));
  const u = FD.uses.find(x => x.code === c.use), D = R.direct, na = '미적용 (건축물 시가표준액 직접입력 산정: 시행령 별표 15 비율만 적용)';
  const v = R.vi ? FD.viol[R.vi - 1] : null, law = v && v.law !== '-' ? v.law.replace(/\s*\n\s*/g, ' ').replace(/법 제/g, '「건축법」 제').replace(/, 「건축법」 제/g, ', 제') : '';
  const names = (list, picked) => picked.length ? picked.map(i => list[i].name).join(', ') : '해당없음';
  return h('div', { class: 'paper calcdoc' }, h('h1', {}, '이행강제금 산정 근거자료'), h('p', { class: 'sub' }, `산정기준연도 ${R.Y}년  ·  작성일 ${korDate(today())}`),
    h('table', {}, h('tbody', {},
      sec('1. 대상 건축물'), tr('건축주', [c.owner, 2]), tr('물건지 주소', [c.addr, 2]), tr('위반내용', [v ? v.name : '', 2]),
      tr(D ? '시가표준액 산정방식' : R.areaLabel, [D ? '건축물에 적용되는 시가표준액 직접입력' : `${(+R.C12).toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}㎡`, 2]),
      sec('2. 시가표준액 산정내역'), tr('항목', '적용 내용', '적용값'),
      tr('⑤ 건물신축가격기준액', D ? '직접입력 금액 적용 (㎡당 산정항목 미적용)' : `산정기준연도 ${R.Y}년 용도별 ㎡당 기준액`, D ? '' : won(R.C11)),
      tr('① 구조지수', D ? '-' : c.struct, D ? '' : n(R.C4)), tr('② 용도지수', D ? '-' : (u ? u.name.replace(/∘/g, ' ').trim() : ''), D ? '' : n(R.C5)),
      tr('위치지수', D ? '-' : `㎡당 개별공시지가 ${won(c.land)}원`, D ? '' : n(R.C6)),
      tr('경과연수별 잔가율', D ? '-' : R.D13 ? `기존 건축물 ${c.repair}년 · 대수선 ${c.built}년 → 환산 신축연도 ${R.D13}년 (경과연수 ${R.age}년)` : `공사완료연도 ${c.built}년 (경과연수 ${R.age}년)`, D ? '' : n(R.AC13)),
      tr('㎡당 시가표준액', '⑤ × ① × ② × 위치지수 × 잔가율 (1,000원 미만 절사)', D ? '' : won(R.per)),
      tr('③④ 가감산율', D ? '-' : `가산: ${names(FD.add, c.add)}${R.addSum ? ` (+${Math.round(R.addSum * 100)}%)` : ''}\n감산: ${names(FD.sub, c.sub)}${R.subSum ? ` (-${Math.round(R.subSum * 100)}%)` : ''}`, D ? '' : n(R.D9)),
      tr('증축 산정비율', D ? '-' : (!c.ext || c.ext === '해당없음' ? '해당없음' : c.ext), D ? '' : n(R.C8)),
      tr('대수선 산정비율', D ? '-' : R.repOn ? `${c.repairKind} (기존 건축물 건축연도 ${c.repair}년)` : '해당없음', D ? '' : n(R.rep)),
      tr('시가표준액', D ? '건축물에 적용되는 시가표준액 (직접입력 금액)' : `㎡당 시가표준액 × ${R.areaLabel} × 가감산율 × 증축 산정비율 × 대수선 산정비율`, won(R.C14)),
      sec('3. 이행강제금 산정내역'), tr('구분', '적용 근거 및 내용', '적용률'),
      tr('ⓑ 위반사유\n건축법 제80조제1항, 시행령 별표 15', (law ? law + ' 위반 — ' : '') + (v ? v.name : ''), n(R.AG)),
      tr('ⓒ 위반에 따른 요율\n건축법 제80조제1항, 완주군 건축 조례 제34조', D ? na : calcName(FD.rate, c.rate), D ? '-' : n(R.AH)),
      tr('ⓓ 가중부과\n건축법 제80조제2항', D ? na : calcName(FD.heavy, c.heavy), D ? '-' : n(R.AI)),
      tr('ⓔ 감경부과\n건축법 제80조의2, 시행령 제115조의4', D ? na : calcName(FD.cut, c.cut) + (R.AJ6 !== R.AJ ? '\n※ 주거용 건축물 특례(ⓕ) 대상이므로 시행령 제115조의4제2항 단서에 따라 감경률 50% 적용' : ''), D ? '-' : n(R.AJ6)),
      tr('ⓕ 주거용 건축물 특례\n건축법 제80조제1항 단서, 완주군 건축 조례 제34조', D ? na : calcName(FD.spec, c.spec), D ? '-' : n(R.AK)),
      tr('산식', [D ? `건축물 시가표준액(직접입력) ${won(R.C14)}원 × ⓑ 별표 15 비율 ${n(R.AG)} = ${won(R.total)}원 (10원 미만 절사)` : `시가표준액 ${won(R.C14)}원 × ⓑ ${n(R.AG)} × ⓒ ${n(R.AH)} × ⓓ ${n(R.AI)} × ⓔ ${n(R.AJ6)} × ⓕ ${n(R.AK)} = ${won(R.total)}원 (10원 미만 절사)`, 2]),
      sec('4. 이행강제금 부과금액'), tr('이행강제금', [h('b', { class: 'total' }, `금 ${won(R.total)}원`), 2]))),
    h('p', { class: 'small' }, '※ 산정 근거: 「건축법」 제80조 및 제80조의2, 같은 법 시행령 제115조의2부터 제115조의4까지 및 별표 15, 「완주군 건축 조례」 제34조. 시가표준액은 「지방세법」 제4조제2항 및 지방세 시가표준액 조사·산정 기준(행정안전부)에 따라 산정함.'));
}

function viewCalc() {
  const c = CALC;
  const fromCase = k => { c.caseId = k.id; c.owner = k.owner || ''; c.addr = fullAddr(k.address); const a = (k.units || []).filter(u => !u.fixed && isViol(u)).reduce((s, u) => s + (parseFloat(String(u.area).replace(/,/g, '')) || 0), 0) || ((k.units || []).length ? 0 : +k.area); if (a) c.area = String(xfix(a)); };
  if (S.calcCase) { const k = S.cases.find(x => x.id === S.calcCase); if (k) fromCase(k); S.calcCase = null; }
  const res = h('div', { class: 'result num' }), sub = h('div', { class: 'small muted', style: 'margin-top:6px' }), lines = h('ol', { class: 'calclines' }), mid = h('dl', { class: 'kv', style: 'margin-top:18px' });
  const areaLab = h('span', {}), dirNote = h('p', { class: 'note', style: 'margin:0 0 14px' }, '시가표준액을 직접 입력했으므로 아래 산정 항목과 요율·가중·감경·특례는 쓰지 않고, 별표 15 비율(위반사유)만 곱합니다.');
  const stdBox = h('div', { class: 'form' }), kBox = h('div', { class: 'form calc-k' }), violSel = h('select', {});
  const redraw = () => {
    const R = fineCalc(c), D = R.direct;
    dirNote.hidden = !D; stdBox.classList.toggle('off', D); for (const el of stdBox.querySelectorAll('input,select')) el.disabled = D;
    for (const el of kBox.querySelectorAll('select')) if (el !== violSel) el.disabled = D;
    [...violSel.options].forEach(o => { if (o.value === '1') o.disabled = D; });
    areaLab.textContent = D ? '면적 (직접입력 적용 중·미사용)' : R.areaLabel + (R.vi > 1 ? ' (법 제80조제1항제2호)' : '') + '(㎡)';
    res.textContent = R.total != null ? won(R.total) + ' 원' : '산정 전';
    res.classList.toggle('pending', R.total == null);
    sub.textContent = R.total != null ? '10원 미만 절사 · 참고용 산정내역입니다' : R.msg + (R.need.length ? ' — 입력 필요: ' + R.need.join(', ') : '');
    const kv = (k, v) => [h('dt', {}, k), h('dd', { class: 'num' }, v)], x = v => v == null ? '입력필요' : String(xfix(v));
    mid.replaceChildren(...(D ? kv('시가표준액(직접입력)', won(R.C14) + '원') : [...kv('⑤ 건물신축가격기준액', R.C11 == null ? (R.officetel ? '오피스텔 별도산정' : '입력필요') : won(R.C11) + '원'), ...kv('① 구조지수', x(R.C4)), ...kv('② 용도지수', x(R.C5)), ...kv('위치지수', x(R.C6)),
      ...kv('경과연수별 잔가율', x(R.AC13) + (R.D13 ? ` (환산 신축연도 ${R.D13}년)` : '')), ...kv('③−④ 가감산율', x(R.D9)), ...kv('증축 산정비율', x(R.C8)), ...kv('대수선 산정비율', R.repErr ? '입력값 확인' : x(R.rep)),
      ...kv('㎡당 시가표준액', R.per ? won(R.per) + '원' : '-'), ...kv('시가표준액 합계', R.C14 != null ? won(R.C14) + '원' : R.msg)]));
    lines.replaceChildren(...calcLines(c, R).map(t => h('li', {}, t)));
    // 입력 안내: 아직 채우지 않은 첫 칸에 연한 주황빛을 켠다. 꼭 필요한 칸은 값이 들어올 때까지, 선택 칸은 한 번 들를 때까지.
    const has = k => String(c[k] ?? '').trim() !== '' && c[k] !== 0, seen = k => has(k) || c.touched[k];
    const order = D ? [['viol', has]] : [['struct', has], ['use', has], ['land', has], ['built', has], ['ext', seen], ['area', has], ['viol', has], ['rate', seen], ['heavy', seen], ['cut', seen], ['spec', seen]];
    const next = (order.find(([k, done]) => !done(k)) || [])[0];
    for (const el of root.querySelectorAll('[data-g]')) el.classList.toggle('guide', el.dataset.g === next && !el.disabled);
  };
  c.touched = c.touched || {};
  const bind = (k, el, conv) => { el.dataset.g = k; el.addEventListener('input', () => { c[k] = conv ? conv(el) : el.value; c.touched[k] = true; redraw(); }); el.addEventListener('focusout', () => { if (!c.touched[k]) { c.touched[k] = true; redraw(); } }); return el; };
  const numIn = (k, ph, step) => bind(k, h('input', { type: 'number', min: 0, step: step || 1, value: c[k], placeholder: ph || '' }));
  const years = [['', '선택'], ...Array.from({ length: FD.year - 1980 }, (_, i) => String(FD.year - i))];
  const useSel = h('select', {}, h('option', { value: '' }, '선택'), [...new Set(FD.uses.map(u => u.cls + ' › ' + u.grp))].map(g => h('optgroup', { label: g }, FD.uses.filter(u => u.cls + ' › ' + u.grp === g).map(u => h('option', { value: u.code, selected: u.code === c.use, title: u.name }, `${u.name.replace(/∘/g, '').trim().slice(0, 60)} (${u.idx})`)))));
  const checks = (key, list) => h('div', { class: 'calc-checks' }, list.map((a, i) => h('label', {}, h('input', { type: 'checkbox', checked: c[key].includes(i), onchange: e => { c[key] = e.target.checked ? [...c[key], i].sort((x, y) => x - y) : c[key].filter(x => x !== i); redraw(); } }), `${a.name} `, h('b', {}, `${key === 'add' ? '+' : '−'}${Math.round(a.rate * 100)}%`))));
  const kSel = (key, list) => bind(key, sel([['0', '해당없음'], ...list.map((a, i) => [String(i + 1), `${a.name.replace(/\s*\n\s*/g, ' ')} (${a.k})`])], String(c[key])), el => +el.value);
  violSel.append(h('option', { value: '0' }, '선택'), ...FD.viol.map((a, i) => h('option', { value: String(i + 1), selected: c.viol === i + 1 }, `${a.name.trim()} — ${a.law.replace(/\s*\n\s*/g, ' ')} (${a.k})`)));
  bind('viol', violSel, el => +el.value);
  stdBox.append(
    field('① 구조', bind('struct', sel([['', '선택'], ...FD.struct.map(s => [s.name, `${s.name.trim()} (${s.idx})`])], c.struct)), 'full'),
    field('② 용도', bind('use', useSel), 'full'),
    h('label', { class: 'f' }, h('span', {}, '㎡당 토지공시가격(원)'), h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' }, numIn('land', '예) 85000'), h('button', { class: 'btn', type: 'button', onclick: e => { e.preventDefault(); fetchLand(); } }, '토지이음 조회'))), field('위반 건축물 공사완료 연도', bind('built', sel(years, c.built))),
    field('무허가 증축일 경우 기초 구조시공여부', bind('ext', sel([['', '해당없음'], ...FD.extKinds], c.ext)), 'full'),
    h('label', { class: 'f' }, areaLab, numIn('area', '', '0.01')),
    field('대수선 위반일 경우 기존건축물의 건축연도', h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, bind('repair', sel([['', '해당없음'], ...years.slice(1)], c.repair)), bind('repairKind', sel(['대수선허가', '대수선신고'], c.repairKind)))),
    h('details', { class: 'f full calc-det', open: c.add.length > 0 }, h('summary', {}, '③ 가산율 (해당 항목 선택 · 선택하지 않으면 해당없음)'), checks('add', FD.add)),
    h('details', { class: 'f full calc-det', open: c.sub.length > 0 }, h('summary', {}, '④ 감산율 (해당 항목 선택 · 선택하지 않으면 해당없음)'), checks('sub', FD.sub)));
  kBox.append(field('ⓑ 위반사유 (시행령 별표 15)', violSel, 'full'), field('ⓒ 위반에 따른 요율', kSel('rate', FD.rate), 'full'), field('ⓓ 가중부과', kSel('heavy', FD.heavy), 'full'), field('ⓔ 감경부과', kSel('cut', FD.cut), 'full'), field('ⓕ 주거용건축물 특례', kSel('spec', FD.spec), 'full'));
  // 토지이음에서 개별공시지가 읽어오기: 조회용 창에 주소를 넣어 검색하고, 화면에 값이 뜨면 가져온다.
  const landNote = h('div', { class: 'small muted', style: 'margin-top:2px' }, c.landNote || '');
  const fetchLand = async () => {
    const a = fullAddr(c.addr), site = (S.set.sites || []).find(x => x.key === 'eum');
    if (!a) return toast('물건지 주소를 먼저 입력해 주세요', true);
    if (!site) return toast('설정 › 조회 사이트에 토지이음이 없습니다', true);
    if (c.landBusy) return;
    c.landBusy = true; c.landNote = '토지이음에서 읽는 중입니다… 검색 결과가 여러 개면 열린 창에서 해당 필지를 눌러 주세요 (최대 1분)'; landNote.textContent = c.landNote;
    try { const r = await api('POST', '/api/lookup/landprice', { url: site.url.replace('{주소}', encodeURIComponent(a)), addr: a, selector: site.selector || '' });
      c.land = String(r.price); c.landNote = `토지이음에서 읽은 값: ${r.text}` + (r.basis ? ` · 기준 ${r.basis}` : '') + ' — 필지가 맞는지 확인하세요'; toast(`㎡당 공시지가 ${won(r.price)}원을 넣었습니다`); }
    catch (e) { c.landNote = e.message; toast(e.message, true); }
    c.landBusy = false; if (S.view === 'calc') render();
  };
  const pick = h('input', { type: 'text', list: 'calcCases', placeholder: '관리번호·지번·건축주로 찾기', value: (() => { const k = S.cases.find(x => x.id === c.caseId); return k ? caseLabel(k) : ''; })(),
    oninput: e => { const k = S.cases.find(x => caseLabel(x) === e.target.value); if (k) { fromCase(k); if (c.addr && !c.land) c.autoLand = true; render(); } else c.caseId = ''; } });
  const add = async () => {
    const k = S.cases.find(x => x.id === c.caseId), R = fineCalc(c);
    if (!k) return toast('부과할 건을 대장에서 선택해 주세요', true);
    if (R.total == null) return toast('산정이 끝나지 않았습니다: ' + R.msg, true);
    const round = k.fines.reduce((m, f) => Math.max(m, +f.round || 0), 0) + 1;
    if (!(await confirmBox('부과 내역에 추가할까요?', `${k.mgmtNo} ${k.address}\n${round}차 · ${won(R.total)}원 · 부과일 ${today()}`, '추가'))) return;
    const n = structuredClone(k);
    n.fines.push({ id: uid(), round, date: today(), amount: R.total, paid: false, paidDate: '', note: `계산기 산정(시가표준액 ${won(R.C14)}원)` });
    try { await saveCase(n); toast('부과 내역에 추가했습니다'); } catch (e) { fail(e); }
  };
  const print = () => { const R = fineCalc(c); if (R.total == null) return toast('이행강제금이 아직 산정되지 않았습니다. 항목을 모두 입력한 뒤 다시 눌러 주세요.', true);
    if (!c.owner.trim() || !c.addr.trim()) return toast('건축주와 물건지 주소를 입력해 주세요(근거자료에 들어갑니다).', true);
    $('#printArea').replaceChildren(calcReport(c, R)); window.print(); };
  const reset = () => { Object.assign(c, { touched: {}, landNote: '', direct: '', struct: '', use: '', land: '', built: '', ext: '', add: [], sub: [], area: '', repair: '', repairKind: '대수선허가', viol: 0, rate: 0, heavy: 0, cut: 0, spec: 0 }); render(); };
  const root = h('div', { class: 'calcwrap' });
  const out = [header('이행강제금 계산', `산정기준연도 ${FD.year}년 기준표 · 오피스텔은 별도 고시가격을 확인해 직접 입력하세요.`, h('button', { class: 'btn', onclick: reset }, '전체 지우기')),
    root];
  root.append(
      h('div', {},
        h('div', { class: 'card' }, h('h3', {}, '시가표준액'),
          h('div', { class: 'form', style: 'margin-bottom:14px' }, field('건축물 시가표준액 직접입력(원) — 법 제80조제1항제2호 위반', numIn('direct', '비워 두면 아래 항목으로 계산'), 'full')), dirNote, stdBox),
        h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', {}, '이행강제금'),
          kBox)),
      h('div', { class: 'card calc-res' }, h('h3', {}, '산정 결과'), res, sub, mid, lines,
        h('div', { class: 'form', style: 'margin-top:20px' }, field('대상 건 (대장에서 불러오기)', [pick, h('datalist', { id: 'calcCases' }, caseOptions())], 'full'),
          field('건축주', bind('owner', h('input', { type: 'text', value: c.owner })), 'full'), field('물건지 주소 (입력하면 공시지가를 자동으로 가져옵니다)', (() => { const el = bind('addr', h('input', { type: 'text', value: c.addr, placeholder: '예) 완주군 고산면 성재리 562' })); el.addEventListener('change', () => { if (c.addr.trim()) fetchLand(); }); return el; })(), 'full')),
        h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn pri', onclick: add }, '부과 내역에 추가'), h('button', { class: 'btn', onclick: print }, '산정근거 인쇄 / PDF')),
        h('p', { class: 'small muted', style: 'margin:14px 0 0' }, '※ 참고용 산정내역입니다. 선택항목 적합성·적용 법령 시점·부과횟수 등은 별도 확인하세요.')));
  stdBox.children[3].after(h('div', { class: 'f full', style: 'margin-top:-8px' }, landNote));
  if (c.autoLand) { c.autoLand = false; fetchLand(); }
  requestAnimationFrame(redraw);
  return out;
}

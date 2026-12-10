// ───────── 사진·증빙 폴더 넣기 ─────────
// 폴더(하위 폴더 포함)의 사진과 위치도·조사내역 문서를, 폴더·파일 이름에 적힌 지번이나 건축주로 대장의 건에 맞춰 첨부한다.
// 이름으로 못 찾은 한글·PDF 문서는 본문 글자를 읽어 한 번 더 맞춰 본다.
const EV_IMG = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic'];
const EV_DOC = ['hwp', 'hwpx', 'odt', 'pdf', 'docx', 'doc', 'xlsx', 'xls', 'txt', 'zip'];
const evExt = n => (n.split('.').pop() || '').toLowerCase();
const evKind = name => /위치도|위치\s*도면|지적도|배치도|현황도/.test(name) ? '위치도' : /조사|출장|복명|현장\s*확인|점검|내역/.test(name) ? '조사내역' : /사전통지|시정명령|계고|부과|공문/.test(name) ? '공문' : EV_IMG.includes(evExt(name)) ? '사진' : '';

// 건마다 "찾을 낱말"을 만들어 둔다: 리·동 이름 + 지번, 건축주
function evIndex() {
  return S.cases.map(c => { const a = String(c.address || ''), lot = /(산\s*)?(\d+)(?:-(\d+))?/.exec(a.replace(/^.*?(?=(산\s*)?\d)/, '')), adm = (a.slice(0, lot ? a.indexOf(lot[0]) : a.length).trim().split(/\s+/).pop() || '').replace(/\s/g, '');
    const lotRe = lot ? new RegExp(`(^|[^0-9-])${lot[1] ? '산\\s*' : ''}${lot[2]}${lot[3] ? '\\s*-\\s*' + lot[3] : '(?!\\s*-\\s*[1-9])'}(?![0-9])`) : null;
    return { c, adm: adm.length >= 2 ? adm : '', lotRe, owner: norm(c.owner).length >= 2 ? norm(c.owner) : '' }; });
}
// 글(경로나 본문)에 가장 잘 맞는 건을 고른다. 지번(리·동 + 번지) 3점, 건축주 2점, 번지만 1점. 2점 이상이고 2등보다 높아야 확정.
function evMatch(text, idx) {
  const t = String(text || ''), flat = t.replace(/\s/g, ''); let best = null, second = 0;
  for (const k of idx) { let s = 0; const lot = k.lotRe && k.lotRe.test(t);
    if (lot && k.adm && flat.includes(k.adm)) s += 3; else if (lot) s += 1;
    if (k.owner && flat.includes(k.owner)) s += 2;
    if (!s) continue; if (!best || s > best.s) { second = best ? best.s : second; best = { k, s }; } else if (s > second) second = s; }
  return best && best.s >= 2 && best.s > second ? best.k.c : null;
}

async function importEvidence(pre) {
  let files = pre;
  if (!files) { const dirIn = h('input', { type: 'file', webkitdirectory: true, multiple: true });
    files = await new Promise(res => { let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      dirIn.addEventListener('change', () => { if (dirIn.files.length) { fin([...dirIn.files]); document.querySelector('#modalWrap .m-f .btn')?.click(); } });
      modal({ title: '사진·증빙 폴더 넣기', body: h('div', {}, h('p', { style: 'margin-top:0' }, '현장사진과 위치도·조사내역 문서가 든 폴더를 지정하세요. 하위 폴더까지 읽어, 폴더나 파일 이름에 적힌 지번 또는 건축주로 대장의 건을 찾아 첨부합니다.'),
        h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => dirIn.click() }, '폴더 지정')),
        h('p', { class: 'small muted', style: 'margin-bottom:0' }, '예) “성재리 562 홍길동/현장사진1.jpg”, “성재리 562 위치도.hwp”, “조사내역(홍길동).hwp”. 이름에 단서가 없는 한글·PDF 문서는 본문에서 지번·건축주를 찾아봅니다.')), buttons: [{ label: '닫기', value: null }] }).then(() => fin(null)); }); }
  if (!files) return;
  if (!S.cases.length) return toast('대장에 건이 없습니다. 먼저 건을 등록한 뒤 증빙을 넣어 주세요', true);
  const path = f => f._path || f.webkitRelativePath || f.name;
  const all = files.filter(f => f.size > 0 && (EV_IMG.includes(evExt(f.name)) || EV_DOC.includes(evExt(f.name)))), tooBig = all.filter(f => f.size > 30 * 1048576).length;
  const use = all.filter(f => f.size <= 30 * 1048576).slice(0, 3000);
  if (!use.length) return toast('넣을 수 있는 사진·문서가 없습니다', true);
  const idx = evIndex(), prog = progressBox('건을 찾는 중입니다');
  // 1) 폴더 단위로 먼저 맞추고(맨 위 폴더 이름은 뺀다), 2) 파일 이름, 3) 문서 본문 순으로 본다
  const dirOf = f => { const p = path(f).split('/'); return p.slice(1, -1).join('/'); }, dirHit = new Map();
  const rows = [];
  for (const [i, f] of use.entries()) { const d = dirOf(f); if (!dirHit.has(d)) dirHit.set(d, d ? evMatch(d.replace(/\//g, ' '), idx) : null);
    let c = evMatch(f.name, idx) || dirHit.get(d), how = c ? (dirHit.get(d) === c ? '폴더 이름' : '파일 이름') : '';
    if (!c && ['hwp', 'hwpx', 'odt', 'pdf', 'docx', 'txt'].includes(evExt(f.name)) && f.size <= 40 * 1048576) { prog.set(`${i + 1} / ${use.length}\n${f.name} 본문 읽는 중`);
      try { const fd = new FormData(); fd.append('file', f, f.name); const r = await api('POST', '/api/extract', fd); if (r.ok) { c = evMatch(r.text.slice(0, 6000), idx); if (c) how = '문서 본문'; } } catch {} }
    rows.push({ f, kind: evKind(f.name) || (EV_IMG.includes(evExt(f.name)) ? '사진' : ''), caseId: c ? c.id : '', how }); }
  // 같은 폴더의 문서가 본문으로 건을 찾았으면, 그 폴더에서 아직 못 찾은 사진도 같은 건으로 본다
  for (const r of rows) if (!r.caseId) { const d = dirOf(r.f), sib = d && rows.filter(x => dirOf(x.f) === d && x.caseId); if (sib && sib.length && sib.every(x => x.caseId === sib[0].caseId)) { r.caseId = sib[0].caseId; r.how = '같은 폴더의 문서'; } }
  prog.close();
  // 확인 화면: 폴더별로 묶어 보여 주고, 건을 바꾸거나 뺄 수 있다
  const groups = new Map(); for (const r of rows) { const k = (dirOf(r.f) || '(폴더 바로 아래)') + '|' + r.caseId; if (!groups.has(k)) groups.set(k, { dir: dirOf(r.f) || '(폴더 바로 아래)', rows: [], caseId: r.caseId, how: r.how }); groups.get(k).rows.push(r); }
  const gs = [...groups.values()].sort((a, b) => (a.caseId ? 1 : 0) - (b.caseId ? 1 : 0) || a.dir.localeCompare(b.dir));
  const listId = 'evCases', sumEl = h('div', { class: 'small', style: 'margin-top:10px' });
  const count = g => ['사진', '위치도', '조사내역', '공문', ''].map(k => { const n = g.rows.filter(r => r.kind === k).length; return n ? `${k || '기타'} ${n}` : ''; }).filter(Boolean).join(' · ');
  const drawSum = () => { const on = gs.filter(g => g.caseId), n = on.reduce((s, g) => s + g.rows.length, 0), off = gs.filter(g => !g.caseId).reduce((s, g) => s + g.rows.length, 0);
    sumEl.replaceChildren(h('b', {}, `넣을 파일 ${n}개 → ${new Set(on.map(g => g.caseId)).size}건`), off ? ` · 건을 못 찾아 넣지 않는 파일 ${off}개(아래에서 건을 직접 고르면 들어갑니다)` : '', tooBig ? ` · 30MB가 넘어 제외 ${tooBig}개` : ''); };
  drawSum();
  const ok = await modal({ title: `사진·증빙 맞추기 — 파일 ${use.length}개`, wide: true, body: h('div', {},
    h('p', { style: 'margin-top:0' }, '지번·건축주로 찾은 건입니다. 틀리면 건을 바꾸고, 넣지 않을 묶음은 건 칸을 비우세요. 위치도·조사내역은 이름으로 구분해 표시합니다.'),
    h('datalist', { id: listId }, caseOptions()),
    h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['폴더', '파일', '찾은 근거', '넣을 건'].map(x => h('th', { style: 'cursor:default' }, x)))),
      h('tbody', {}, gs.map(g => { const c = S.cases.find(x => x.id === g.caseId);
        return h('tr', { style: 'cursor:default' }, h('td', { class: 'small', style: 'max-width:260px;word-break:break-all' }, g.dir), h('td', { class: 'small', title: g.rows.map(r => r.f.name).join('\n') }, count(g)),
          h('td', { class: 'small' }, g.caseId ? h('span', { class: 'chip s4' }, g.how) : h('span', { class: 'chip s2' }, '못 찾음')),
          h('td', { style: 'min-width:320px' }, h('input', { type: 'text', list: listId, value: c ? caseLabel(c) : '', placeholder: '관리번호·지번·건축주로 찾기 (비우면 넣지 않음)', oninput: e => { const hit = S.cases.find(x => caseLabel(x) === e.target.value); g.caseId = hit ? hit.id : ''; drawSum(); } }))); })))),
    sumEl), buttons: [{ label: '취소', value: false }, { label: '첨부하기', cls: 'pri', value: true }] });
  if (!ok) return;
  const todo = gs.filter(g => g.caseId).flatMap(g => g.rows.map(r => ({ ...r, caseId: g.caseId })));
  if (!todo.length) return toast('넣을 파일이 없습니다', true);
  const prog2 = progressBox('첨부하는 중입니다'); let done = 0, dup = 0, bad = 0; const touched = new Set();
  for (const [i, r] of todo.entries()) { const c = S.cases.find(x => x.id === r.caseId); if (!c) continue; prog2.set(`${i + 1} / ${todo.length}\n${c.address} ← ${r.f.name}`);
    if ((c.attachments || []).some(a => a.name === r.f.name && a.size === r.f.size)) { dup++; continue; } // 이미 같은 파일이 붙어 있음
    try { const fd = new FormData(); fd.append('file', r.f, r.f.name); if (r.kind) fd.append('kind', r.kind); const out = await api('POST', `/api/cases/${r.caseId}/attachments`, fd);
      putLocal(structuredClone({ ...c, attachments: out.attachments, updatedAt: out.updatedAt })); done++; touched.add(r.caseId); } catch { bad++; } }
  prog2.close();
  const hxList = [...touched].flatMap(id => { const c = S.cases.find(x => x.id === id); return (c.attachments || []).filter(a => /\.hwpx$/i.test(a.file) && todo.some(r => r.caseId === id && r.f.name === a.name && r.f.size === a.size)).map(att => ({ caseId: id, att })); });
  const see = await modal({ title: '사진·증빙 넣기 결과', body: `${touched.size}건에 파일 ${done}개를 첨부했습니다.` + (dup ? `\n이미 붙어 있어 건너뛴 파일 ${dup}개` : '') + (bad ? `\n첨부하지 못한 파일 ${bad}개` : '') + '\n\n각 건의 “사진·증빙” 탭에서 확인할 수 있습니다.' + (hxList.length ? `\n한글파일 ${hxList.length}개는 표별로 바로 확인할 수 있습니다.` : ''),
    buttons: hxList.length ? [{ label: '닫기', value: false }, { label: '한글파일 표 확인', cls: 'pri', value: true }] : [{ label: '확인', cls: 'pri', value: true }] });
  render();
  if (see && hxList.length) viewHwpx(hxList, 0);
}

// ───────── 한글(.hwpx) 첨부를 표별로 보기 ─────────
// list: [{ caseId, att }] — 여러 파일이면 위에서 파일을 바꿔 가며 본다. 표는 한 번에 하나씩 크게 띄우고 이전/다음으로 넘긴다.
async function viewHwpx(list, start) {
  list = list.filter(x => /\.hwpx$/i.test(x.att.file || x.att.name)); if (!list.length) return toast('표로 볼 수 있는 한글(.hwpx) 파일이 없습니다', true);
  let fi = Math.max(0, start || 0), bi = 0, blocks = [], labels = [];
  const stage = h('div', { class: 'hx-stage' }), nav = h('div', { class: 'hx-nav' }), head = h('div', { class: 'hx-head' });
  const base = () => `/api/cases/${list[fi].caseId}/attachments/${list[fi].att.id}`;
  const draw = () => {
    const b = blocks[bi];
    nav.replaceChildren(...labels.map((t, i) => h('button', { class: 'chip' + (i === bi ? ' on' : ''), onclick: () => { bi = i; draw(); } }, `${i + 1}. ${t}`)));
    if (!b) return stage.replaceChildren(h('div', { class: 'empty' }, h('b', {}, '이 파일에는 표가 없습니다'), '내려받아 한글에서 확인해 주세요.'));
    stage.replaceChildren(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:10px;flex-wrap:nowrap' }, h('div', { class: 'hx-title', style: 'margin:0' }, labels[bi]), h('div', { class: 'row', style: 'gap:6px;flex:none' }, h('button', { class: 'btn sm', disabled: bi === 0, onclick: () => { bi--; draw(); } }, '← 이전 표'), h('span', { class: 'small muted' }, `${bi + 1} / ${blocks.length}`), h('button', { class: 'btn sm pri', disabled: bi >= blocks.length - 1, onclick: () => { bi++; draw(); } }, '다음 표 →'))),
      h('table', { class: 'hx-table' }, h('tbody', {}, b.rows.map(r => h('tr', {}, r.map(c => h('td', { colspan: c.colSpan, rowspan: c.rowSpan }, (c.imgs || []).map(id => h('img', { src: `${base()}/img/${id}`, alt: '', loading: 'lazy', onclick: e => window.open(e.target.src, '_blank', 'noopener') })), c.text ? h('div', { class: 'hx-cap' }, c.text) : null)))))));
    stage.scrollTop = 0;
  };
  const loadFile = async () => {
    const c = S.cases.find(x => x.id === list[fi].caseId);
    head.replaceChildren(list.length > 1 ? sel(list.map((x, i) => [String(i), `${(S.cases.find(k => k.id === x.caseId) || {}).address || ''} — ${x.att.name}`]), String(fi), { oninput: e => { fi = +e.target.value; loadFile(); } }) : h('b', {}, list[fi].att.name),
      h('span', { class: 'small muted' }, c ? `${c.mgmtNo} ${c.address} · ${c.owner || '-'}` : ''), h('a', { class: 'btn sm', href: base() + '?dl=1' }, '파일 내려받기'));
    stage.replaceChildren(h('div', { class: 'empty' }, '읽는 중…'));
    try { blocks = (await api('GET', base() + '/tables')).blocks || []; } catch (e) { blocks = []; toast(e.message, true); }
    // 표 이름: 표 바로 앞의 글. 없으면 앞 표의 이름을 이어받고, 표 안의 설명 글(예: "A 벽돌구조 69.5㎡")을 붙인다.
    let sec = ''; labels = blocks.map(b => { if (b.title) sec = b.title.replace(/^[○◦▣■□●\-\s]+/, ''); const cap = b.rows.flat().map(c => c.text).filter(Boolean).join(' ').trim(); return [sec || '표', cap.slice(0, 40)].filter(Boolean).join(' — '); });
    bi = 0; draw();
  };
  const onKey = e => { if (e.key === 'ArrowRight' && bi < blocks.length - 1) { bi++; draw(); } else if (e.key === 'ArrowLeft' && bi > 0) { bi--; draw(); } };
  document.addEventListener('keydown', onKey);
  const p = modal({ title: '한글파일 표 보기', wide: true, body: h('div', { class: 'hx' }, head, nav, stage), buttons: [{ label: '닫기', cls: 'pri', value: true }] });
  await loadFile(); await p; document.removeEventListener('keydown', onKey);
}

// ───────── 기존 사전통지·시정명령 공문 가져오기 ─────────
// 공문 파일(또는 폴더)에서 제목·수신·지번·위반규정·기한·대지위치·지역지구·동(층)별개요·건축주·문서번호를 읽어
// 같은 건끼리 묶고, 대장에 등록(이미 있으면 보충)한 뒤 다음 단계 공문을 바로 만들 수 있게 한다.
const GM_EXT = ['odt', 'hwp', 'hwpx', 'pdf', 'docx', 'txt'];
const gmDate = m => m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : '';
const GM_D = '((?:19|20)\\d{2})\\s*\\.\\s*(\\d{1,2})\\s*\\.\\s*(\\d{1,2})';

function parseGongmun(text, tables, merged) {
  const raw = String(text || ''), lines = raw.split('\n').map(x => x.replace(/\s+/g, ' ').trim()), flat = lines.filter(Boolean).join(' ');
  const tm = /위반건축물\s*시정명령\s*(사전\s*통지)?\s*\(([^)]{1,40})\)/.exec(flat) || /위반건축물\s*시정명령\s*(사전\s*통지)?/.exec(flat);
  if (!tm) return null;
  const p = { type: tm[1] ? 'prior' : 'order', tag: (tm[2] || '').trim(), articles: [], units: [] };
  const after = label => { const i = lines.findIndex(x => x.replace(/\s/g, '') === label); if (i < 0) return ''; return lines.slice(i + 1).find(Boolean) || ''; };
  let m = /^(.+?)\s*귀하\s*(?:\((.+)\))?$/.exec(after('수신')) || /수신\s*(.+?)\s*귀하(?:\s*\(([^)]+)\))?/.exec(flat);
  if (m) { p.owner = m[1].trim(); if (m[2]) p.ownerAddr = m[2].replace(/^우\s*\d{5}\s*/, '').trim(); }
  m = /다\.\s*건축주\s*\([^)]*\)\s*:\s*(.+?)\s*\[(.+?)\]/.exec(flat); if (m) { p.owner = m[1].trim(); p.ownerAddr = m[2].trim(); }
  for (const ln of lines) { m = /^2\.\s*(.+?)\s*(?:내|일원)\s*무단/.exec(ln); if (m) { p.address = m[1].trim(); break; } }
  if (!p.address) { m = /(?:^|\s)2\.\s+(?!\d{1,2}\.)(.{4,80}?)\s*(?:내|일원)\s*무단/.exec(flat); if (m) p.address = m[1].trim(); }
  m = new RegExp(GM_D + '\\.?\\s*까지').exec(flat); p.due = gmDate(m);
  m = new RegExp('([가-힣]+과)\\s*-\\s*(\\d{2,})\\s*\\(\\s*' + GM_D + '\\.?\\s*\\)\\s*호').exec(flat); if (m) { p.refNo = m[2]; p.refDate = gmDate(m.slice(2)); }
  // 가. 대지위치 / 지역지구
  const kv = label => { const i = lines.findIndex(x => x.replace(/\s/g, '').startsWith(label + ':')); if (i < 0) return ''; const same = lines[i].split(':').slice(1).join(':').trim(); return same || lines.slice(i + 1).find(x => x && x !== '-') || ''; };
  p.siteDesc = kv('대지위치'); p.zone = kv('지역지구');
  if (!p.address && p.siteDesc) p.address = p.siteDesc.replace(/\s*\(.*$/, '');
  // 위반규정: "나. 위반사항" 줄을 먼저, 없으면 2번 문장
  const na = (/나\.\s*위반사항\s*:\s*(.+?)\s*위반/.exec(flat) || [])[1] || (/「건축법」\s*(제\d+조[^규]*?)\s*규정을 위반/.exec(flat) || [])[1] || '';
  for (const a of na.match(/제\d+조(?:의\d+)?\s*\([^)]+\)/g) || []) { const k = a.replace(/\s/g, ''); const known = ARTICLES.find(x => x.replace(/\s/g, '') === k); if (!p.articles.includes(known || a)) p.articles.push(known || a); }
  // 시행번호·시행일(결재란)
  m = /시행\s*([가-힣]+과)\s*-\s*(\d{2,})/.exec(flat); if (m) p.docNo = m[2];
  m = new RegExp('전결\\s*' + GM_D).exec(flat) || new RegExp('시행\\s*[가-힣]+과\\s*-\\s*\\d+\\s*\\(?\\s*' + GM_D).exec(flat); p.date = gmDate(m);
  // 동(층)별개요: 표 구조가 있으면 그대로, 없으면 "비고" 제목 줄부터 "합계" 전까지를 8칸씩 끊어 본다
  const nk = x => String(x || '').replace(/\s/g, ''), COLS = [['구분', 'kind'], ['동별', 'dong'], ['층별', 'floor'], ['용도', 'use'], ['구조', 'structure'], ['위반면적', 'area'], ['행위년도', 'year'], ['비고', 'note']];
  for (const [gi, g] of (tables || []).entries()) { const mg = (merged || [])[gi] || [], hi = g.findIndex(r => r.some(c => nk(c) === '구분') && r.some(c => nk(c) === '동별')); if (hi < 0) continue;
    const col = {}; g[hi].forEach((c, j) => { const hit = COLS.find(([n]) => nk(c).startsWith(n)); if (hit && col[hit[1]] == null) col[hit[1]] = j; });
    for (const [ri, r] of g.entries()) { if (ri <= hi) continue; if (r.some(c => nk(c) === '합계')) break; const u = { fixed: '', m: [] }; for (const [, k] of COLS) { u[k] = col[k] != null ? String(r[col[k]] || '').trim() : ''; if (p.units.length && col[k] != null && (mg[ri] || [])[col[k]]) u.m.push(k); } if (COLS.some(([, k]) => u[k])) p.units.push(u); }
    if (p.units.length) break; }
  if (!p.units.length) { const all = raw.split('\n').map(x => x.replace(/\s+/g, ' ').trim()), a = all.findIndex((x, i) => nk(x) === '비고' && all.slice(Math.max(0, i - 9), i).some(y => nk(y) === '구분')), b = all.findIndex((x, i) => i > a && nk(x) === '합계');
    if (a >= 0 && b > a && (b - a - 1) % 8 === 0) for (let i = a + 1; i < b; i += 8) { const u = { fixed: '' }; COLS.forEach(([, k], j) => u[k] = all[i + j]); p.units.push(u); } }
  for (const u of p.units) if (/시정\s*완료|철거\s*완료/.test(u.note)) u.fixed = p.date || today();
  return p;
}

const gmCore = a => norm(String(a || '').replace(/번지.*$|\s외\s.*$|\(.*$/, ''));
const gmKey = p => gmCore(p.address) + '|' + norm(p.owner);
const gmStrip = a => { const pre = (S.set.sigungu || '').trim(); a = String(a || '').trim(); return pre && a.startsWith(pre + ' ') ? a.slice(pre.length + 1) : a; };

async function importGongmun(pre) {
  const fileIn = h('input', { type: 'file', multiple: true, accept: GM_EXT.map(x => '.' + x).join(',') }), dirIn = h('input', { type: 'file', webkitdirectory: true, multiple: true });
  const files = Array.isArray(pre) ? pre : await new Promise(res => { let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    fileIn.addEventListener('change', () => { if (fileIn.files.length) { fin([...fileIn.files]); document.querySelector('#modalWrap .m-f .btn')?.click(); } });
    dirIn.addEventListener('change', () => { if (dirIn.files.length) { fin([...dirIn.files]); document.querySelector('#modalWrap .m-f .btn')?.click(); } });
    modal({ title: '기존 공문 가져오기', body: h('div', {}, h('p', { style: 'margin-top:0' }, '이미 보낸 사전통지·시정명령 공문(odt, 한글 hwp·hwpx, pdf, docx)을 고르거나, 공문이 든 폴더를 지정하세요. 하위 폴더까지 읽어 같은 건끼리 묶습니다.'),
      h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: () => fileIn.click() }, '공문 파일 선택'), h('button', { class: 'btn', onclick: () => dirIn.click() }, '폴더 지정')),
      h('p', { class: 'small muted', style: 'margin-bottom:0' }, '온나라에서 내려받은 .odt 가 가장 정확합니다(표의 합쳐진 칸까지 읽음). 스캔한 PDF처럼 글자가 없는 파일은 읽지 못합니다.')), buttons: [{ label: '닫기', value: null }] }).then(() => fin(null)); });
  if (!files) return;
  const docs = files.filter(f => GM_EXT.includes((f.name.split('.').pop() || '').toLowerCase()) && f.size > 0 && f.size <= 40 * 1048576).slice(0, 400);
  if (!docs.length) return toast('읽을 수 있는 공문 파일이 없습니다', true);
  const prog = progressBox('공문을 읽는 중입니다'), parsed = [], skipped = [];
  for (const [i, f] of docs.entries()) { prog.set(`${i + 1} / ${docs.length}\n${f.name}`);
    try { const fd = new FormData(); fd.append('file', f, f.name); const r = await api('POST', '/api/extract', fd);
      const p = r.ok ? parseGongmun(r.text, r.tables, r.merged) : null; if (p && (p.address || p.owner)) parsed.push({ ...p, file: f }); else skipped.push(`${f.name}: ${r.ok ? '사전통지·시정명령 공문이 아님' : (r.note || '읽지 못함')}`); }
    catch (e) { skipped.push(`${f.name}: ${e.message}`); } }
  prog.close();
  if (!parsed.length) return modal({ title: '가져올 공문이 없습니다', body: h('div', {}, h('p', { style: 'margin-top:0' }, '사전통지·시정명령 공문으로 인식된 파일이 없습니다.'), h('pre', { class: 'small', style: 'white-space:pre-wrap;max-height:240px;overflow:auto' }, skipped.join('\n'))), buttons: [{ label: '확인', cls: 'pri', value: true }] });
  // 같은 건(지번·건축주)끼리 묶고 시행일 순으로 정렬
  const groups = new Map(); for (const p of parsed) { const k = gmKey(p); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  const items = [...groups.values()].map(ds => { ds.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.type === 'prior' ? -1 : 1)); const last = ds[ds.length - 1];
    const exist = S.cases.find(c => norm(c.owner) === norm(last.owner) && (gmCore(fullAddr(c.address)).includes(gmCore(last.address)) || gmCore(last.address).includes(gmCore(fullAddr(c.address)))) && gmCore(c.address).length >= 3);
    return { ds, last, exist, on: true }; });
  const ok = await modal({ title: `읽은 공문 확인 — ${items.length}건 (공문 ${parsed.length}개)`, wide: true, body: h('div', {},
    h('p', { style: 'margin-top:0' }, '건별로 가장 최근 공문의 내용을 대장에 넣고, 공문마다 처분 이력(문서번호·시행일·기한)을 남깁니다. 공문 파일은 그 건의 첨부로 보관합니다.'),
    h('div', { class: 'tablewrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['', '지번', '건축주', '공문', '위반규정', '동(층)별개요', '대장'].map(x => h('th', { style: 'cursor:default' }, x)))),
      h('tbody', {}, items.map(it => h('tr', { style: 'cursor:default' }, h('td', {}, h('input', { type: 'checkbox', style: 'width:auto', checked: true, onchange: e => { it.on = e.target.checked; } })),
        h('td', {}, it.last.address || '(지번 못 읽음)'), h('td', {}, it.last.owner || '-'),
        h('td', { class: 'small' }, it.ds.map(d => h('div', {}, `${d.type === 'prior' ? '사전통지' : '시정명령'} ${d.date || '시행일 미상'}${d.docNo ? ` · ${d.docNo}호` : ''}`))),
        h('td', { class: 'small' }, it.last.articles.join(', ') || '-'), h('td', { class: 'small num' }, it.last.units.length ? `${it.last.units.length}줄 · ${unitSum(it.last.units)}㎡` : '못 읽음'),
        h('td', {}, h('span', { class: 'chip ' + (it.exist ? 's1' : 's4') }, it.exist ? `기존 건 보충 (${it.exist.mgmtNo})` : '새로 등록'))))))),
    skipped.length ? h('details', { style: 'margin-top:10px' }, h('summary', { class: 'small muted', style: 'cursor:pointer' }, `가져오지 않는 파일 ${skipped.length}개`), h('pre', { class: 'small', style: 'white-space:pre-wrap;max-height:160px;overflow:auto' }, skipped.join('\n'))) : null),
    buttons: [{ label: '취소', value: false }, { label: '대장에 넣기', cls: 'pri', value: true }] });
  if (!ok) return;
  const prog2 = progressBox('대장에 넣는 중입니다'); let made = 0, upd = 0, lastId = '';
  for (const it of items.filter(x => x.on)) { const L = it.last; prog2.set(L.address || L.owner || '');
    const c = it.exist ? structuredClone(it.exist) : { ...blankCase(), source: '기타', address: gmStrip(L.address), dong: (/(\S+(?:읍|면|동))(?:\s|$)/.exec(L.address || '') || [])[1] || '', vtype: '기타', receivedDate: it.ds[0].date || today() };
    c.owner = L.owner || c.owner; if (L.ownerAddr) c.ownerAddr = L.ownerAddr; if (L.zone) c.zone = L.zone; if (L.siteDesc && norm(L.siteDesc) !== norm(L.address)) c.siteDesc = L.siteDesc;
    if (L.units.length) { c.units = L.units.map(u => ({ ...blankUnit(), ...u })); const a = c.units.filter(isViol).reduce((s, u) => s + unitArea(u), 0); if (a) c.area = +a.toFixed(2); if (!c.use) c.use = c.units[0].use; if (!c.structure) c.structure = c.units[0].structure; }
    if (L.articles.length) c.articles = [...L.articles];
    let orders = c.history.filter(x => x.kind === '시정명령' || x.kind === '시정촉구').length;
    for (const d of it.ds) { const note = d.docNo ? `${S.set.dept}-${d.docNo}` : '', date = d.date || today();
      if (c.history.some(x => x.date === date && (x.note || '') === note && ['사전통지', '시정명령', '시정촉구'].includes(x.kind))) continue; // 이미 기록된 공문
      const kind = d.type === 'prior' ? '사전통지' : orders++ ? '시정촉구' : '시정명령'; const hi = { id: uid(), date, kind, note }; if (d.due) hi.due = d.due; c.history.push(hi);
      if (STAGES.indexOf(kind) >= STAGES.indexOf(c.stage) && !CLOSED.includes(c.stage)) { c.stage = kind; if (d.due) c.dueDate = d.due; } }
    try { const saved = await saveCase(c); lastId = saved.id; it.exist ? upd++ : made++;
      for (const d of it.ds) { try { const fd = new FormData(); fd.append('file', d.file, d.file.name); const out = await api('POST', `/api/cases/${saved.id}/attachments`, fd); putLocal(structuredClone({ ...S.cases.find(x => x.id === saved.id), attachments: out.attachments, updatedAt: out.updatedAt })); } catch {} } }
    catch (e) { toast(`${L.address}: ${e.message}`, true); } }
  prog2.close();
  toast(`공문 가져오기: 새로 등록 ${made}건, 기존 건 보충 ${upd}건`);
  if (made + upd === 1 && lastId) { const c = S.cases.find(x => x.id === lastId); if (c) fillDocFromCase(c); }
  render();
}

// ───────── 어디서든 파일을 끌어다 놓기 ─────────
// 놓은 파일의 종류와 지금 화면(열려 있는 건)을 보고 알맞은 가져오기로 넘긴다. 할 수 있는 일이 여럿이면 물어본다.
async function attachFiles(caseId, files) {
  let okN = 0;
  for (const f of files) { try { const fd = new FormData(); fd.append('file', f, f.name); const out = await api('POST', `/api/cases/${caseId}/attachments`, fd);
      putLocal(structuredClone({ ...S.cases.find(x => x.id === caseId), attachments: out.attachments, updatedAt: out.updatedAt })); if (D && D.c.id === caseId) { D.c.attachments = out.attachments; D.c.updatedAt = out.updatedAt; } okN++; }
    catch (e) { toast(`${f.name}: ${e.message}`, true); } }
  if (okN) toast(`${okN}개 파일을 첨부했습니다`);
  const hx = files.filter(f => /\.hwpx$/i.test(f.name)); // 한글파일을 넣었으면 표를 바로 띄워 확인하게 한다
  if (hx.length) { const c = S.cases.find(x => x.id === caseId), list = (c.attachments || []).filter(a => hx.some(f => f.name === a.name && f.size === a.size)).map(att => ({ caseId, att })); if (list.length) setTimeout(() => viewHwpx(list, 0)); }
  if (D && D.c.id === caseId && !$('#drawerWrap').hidden) { D.tab = 'att'; drawDrawer(); } else render();
}
async function dropFiles(files) {
  files = files.filter(f => f.size > 0); if (!files.length) return;
  if (!$('#modalWrap').hidden) return toast('열려 있는 창을 먼저 닫은 뒤 놓아 주세요', true);
  const ext = f => (f.name.split('.').pop() || '').toLowerCase(), of = list => files.filter(f => list.includes(ext(f)));
  const bundles = of(['vbx']), sheets = of(['xlsx', 'xlsm']), docs = of(GM_EXT);
  const drawerCase = D && !D.isNew && !$('#drawerWrap').hidden ? D.c.id : '', caseId = drawerCase || (S.view === 'docs' ? DOCF.caseId : '');
  const c = caseId && S.cases.find(x => x.id === caseId), label = c ? `${c.mgmtNo} ${c.address}` : '';
  const acts = [];
  if (bundles.length) acts.push({ label: `자료 합치기 (${bundles.length}개)`, run: () => { S.dropBundles = bundles; S.view === 'data' ? render() : go('data'); } });
  if (sheets.length && !drawerCase) acts.push({ label: '엑셀 대장으로 가져오기', run: () => importExcel(sheets[0]) });
  if (c) acts.push({ label: `이 건에 첨부 (${files.length}개)`, run: () => attachFiles(caseId, files) });
  if (c && docs.length === 1) acts.push({ label: '시정완료·일부시정 문서로 반영', run: () => importFixDoc(caseId, docs[0]) });
  const imgs = of(EV_IMG); if (!drawerCase && imgs.length && files.some(f => (f._path || '').includes('/'))) acts.push({ label: `사진·증빙 폴더로 건에 맞춰 넣기 (${files.length}개)`, run: () => importEvidence(files) });
  if (docs.length && !drawerCase) acts.push({ label: `기존 사전통지·시정명령 공문으로 읽기 (${docs.length}개)`, run: () => { if (S.view !== 'docs') { S.view = 'docs'; render(); } return importGongmun(docs); } });
  if (!acts.length) return toast(c ? '이 형식의 파일은 넣을 수 없습니다' : '사진·기타 파일은 건을 연 뒤(대장에서 건 클릭) 놓으면 그 건에 첨부됩니다', true);
  if (acts.length === 1) return acts[0].run();
  const pick = await modal({ title: `파일 ${files.length}개를 놓았습니다`, body: h('div', {}, h('p', { style: 'margin-top:0' }, files.slice(0, 6).map(f => f.name).join(', ') + (files.length > 6 ? ` 외 ${files.length - 6}개` : '')), c ? h('p', { class: 'small muted', style: 'margin-bottom:0' }, `지금 열려 있는 건: ${label}`) : null),
    buttons: [{ label: '취소', value: null }, ...acts.map((a, i) => ({ label: a.label, cls: i === acts.length - 1 ? 'pri' : '', value: a }))] });
  if (pick) pick.run();
}
// 폴더를 놓으면 안의 파일을 모두 꺼낸다(하위 폴더 포함, 최대 2,000개)
async function entryFiles(entry, out) {
  if (out.length >= 2000) return;
  if (entry.isFile) return new Promise(res => entry.file(f => { f._path = entry.fullPath.replace(/^\//, ''); out.push(f); res(); }, () => res()));
  if (entry.isDirectory) { const rd = entry.createReader(); for (;;) { const batch = await new Promise(res => rd.readEntries(res, () => res([]))); if (!batch.length) break; for (const e of batch) await entryFiles(e, out); } }
}
(() => {
  const veil = h('div', { id: 'dropveil', hidden: true }, h('div', {}, h('b', {}, '여기에 놓으세요'), h('span', {}, '공문·엑셀·사진·합치기 파일 또는 폴더')));
  document.body.append(veil);
  let depth = 0; const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; veil.hidden = false; });
  addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) veil.hidden = true; });
  addEventListener('drop', async e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; veil.hidden = true;
    const items = [...(e.dataTransfer.items || [])].map(it => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean), out = [];
    if (items.some(en => en.isDirectory)) { for (const en of items) await entryFiles(en, out); } else out.push(...e.dataTransfer.files);
    try { await dropFiles(out); } catch (err) { fail(err); } });
})();

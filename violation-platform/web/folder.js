'use strict';
// ───────── 폴더에서 가져오기 ─────────
// 고른 폴더의 하위 폴더 하나를 위반건축물 한 건으로 보고, 폴더 이름과 그 안 문서(한글·워드·엑셀·PDF·텍스트)의
// 글자를 읽어 항목을 채운다. 읽기와 판단은 모두 이 PC 안에서만 이루어진다.
const DOC_EXT = ['hwp', 'hwpx', 'odt', 'docx', 'xlsx', 'xlsm', 'pdf', 'txt'];
const ATT_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'pdf', 'hwp', 'hwpx', 'odt', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'zip'];
const extOfName = n => (/\.([^.\\/]+)$/.exec(n) || [, ''])[1].toLowerCase();
const spaced = w => [...w].join('\\s*'); // "대지위치" → 글자 사이 공백 허용("대 지 위 치")
// 지번 주소: "○○동 12-3", "○○면-123-4"(읍면과 지번을 줄표로 이은 폴더 이름), "○○리 산 12", "123-4번지" 를 모두 받는다
const ADDR_RE = /((?:[가-힣]+(?:특별시|광역시|특별자치시|도|시)\s+)?(?:[가-힣]+(?:시|군|구)\s+){0,2}[가-힣0-9]+(?:동|리|가|읍|면)(?:\s*-\s*|\s*)(?:산\s*)?\d+(?:\s*-\s*\d+)?(?:\s*번지)?)/;
const cleanAddr = m => m.replace(/\s+/g, ' ').replace(/(동|리|가|읍|면)\s*-\s*(?=산|\d)/, '$1 ').replace(/\s*-\s*/, '-').replace(/\s*번지$/, '').trim();

// ── 단계 폴더 규칙: [폴더 이름(띄어쓰기·괄호 없이), 화면 이름, 처리단계, 이력 종류] — 뒤로 갈수록 나중 단계
const STAGE_DIRS = [['사전통지', '사전통지', '사전통지', '사전통지'], ['시정명령1차', '시정명령1차', '시정명령', '시정명령'], ['시정명령2차', '시정명령2차', '시정촉구', '시정촉구'],
  ['이행강제금부과계고', '이행강제금 부과 계고', '부과예고', '부과예고'], ['이행강제금부과', '이행강제금 부과', '이행강제금 부과', '이행강제금 부과'], ['시정완료', '시정완료', '시정완료', '시정완료 확인']];
const STAGE_ALIAS = { '1차시정명령': 1, '2차시정명령': 2, '이행강제금부과예고': 3, '이행강제금계고': 3, '부과계고': 3, '부과예고': 3 };
const stageDirIdx = name => { const n = String(name || '').replace(/[\s()（）\[\]{}_\-.·,]/g, ''); const i = STAGE_DIRS.findIndex(d => d[0] === n); return i >= 0 ? i : (n in STAGE_ALIAS ? STAGE_ALIAS[n] : -1); };
const baseOfName = n => n.replace(/\.[^.\\/]+$/, '');
// 파일 이름 앞의 시행일(YYMMDD) → YYYY-MM-DD. 날짜가 아니면 ''
function ymdOfName(n) { const m = /^(\d{2})(\d{2})(\d{2})(?=\D|$)/.exec(n); if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return ''; const yy = +m[1], now = new Date().getFullYear() % 100; return `${yy > now + 1 ? 19 : 20}${m[1]}-${m[2]}-${m[3]}`; }
// 폴더 이름에서 건축주·지번: "홍길동(○○면-123-4)" → 홍길동 / ○○면 123-4, "○○면-56" → (건축주는 윗폴더 이름)
function folderHint(dirName, parentName) {
  const m = ADDR_RE.exec(dirName || ''), address = m ? cleanAddr(m[1]) : '';
  const who = t => String(t || '').replace(ADDR_RE, ' ').replace(/[()（）\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  const owner = who(dirName) || (address ? who(parentName) : '');
  return { address: address ? fullAddr(address) : '', owner, dong: (/([가-힣0-9]+(?:읍|면|동))(?=\s|$)/.exec(address) || [, ''])[1] };
}
const DATE_RE = /(?:19|20)\d{2}\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}/g;

function guessCase(folder, fileNames, docs) {
  const text = docs.map(d => d.text).join('\n');
  const after = (...labels) => { // 이름표 바로 뒤(같은 줄 또는 표의 다음 칸)의 값
    for (const l of labels) { const m = new RegExp('(?:^|[\\s(\\[])' + spaced(l) + '\\s*(?:\\([^)\\n]{0,12}\\))?\\s*[:：]?[ \\t]*\\n?[ \\t]*([^\\n\\t]{1,90})').exec(text); if (m && m[1].trim()) return m[1].trim(); }
    return '';
  };
  const firstAddr = s => { const m = ADDR_RE.exec(s || ''); return m ? cleanAddr(m[1]) : ''; };
  const c = {};
  c.address = firstAddr(after('대지위치', '위반건축물소재지', '건축물소재지', '소재지', '위치', '지번')) || firstAddr(folder) || firstAddr(text);
  c.dong = (/([가-힣0-9]+(?:동|리|가))\s*(?:산\s*)?\d/.exec(c.address) || [, ''])[1];
  const name = s => (/(?:^|[\s:：,(])([가-힣]{2,5})(?=$|[\s,()귀하님외])/.exec(' ' + (s || '').replace(/주식회사|\(주\)|㈜/g, ' ')) || [, ''])[1];
  c.owner = name(after('건축주', '소유자', '위반자', '행위자', '성명', '수신'));
  if (!c.owner && firstAddr(folder)) { // 지번이 든 폴더 이름의 낱말 중 사람 이름처럼 보이는 것
    const skip = /(동|리|가|읍|면|시|군|구|증축|신축|변경|대수선|건축물|위반|민원|완료|명령|통지|부과|예고|촉구|기타|사진|모음|자료|서류|현장|조사|철거|복구|미상)$/;
    c.owner = folder.replace(ADDR_RE, ' ').split(/[\s_\-.,()\[\]]+/).find(w => /^[가-힣]{2,4}$/.test(w) && !skip.test(w)) || '';
  }
  const num = s => { const m = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/.exec(s || ''); return m ? parseFloat(m[1].replace(/,/g, '')) : 0; };
  c.area = num(after('위반면적', '면적')) || num((/(\d[\d,]*(?:\.\d+)?)\s*(?:㎡|m2|m²|제곱미터)/.exec(text) || [, ''])[1]);
  c.dueDate = toDate(after('시정기한', '이행기한', '시정기간'));
  // 접수(적발)일: 이름표 → 폴더 이름의 날짜 → 문서에서 가장 이른 날짜(시정기한은 제외)
  c.receivedDate = toDate(after('적발일', '접수일', '단속일', '조사일', '점검일', '확인일')) || toDate((folder.match(DATE_RE) || [''])[0]) || toDate((/(?:^|\D)((?:19|20)\d{6})(?:\D|$)/.exec(folder) || [, ''])[1])
    || [...new Set((text.match(DATE_RE) || []).map(toDate).filter(d => d && d !== c.dueDate))].sort()[0] || '';
  const hay = folder + '\n' + fileNames.join('\n') + '\n' + text;
  c.vtype = /용도\s*변경/.test(hay) ? '무단용도변경' : /대수선/.test(hay) ? '무단대수선' : /가설\s*건축물|컨테이너|천막/.test(hay) ? '가설건축물' : /증축/.test(hay) ? '무단증축' : /신축/.test(hay) ? '무단신축' : /조경|공지/.test(hay) ? '조경·공지 훼손' : '기타';
  c.structure = (/(경량철골조?|철근콘크리트조?|일반철골조?|조적조|목조|샌드위치\s*패널|컨테이너|철파이프|천막)/.exec(text) || [, ''])[1];
  c.desc = after('위반내용', '위반사항', '위반행위').slice(0, 200);
  const USE_RE = /(창고|주택|주거|사무실|사무소|점포|음식점|근린생활시설|공장|차고|주차장|화장실|보일러실|축사|작업장)/;
  const useLab = after('용도'); // "용도변경"의 "변경"처럼 이름표가 아닌 경우는 버린다
  c.use = (USE_RE.exec(/^변경/.test(useLab) ? '' : useLab) || /(창고|주택|주거|사무실|사무소|점포|음식점|공장|차고|주차장|축사|작업장)(?:으로|로)\s*(?:무단|사용|용도|변경|이용)/.exec(c.desc) || /(?:하여|으로|로)\s*(창고|주택|주거|사무실|사무소|점포|음식점|공장|차고|주차장|축사|작업장)/.exec(c.desc) || USE_RE.exec(c.desc) || USE_RE.exec(text) || [, ''])[1];
  c.phone = (/(01[016789]\s*-?\s*\d{3,4}\s*-?\s*\d{4})/.exec(text) || [, ''])[1].replace(/\s/g, '');
  c.articles = ARTICLES.filter(a => new RegExp('제\\s*' + /제(\d+)조/.exec(a)[1] + '\\s*조(?!\\s*의)').test(text));
  // 처리단계는 문서 제목(파일 이름과 각 문서 첫머리)으로 판단한다. 본문의 "이행강제금이 부과되며" 같은 안내 문구에 속지 않게.
  const heads = fileNames.join('\n') + '\n' + folder + '\n' + docs.map(d => d.text.replace(/\s+/g, ' ').slice(0, 160)).join('\n');
  // 가장 나중 단계를 고른다. "이행강제금 부과 계고/예고"는 계고로만 세고, 그것 말고 부과 공문이 따로 있으면 부과로 본다.
  const noPre = heads.replace(/이행\s*강제금\s*부과\s*\(?\s*(?:예고|계고)/g, ' 계고 ');
  c.stage = /이행\s*강제금\s*부과|부과\s*(?:통지|처분|고지)/.test(noPre) ? '이행강제금 부과'
    : /부과\s*예고|계고/.test(heads) ? '부과예고' : /시정\s*촉구|[2-9]\s*차\s*시정|시정\s*명령\s*\(?\s*[2-9]\s*차/.test(heads) ? '시정촉구' : /시정\s*명령/.test(heads) ? '시정명령' : /사전\s*통지/.test(heads) ? '사전통지' : /현장\s*조사|출장|복명/.test(heads) ? '현장조사' : '접수';
  if (/시정\s*완료|원상\s*복구\s*완료|철거\s*완료|자진\s*철거|종결/.test(fileNames.join('\n') + '\n' + folder)) c.stage = '시정완료';
  return c;
}

function progressBox(title) {
  const wrap = $('#modalWrap'), line = h('div', { class: 'm-b', style: 'min-height:56px' }, '준비 중…');
  wrap.replaceChildren(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-busy': 'true' }, h('div', { class: 'm-h' }, title), line, h('div', { class: 'm-f' })));
  wrap.hidden = false;
  return { set: t => { line.textContent = t; }, close: () => { wrap.hidden = true; wrap.replaceChildren(); } };
}

// 폴더 이름에는 리 이름이 없으므로(읍면-지번), 대장에 이미 있는 건(예: "○○면 △△리 123-4")은 읍면 + 지번 + 건축주로 찾아 합친다
function findLedgerCase(address, eup, owner, pool) {
  const lot = /(산\s*)?(\d+)(?:-(\d+))?$/.exec(String(address || '').trim()); if (!lot) return null;
  const re = new RegExp(`(^|[^0-9-])${lot[1] ? '산\\s*' : ''}${lot[2]}${lot[3] ? '\\s*-\\s*' + lot[3] : '(?!\\s*-\\s*[1-9])'}(?![0-9])`);
  let c = (pool || S.cases).filter(x => re.test(x.address || '') && !!lot[1] === /산\s*\d/.test(x.address || '') && (!eup || norm(x.address).includes(norm(eup)) || norm(x.dong) === norm(eup) || norm(x.dong) === norm(eup.replace(/(읍|면)$/, ''))));
  if (owner) { const same = c.filter(x => norm(x.owner) === norm(owner)); c = same.length ? same : c.filter(x => !x.owner); }
  if (!c.length) return null;
  return c.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0]; // 여럿이면 먼저 등록된 건(원래 대장의 건)
}

// 중복 건 자동 정리: 예전에 폴더에서 가져오며 따로 만들어진 건(리 이름 없는 "읍면 지번")을, 같은 읍면·지번·건축주의 원래 건으로 합친다.
// 잘못 합치지 않도록 조건을 좁게 둔다: 폴더에서 만든 건이고, 건축주가 적혀 있고, 맞는 원래 건이 정확히 하나일 때만.
const isFolderMade = c => /(^|\n)폴더에서 가져옴:/.test(c.memo || '') && /(읍|면)\s+(산\s*)?\d/.test(c.address || '') && !/[가-힣0-9](리|동|가)\s+(산\s*)?\d/.test(c.address || '');
function findDuplicates() {
  const real = S.cases.filter(c => !isFolderMade(c)), out = [];
  for (const d of S.cases.filter(isFolderMade)) { if (!norm(d.owner)) continue;
    const eup = d.dong || (/([가-힣0-9]+(?:읍|면))\s/.exec(d.address) || [, ''])[1], lot = /(산\s*)?(\d+)(?:-(\d+))?$/.exec(d.address.trim()); if (!lot || !eup) continue;
    const hits = real.filter(x => norm(x.owner) === norm(d.owner) && findLedgerCase(d.address, eup, d.owner, [x]));
    if (hits.length === 1) out.push({ from: d, to: hits[0] }); }
  return out;
}
async function mergeDuplicates(quiet) {
  const pairs = findDuplicates(); if (!pairs.length) return 0;
  const lines = []; let n = 0;
  for (const { from, to } of pairs) { try { const r = await api('POST', `/api/cases/${to.id}/merge`, { from: from.id }); S.cases = r.cases; n++; lines.push(`${from.address} (${from.owner}) → ${to.mgmtNo} ${to.address} · 첨부 ${r.moved}개 옮김`); } catch (e) { lines.push(`${from.address}: 합치지 못함 — ${e.message}`); } }
  if (n) render();
  if (!quiet || n) modal({ title: `중복 건 ${n}건을 원래 건으로 합쳤습니다`, body: lines.join('\n') + '\n\n폴더에서 가져오며 따로 만들어졌던 건의 처분 이력과 첨부를 원래 건으로 옮기고, 중복 건은 지웠습니다. 합치기 직전 상태는 자동 백업(자료 합치기·백업 화면)에 남아 있습니다.', buttons: [{ label: '확인', cls: 'pri', value: true }] });
  return n;
}

async function importFolder() {
  const ai = S.set.ai || {};
  const pick = h('input', { type: 'file', webkitdirectory: true, multiple: true });
  const depth = sel([['auto', '단계 폴더 자동 인식 — 사전통지·시정명령1차… 폴더의 바로 위 폴더 = 1건'], ['1', '고른 폴더 바로 아래 폴더 하나 = 1건'], ['2', '두 단계 아래 폴더 하나 = 1건 (예: 연도 › 건)'], ['leaf', '파일이 들어 있는 폴더마다 1건']], 'auto');
  const useAI = h('input', { type: 'checkbox', style: 'width:auto', checked: !!ai.enabled && !!ai.model });
  const files = await modal({ title: '폴더에서 가져오기', body: h('div', {},
    h('p', { style: 'margin-top:0' }, '위반건축물 자료가 건별 폴더로 정리된 상위 폴더를 고르세요. 폴더 이름과 그 안의 한글(hwp·hwpx)·워드·엑셀·PDF·텍스트 문서를 읽어 지번, 건축주, 위반내용 등을 자동으로 채웁니다. 등록 전에 표로 확인하고 고칠 수 있습니다.'),
    h('div', { class: 'form', style: 'grid-template-columns:1fr' }, field('폴더 선택', pick), field('폴더 구조', depth)),
    h('p', { class: 'small muted', style: 'margin:8px 0 0' }, '단계 폴더 자동 인식: “읍면 › 건축주(읍면-지번) › 사전통지·시정명령1차·시정명령2차·이행강제금 부과 계고·이행강제금 부과·시정완료” 또는 “읍면 › 건축주 › 읍면-지번 › 단계 폴더” 구조를 읽습니다. 건축주·지번·처리단계는 폴더 이름에서, 시행일은 파일 이름 앞의 YYMMDD에서 가져옵니다.'),
    ai.enabled && ai.model ? h('label', { class: 'row small', style: 'margin-top:12px;font-weight:600' }, useAI, `로컬 AI(${ai.model})로 한 번 더 읽기 — 이 PC 안에서만 처리, 건당 시간이 더 걸립니다`) : h('p', { class: 'small muted', style: 'margin-bottom:0' }, '규칙 기반으로 읽습니다. 문서 양식이 제각각이라 인식이 부족하면 설정 › 로컬 AI에서 PC 내부 전용 AI를 켤 수 있습니다.'),
    h('p', { class: 'note', style: 'margin:12px 0 0' }, '브라우저가 “파일을 업로드하시겠습니까?”라고 물으면 허용하세요. 파일은 이 PC 안의 프로그램으로만 전달되고 외부로 나가지 않습니다.')),
    buttons: [{ label: '취소', value: null }, { label: '읽기 시작', cls: 'pri', onclick: () => pick.files.length ? [...pick.files] : (toast('폴더를 선택해 주세요', true), false) }] });
  if (!files) return;
  const auto = depth.value === 'auto';

  // 1) 폴더별로 묶기
  const groups = new Map(); let loose = 0;
  const stageOf = new Map();   // 파일 → 단계 폴더 번호(자동 인식일 때만)
  const hintOf = new Map();    // 건 폴더 → 폴더 이름에서 읽은 건축주·지번
  const notCase = new Map();   // 건으로 못 본 폴더 → 파일 수
  const listed = [];
  for (const f of files) {
    const parts = (f.webkitRelativePath || f.name).split('/'); // [고른폴더, ..., 파일]
    if (/^(\.|~\$|Thumbs\.db$|desktop\.ini$)/i.test(parts[parts.length - 1])) continue;
    listed.push([f, parts]);
  }
  if (auto) {
    // 단계 폴더의 바로 위 폴더가 1건. 먼저 건 폴더를 모두 찾고, 그 폴더 바로 아래에 놓인 파일(단계 폴더 밖)도 같은 건에 넣는다.
    const dirsOf = parts => parts.slice(0, -1); // 고른 폴더 자신이 건일 수도 있으므로 맨 위 폴더도 포함
    for (const [f, parts] of listed) { const d = dirsOf(parts), i = d.findIndex((x, k) => k > 0 && stageDirIdx(x) >= 0); if (i < 1) continue;
      const key = d.slice(0, i).join('/'); if (!groups.has(key)) { groups.set(key, []); hintOf.set(key, folderHint(d[i - 1], i >= 2 ? d[i - 2] : '')); }
      groups.get(key).push(f); stageOf.set(f, stageDirIdx(d[i])); }
    for (const [f, parts] of listed) { if (stageOf.has(f)) continue; const d = dirsOf(parts).join('/');
      const key = [...groups.keys()].filter(k => d === k || d.startsWith(k + '/')).sort((a, b) => b.length - a.length)[0];
      if (key) groups.get(key).push(f); else notCase.set(d, (notCase.get(d) || 0) + 1); }
    if (!groups.size) return toast('단계 폴더(사전통지·시정명령1차·시정명령2차·이행강제금 부과 계고·이행강제금 부과·시정완료)를 찾지 못했습니다. 폴더 구조 선택을 바꿔 보세요.', true);
  } else {
    for (const [f, parts] of listed) {
      const dirs = parts.slice(1, -1);
      let key;
      if (depth.value === 'leaf') key = dirs.join('/');
      else { const d = +depth.value; if (dirs.length < d) { loose++; continue; } key = dirs.slice(0, d).join('/'); }
      if (!key) { loose++; continue; }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    if (!groups.size) return toast('건으로 볼 하위 폴더를 찾지 못했습니다. 폴더 구조 선택을 바꿔 보세요.', true);
  }
  if (groups.size > 3000) return toast('한 번에 3,000건(폴더)까지 가져올 수 있습니다. 폴더를 나눠서 가져와 주세요.', true);

  // 2) 문서 읽기
  const prog = progressBox('폴더를 읽는 중입니다');
  const rows = []; let gi = 0, aiFail = 0;
  const have = new Set(S.cases.map(c => norm(auto ? fullAddr(c.address) : c.address)).filter(Boolean));
  const dirPath = f => (f.webkitRelativePath || f.name).split('/').slice(0, -1).join('/');
  const DOC_PREF = ['odt', 'hwpx', 'docx', 'hwp', 'xlsx', 'xlsm', 'txt', 'pdf']; // 같은 이름이면 글자가 잘 읽히는 형식부터
  try {
    for (const [key, fs] of groups) {
      gi++;
      const folder = key.split('/').pop(), names = fs.map(f => f.name);
      const rank = f => (/위반|시정|조사|복명|통지|명령|부과|대장/.test(f.name) ? 0 : 1) * 1e12 + f.size;
      // 같은 폴더의 같은 이름(pdf·odt)은 한 묶음으로 보고 하나만 읽는다
      const units = new Map();
      for (const f of fs.filter(f => DOC_EXT.includes(extOfName(f.name)) && f.size <= 40 * 1048576 && f.size > 0).sort((a, b) => rank(a) - rank(b))) {
        const k = dirPath(f) + '/' + baseOfName(f.name).toLowerCase(); if (!units.has(k)) units.set(k, { files: [], stage: stageOf.has(f) ? stageOf.get(f) : -1 }); units.get(k).files.push(f); }
      let order = [...units.values()];
      if (auto) { // 단계 폴더마다 최소 1개(날짜 이름이 붙은 공문 우선)를 먼저 넣고, 남는 자리를 순위대로 채운다
        const first = []; for (let st = STAGE_DIRS.length - 1; st >= 0; st--) { const u = order.filter(u => u.stage === st).sort((a, b) => (ymdOfName(b.files[0].name) ? 1 : 0) - (ymdOfName(a.files[0].name) ? 1 : 0))[0]; if (u) first.push(u); }
        order = [...first, ...order.filter(u => !first.includes(u))]; }
      order = order.slice(0, Math.max(8, auto ? new Set(order.filter(u => u.stage >= 0).map(u => u.stage)).size : 0));
      const docs = [], unread = [];
      for (const u of order) {
        const tries = [...u.files].sort((a, b) => DOC_PREF.indexOf(extOfName(a.name)) - DOC_PREF.indexOf(extOfName(b.name))); let got = false, why = '';
        for (const f of tries) {
          prog.set(`${gi} / ${groups.size} 폴더 · ${folder}\n${f.name}`);
          try { const fd = new FormData(); fd.append('file', f, f.name); const r = await api('POST', '/api/extract', fd); if (r.ok && r.text.trim()) { docs.push({ name: f.name, text: r.text }); got = true; break; } why = `${f.name}: ${r.note || '내용 없음'}`; }
          catch (e) { why = `${f.name}: ${e.message}`; }
        }
        if (!got) unread.push(why);
      }
      const g = guessCase(folder, names, docs);
      if (useAI.checked && docs.length) {
        prog.set(`${gi} / ${groups.size} 폴더 · ${folder}\n로컬 AI가 읽는 중…`);
        try {
          const r = await api('POST', '/api/ai/extract', { url: ai.url, model: ai.model, text: `폴더 이름: ${folder}\n파일: ${names.slice(0, 30).join(', ')}\n\n` + docs.map(d => `[${d.name}]\n${d.text.slice(0, 5000)}`).join('\n\n') });
          const a = r.fields || {}, str = k => typeof a[k] === 'string' || typeof a[k] === 'number' ? String(a[k]).trim().slice(0, 300) : '';
          for (const k of ['address', 'dong', 'owner', 'ownerAddr', 'phone', 'structure', 'use', 'desc']) if (!g[k] && str(k)) g[k] = str(k); // 규칙으로 못 찾은 칸만 AI가 채운다
          if (!g.area && parseFloat(str('area'))) g.area = parseFloat(str('area'));
          if (!g.receivedDate) g.receivedDate = toDate(str('receivedDate'));
          if (!g.dueDate) g.dueDate = toDate(str('dueDate'));
          if (g.vtype === '기타' && VTYPES.includes(str('vtype'))) g.vtype = str('vtype');
          g.usedAI = true;
        } catch (e) { aiFail++; }
      }
      const row = { key, folder, files: fs, g, docs: docs.length, unread, history: [], stages: [] };
      if (auto) {
        // 폴더 이름의 건축주·지번이 본문 추측보다 우선
        const hint = hintOf.get(key) || {}; if (hint.address) { g.address = hint.address; g.dong = hint.dong || g.dong; } if (hint.owner) g.owner = hint.owner;
        // 단계 폴더별 공문 → 처분 이력. 같은 이름의 pdf/odt는 하나로 합치고, 시행일은 파일 이름 앞의 YYMMDD
        let last = -1;
        for (let st = 0; st < STAGE_DIRS.length; st++) { const inSt = fs.filter(f => stageOf.get(f) === st && f.size > 0); if (!inSt.length) continue; last = st; row.stages.push(STAGE_DIRS[st][1]);
          const byBase = new Map(); for (const f of inSt) { const d = ymdOfName(f.name); if (!d || !['pdf', 'odt', 'hwp', 'hwpx', 'docx'].includes(extOfName(f.name)) || /붙임|첨부/.test(f.name)) continue; const b = baseOfName(f.name); if (!byBase.has(b.toLowerCase())) byBase.set(b.toLowerCase(), { date: d, name: b }); }
          let items = [...byBase.values()].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
          if (!items.length) { const t = Math.min(...inSt.map(f => f.lastModified || Date.now())), d = new Date(t); items = [{ date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, name: `${STAGE_DIRS[st][1]} (시행일 미상 · 파일 수정일)` }]; }
          items.forEach((it, i) => row.history.push({ id: uid(), date: it.date, kind: STAGE_DIRS[st][3], note: it.name + (items.length > 1 && !/\d\s*차/.test(it.name.replace(/시정명령\s*\(?\d\s*차\)?/, '')) ? ` · ${STAGE_DIRS[st][1]} 폴더 ${i + 1}번째` : '') })); }
        if (last >= 0) g.stage = STAGE_DIRS[last][2]; // 파일이 든 단계 폴더 중 가장 나중 단계
        if (row.history.length) g.receivedDate = [...row.history].sort((a, b) => a.date.localeCompare(b.date))[0].date;
      }
      row.big = fs.filter(f => f.size > 30 * 1048576).map(f => f.name);
      row.badExt = fs.filter(f => f.size > 0 && f.size <= 30 * 1048576 && !ATT_EXT.includes(extOfName(f.name))).map(f => f.name);
      row.exist = auto && g.address ? findLedgerCase(g.address, g.dong, g.owner) : null; // 대장에 이미 있는 건이면 새로 만들지 않고 그 건에 합친다
      row.on = !!g.address && (!!row.exist || !have.has(norm(g.address))); row.dup = !row.exist && !!g.address && have.has(norm(g.address));
      rows.push(row);
    }
  } finally { prog.close(); }

  // 3) 확인표
  const tbody = h('tbody'), sum = h('span', { class: 'small muted' });
  const drawSum = () => { sum.textContent = `폴더 ${rows.length}개 중 ${rows.filter(r => r.on && r.g.address.trim()).length}건 등록 예정` + (rows.some(r => r.dup) ? ` · 이미 대장에 같은 지번이 있는 폴더 ${rows.filter(r => r.dup).length}개(기본 제외)` : '') + (aiFail ? ` · 로컬 AI 응답 실패 ${aiFail}건(규칙 기반 결과 사용)` : ''); };
  const cell = (r, k, w, type) => h('td', {}, h('input', { type: type || 'text', value: r.g[k] || '', style: `min-width:${w}px;padding:6px 8px`, 'aria-label': k, oninput: e => { r.g[k] = type === 'number' ? +e.target.value || 0 : e.target.value; if (k === 'address') drawSum(); } }));
  for (const r of rows) tbody.append(h('tr', { style: 'cursor:default' },
    h('td', {}, h('input', { type: 'checkbox', style: 'width:auto', checked: r.on, 'aria-label': r.folder + ' 등록', onchange: e => { r.on = e.target.checked; drawSum(); } })),
    h('td', { style: 'min-width:190px;max-width:260px' }, h('div', { style: 'font-weight:600;overflow-wrap:anywhere' }, auto ? r.key.split('/').slice(1).join(' › ') || r.folder : r.folder), h('div', { class: 'small muted' }, `파일 ${r.files.length}개 · 문서 ${r.docs}개 읽음` + (r.dup ? ' · 대장에 있음' : '') + (r.g.usedAI ? ' · AI' : '')),
      r.exist ? h('div', { class: 'small', style: 'color:var(--pri-ink);font-weight:600;overflow-wrap:anywhere' }, `대장의 기존 건에 합칩니다: ${r.exist.mgmtNo} ${r.exist.address}`) : null,
      auto ? h('div', { class: 'small muted', title: r.history.map(x => `${x.date} ${x.kind} ${x.note}`).join('\n') }, `처분 이력 ${r.history.length}개 · ${r.stages.join(', ')}`) : null,
      r.unread.length ? h('div', { class: 'small', style: 'color:var(--warn)', title: r.unread.join('\n') }, `못 읽은 문서 ${r.unread.length}개`) : null,
      r.big.length ? h('div', { class: 'small', style: 'color:var(--warn);overflow-wrap:anywhere' }, `30MB 초과로 첨부 제외: ${r.big.join(', ')}`) : null,
      auto && r.badExt.length ? h('div', { class: 'small', style: 'color:var(--warn);overflow-wrap:anywhere' }, `첨부할 수 없는 형식: ${r.badExt.join(', ')}`) : null),
    cell(r, 'address', 170), cell(r, 'owner', 80), h('td', {}, sel(VTYPES, r.g.vtype, { style: 'padding:6px 8px;min-width:120px', oninput: e => { r.g.vtype = e.target.value; } })),
    cell(r, 'area', 70, 'number'), cell(r, 'receivedDate', 130, 'date'), h('td', {}, sel(STAGES, r.g.stage, { style: 'padding:6px 8px;min-width:120px', oninput: e => { r.g.stage = e.target.value; } })), cell(r, 'desc', 220)));
  drawSum();
  const go1 = await modal({ title: '읽은 내용 확인', wide: true, body: h('div', { style: 'white-space:normal' }, h('p', { style: 'margin-top:0' }, '자동으로 읽은 값입니다. 틀린 칸은 바로 고치고, 등록하지 않을 폴더는 체크를 푸세요. 지번이 비어 있는 폴더는 등록되지 않습니다. 폴더 안의 사진·문서는 해당 건의 첨부로 함께 들어갑니다.'),
    h('div', { class: 'tablewrap', style: 'max-height:52vh;box-shadow:none;border:1px solid var(--line)' }, h('table', { class: 't', style: 'min-width:1180px' }, h('thead', {}, h('tr', {}, ['', '폴더', '대지위치(지번)', '건축주', '위반유형', '면적(㎡)', '접수(적발)일', '처리단계', '위반내용'].map(x => h('th', { style: 'cursor:default' }, x)))), tbody)), h('div', { style: 'margin-top:10px' }, sum),
    auto && notCase.size ? h('div', { class: 'note warn', id: 'notCase', style: 'margin-top:10px' }, h('b', {}, `건으로 못 본 폴더 ${notCase.size}개`), ' — 단계 폴더가 없어 건으로 만들지 않았습니다.', h('div', { class: 'small', style: 'margin-top:4px;overflow-wrap:anywhere' }, [...notCase].map(([d, n]) => `${d.split('/').slice(1).join(' › ') || d} (파일 ${n}개)`).join(' · '))) : null),
    buttons: [{ label: '취소', value: false }, { label: '등록', cls: 'pri', value: true }] });
  if (!go1) return;
  const todo = rows.filter(r => r.on && String(r.g.address || '').trim());
  if (!todo.length) return toast('등록할 건이 없습니다(지번이 비어 있거나 모두 체크 해제됨).', true);

  // 4) 등록 + 첨부
  const prog2 = progressBox('대장에 등록하는 중입니다');
  let done = 0, att = 0, skipped = 0, merged = 0, same = 0; const errors = [], attErr = [];
  try {
    for (const r of todo) {
      prog2.set(`${done + 1} / ${todo.length}건 · ${r.g.address}`);
      const g = r.g;
      try {
        let c;
        if (r.exist && S.cases.some(x => x.id === r.exist.id)) { // 기존 건: 없는 이력만 보태고, 단계는 더 나중일 때만 바꾼다
          const e = structuredClone(S.cases.find(x => x.id === r.exist.id));
          for (const hi of r.history) if (!e.history.some(x => x.date === hi.date && x.kind === hi.kind)) e.history.push(hi);
          if (STAGES.indexOf(g.stage) > STAGES.indexOf(e.stage) && !CLOSED.includes(e.stage)) e.stage = g.stage;
          if (!e.owner && g.owner) e.owner = g.owner;
          if (!String(e.memo || '').includes(r.key)) e.memo = [e.memo, `폴더 자료 합침: ${r.key}`].filter(Boolean).join('\n');
          c = await saveCase(e); merged++;
        } else {
        c = await saveCase({ ...blankCase(), source: '기타', address: g.address.trim(), dong: g.dong || '', owner: g.owner || '', ownerAddr: g.ownerAddr || '', phone: g.phone || '', vtype: g.vtype, desc: g.desc || '', structure: g.structure || '', use: g.use || '',
          area: +g.area || 0, receivedDate: g.receivedDate || '', dueDate: g.dueDate || '', stage: g.stage, articles: g.articles || [], history: r.history, memo: `폴더에서 가져옴: ${r.key}` });
        }
        done++;
        for (const f of r.files) {
          if (!ATT_EXT.includes(extOfName(f.name)) || f.size > 30 * 1048576 || f.size === 0) { skipped++; continue; }
          if (r.exist && (c.attachments || []).some(x => x.name === f.name && x.size === f.size)) { same++; continue; } // 이미 붙어 있는 파일
          prog2.set(`${done} / ${todo.length}건 · ${g.address}\n첨부: ${f.name}`);
          try { const fd = new FormData(); fd.append('file', f, f.name); if (stageOf.has(f)) fd.append('folder', STAGE_DIRS[stageOf.get(f)][1]); await api('POST', `/api/cases/${c.id}/attachments`, fd); att++; } catch (e) { skipped++; attErr.push(`${f.name}: ${e.message}`); }
        }
      } catch (e) { errors.push(`${r.folder}: ${e.message}`); }
    }
  } finally { prog2.close(); }
  try { await load(); } catch (e) { fail(e); }
  go('ledger');
  await modal({ title: '폴더 가져오기 결과', body: `${done}건을 등록하고 파일 ${att}개를 첨부했습니다.` + (merged ? `\n이 중 ${merged}건은 대장에 이미 있던 건에 합쳤습니다(새로 만든 건 ${done - merged}건).` : '') + (same ? `\n이미 붙어 있어 건너뛴 파일 ${same}개` : '') + (attErr.length ? `\n\n첨부 실패 ${attErr.length}개:\n${attErr.slice(0, 8).join('\n')}` : '') + (skipped ? `\n첨부하지 않은 파일 ${skipped}개 (30MB 초과이거나 첨부할 수 없는 형식)` : '') + (errors.length ? `\n\n등록 실패:\n${errors.slice(0, 10).join('\n')}` : '') + '\n\n자동으로 읽은 값이므로 대장에서 한 번씩 확인해 주세요.', buttons: [{ label: '확인', cls: 'pri', value: true }] });
  if (auto) await mergeDuplicates(true); // 예전에 따로 만들어진 중복 건이 있으면 함께 정리
}

package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// 토지이음에서 개별공시지가 읽기.
// 조회용 브라우저의 토지이음 탭에 주소를 넣어 검색시킨 뒤, 화면에 "개별공시지가 … 원"이 나타날 때까지 기다렸다가 그 글자를 읽는다.
// 사이트의 내부 구조(id·주소 체계)에 기대지 않고 화면에 보이는 글자만 읽으므로, 검색 결과가 여러 개면 사용자가 필지를 고르는 동안 기다린다.

const jsLandScan = `(()=>{const out=[];const scan=d=>{try{const t=d.body?d.body.innerText:'';let i=-1;
while((i=t.indexOf('개별공시지가',i+1))>=0&&out.length<12)out.push(t.slice(i,i+160).replace(/\s+/g,' '));
for(const f of d.querySelectorAll('iframe,frame')){try{f.contentDocument&&scan(f.contentDocument)}catch(e){}}}catch(e){}};
scan(document);return out.join('@@')})()`

// 글자 조각은 "개별공시지가"에서 시작한다. 바로 뒤(30자 안)에 금액이 와야 하며, 사이에 낀 숫자는 "2025년" 같은 연도만 허용한다.
var reLandPrice = regexp.MustCompile(`^개별공시지가(?:[^0-9]|(?:19|20)\d\d\s*년){0,30}?([0-9][0-9,]*)\s*원`)
var reLandYear = regexp.MustCompile(`((?:19|20)\d{2})\s*[/.\-년]\s*(\d{1,2})`)

type landResult struct {
	Price int64  `json:"price"`
	Basis string `json:"basis"` // 기준연월(읽힌 경우)
	Text  string `json:"text"`  // 화면에서 읽은 글자 그대로(확인용)
}

func parseLandPrice(snips string) *landResult {
	for _, s := range strings.Split(snips, "@@") {
		m := reLandPrice.FindStringSubmatch(s)
		if m == nil {
			continue
		}
		n, err := strconv.ParseInt(strings.ReplaceAll(m[1], ",", ""), 10, 64)
		if err != nil || n < 10 || n > 1_000_000_000 { // 연도 같은 숫자나 비정상 값은 버린다
			continue
		}
		r := &landResult{Price: n}
		end := strings.Index(s, m[0]) + len(m[0])
		tail := s[end:]
		if rs := []rune(tail); len(rs) > 30 {
			tail = string(rs[:30])
		}
		if y := reLandYear.FindStringSubmatch(tail); y != nil {
			r.Basis = y[1] + "년 " + y[2] + "월"
		}
		r.Text = strings.TrimSpace(s[:end] + tail)
		if rs := []rune(r.Text); len(rs) > 90 {
			r.Text = string(rs[:90])
		}
		return r
	}
	return nil
}

func evalString(c *cdpConn, js string) string {
	res, err := c.call("Runtime.evaluate", map[string]any{"expression": js, "returnByValue": true})
	if err != nil {
		return ""
	}
	var out struct {
		Result struct {
			Value any `json:"value"`
		} `json:"result"`
	}
	json.Unmarshal(res, &out)
	s, _ := out.Result.Value.(string)
	return s
}

// landSearch: 토지이음 탭이 다 열리면 주소 입력칸을 찾아 주소를 넣고 Enter 를 누른다.
func (l *Lookup) landSearch(addr, selector string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	id, ok := l.tabs["eum"]
	if !ok {
		return errors.New("토지이음 탭을 찾을 수 없습니다")
	}
	c, err := l.dial(id)
	if err != nil {
		return err
	}
	defer c.close()
	sel, _ := json.Marshal(selector)
	val, _ := json.Marshal(addr)
	js := `(()=>{if(document.readyState!=='complete')return 'wait';const v=` + string(val) + `,s=` + string(sel) + `;let e=s?document.querySelector(s):null;
if(!e){const c=[...document.querySelectorAll('input[type=text],input[type=search],input:not([type])')].filter(x=>x.offsetParent!==null&&!x.disabled&&!x.readOnly);
e=c.find(x=>/주소|지번|addr|juso|keyword|search/i.test((x.placeholder||'')+(x.title||'')+(x.id||'')+(x.name||'')))||c[0];}
if(!e)return 'noinput';e.focus();const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value');
if(d&&d.set)d.set.call(e,v);else e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`
	state := "wait"
	for i := 0; i < 24 && state == "wait"; i++ {
		time.Sleep(500 * time.Millisecond)
		state = evalString(c, js)
	}
	if state != "ok" {
		return errors.New("토지이음 화면에서 주소 입력칸을 찾지 못했습니다. 열린 창에서 직접 검색해 주세요")
	}
	for _, t := range []string{"rawKeyDown", "char", "keyUp"} {
		p := map[string]any{"type": t, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13}
		if t == "char" {
			p["text"] = "\r"
		}
		c.call("Input.dispatchKeyEvent", p)
	}
	return nil
}

// landScan: 조회용 브라우저의 모든 탭에서 개별공시지가 글자를 찾는다(검색 결과가 새 탭으로 열려도 읽힌다).
func (l *Lookup) landScan() *landResult {
	l.mu.Lock()
	defer l.mu.Unlock()
	pg, err := l.pages()
	if err != nil {
		return nil
	}
	for id := range pg {
		c, err := l.dial(id)
		if err != nil {
			continue
		}
		s := evalString(c, jsLandScan)
		c.close()
		if r := parseLandPrice(s); r != nil {
			return r
		}
	}
	return nil
}

func (s *Server) landPrice(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL      string `json:"url"`
		Addr     string `json:"addr"`
		Selector string `json:"selector"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	in.Addr = strings.TrimSpace(in.Addr)
	if in.Addr == "" || !validURL(in.URL) {
		fail(w, 400, "주소 또는 토지이음 주소(설정)가 올바르지 않습니다")
		return
	}
	// 지난번에 본 필지의 값이 읽히지 않도록 토지이음 탭을 첫 화면으로 다시 연다.
	// 지번을 필지고유번호로 바꿀 수 있으면 그 필지 화면을 바로 연다(검색칸 입력이 필요 없다).
	openURL, direct := in.URL, false
	if p, err := resolvePNU(in.Addr); err == nil {
		if u := eumParcelURL(in.URL, p.PNU); u != "" {
			openURL, direct = u, true
		}
	}
	remote, err := s.lookup.Open([]siteReq{{Key: "eum", URL: openURL, Navigate: true}})
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	if !remote {
		fail(w, 409, "Edge·Chrome 을 찾지 못해 자동으로 읽을 수 없습니다. 열린 토지이음 창에서 확인한 값을 직접 입력해 주세요")
		return
	}
	time.Sleep(700 * time.Millisecond)
	var searchErr error
	if !direct {
		searchErr = s.lookup.landSearch(in.Addr, in.Selector)
	}
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-r.Context().Done():
			return
		case <-time.After(time.Second):
		}
		if res := s.lookup.landScan(); res != nil {
			writeJSON(w, 200, res)
			return
		}
	}
	msg := "1분 안에 개별공시지가를 읽지 못했습니다. 토지이음 창에서 해당 필지 화면을 연 뒤 다시 눌러 주세요"
	if searchErr != nil {
		msg = searchErr.Error()
	}
	fail(w, 504, msg)
}

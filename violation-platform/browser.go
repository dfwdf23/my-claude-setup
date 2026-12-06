package main

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// findBrowser: Edge(윈도우 기본 탑재) 우선, 없으면 Chrome.
func findBrowser() string {
	if p := os.Getenv("VBX_BROWSER"); p != "" {
		return p
	}
	var cands []string
	if runtime.GOOS == "windows" {
		for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LocalAppData")} {
			if base != "" {
				cands = append(cands, filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`))
			}
		}
		for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LocalAppData")} {
			if base != "" {
				cands = append(cands, filepath.Join(base, `Google\Chrome\Application\chrome.exe`))
			}
		}
	} else {
		for _, n := range []string{"microsoft-edge", "google-chrome", "chromium", "chromium-browser"} {
			if p, err := exec.LookPath(n); err == nil {
				cands = append(cands, p)
			}
		}
		cands = append(cands, "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
	}
	for _, c := range cands {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func extraArgs() []string {
	return strings.Fields(os.Getenv("VBX_BROWSER_ARGS"))
}

func start(path string, args ...string) error {
	cmd := exec.Command(path, args...)
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

// openDefault: 기본 브라우저로 열기(콘솔 창 없이).
func openDefault(u string) error {
	switch runtime.GOOS {
	case "windows":
		return start("rundll32", "url.dll,FileProtocolHandler", u)
	case "darwin":
		return start("open", u)
	}
	return start("xdg-open", u)
}

// openAppWindow: 주소창 없는 전용 창(앱 모드)으로 화면을 띄운다.
func openAppWindow(dataDir, u string) error {
	if os.Getenv("VBX_NO_BROWSER") != "" {
		return nil
	}
	b := findBrowser()
	if b == "" {
		return openDefault(u)
	}
	args := append([]string{
		"--app=" + u,
		"--user-data-dir=" + filepath.Join(dataDir, "browser-app"),
		"--no-first-run", "--no-default-browser-check", "--window-size=1500,940",
	}, extraArgs()...)
	return start(b, args...)
}

// ---- 민원 조회 창(리모트 컨트롤) ----
// 전용 프로필의 브라우저를 DevTools 프로토콜(로컬 전용 포트)로 제어해
// 여러 사이트를 한 창의 탭으로 묶어 열고, 선택한 탭에 지번을 대신 입력한다.

type Lookup struct {
	mu      sync.Mutex
	dataDir string
	port    int
	tabs    map[string]string // 사이트 키 → 탭 ID
}

func (l *Lookup) profile() string { return filepath.Join(l.dataDir, "browser-lookup") }

type target struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	URL  string `json:"url"`
}

var cdpHTTP = &http.Client{Timeout: 5 * time.Second}

func (l *Lookup) httpDo(method, path string, out any) error {
	if l.port == 0 {
		return errors.New("조회 창이 열려 있지 않습니다")
	}
	req, _ := http.NewRequest(method, "http://127.0.0.1:"+strconv.Itoa(l.port)+path, nil)
	res, err := cdpHTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("브라우저 응답 오류 %d", res.StatusCode)
	}
	if out != nil {
		return json.NewDecoder(res.Body).Decode(out)
	}
	io.Copy(io.Discard, res.Body)
	return nil
}

func (l *Lookup) pages() (map[string]bool, error) {
	var ts []target
	if err := l.httpDo("GET", "/json/list", &ts); err != nil {
		return nil, err
	}
	m := map[string]bool{}
	for _, t := range ts {
		if t.Type == "page" {
			m[t.ID] = true
		}
	}
	return m, nil
}

func (l *Lookup) newTab(u string) (string, error) {
	var t target
	if err := l.httpDo("PUT", "/json/new?"+url.PathEscape(u), &t); err != nil {
		return "", err
	}
	return t.ID, nil
}

func (l *Lookup) readPort() int {
	b, err := os.ReadFile(filepath.Join(l.profile(), "DevToolsActivePort"))
	if err != nil {
		return 0
	}
	p, _ := strconv.Atoi(strings.TrimSpace(strings.SplitN(string(b), "\n", 2)[0]))
	return p
}

func (l *Lookup) adopt() {
	if p := l.readPort(); p > 0 {
		l.port = p
		if _, err := l.pages(); err != nil {
			l.port = 0
		}
	}
}

func (l *Lookup) launch(first string) (string, error) {
	b := findBrowser()
	if b == "" {
		return "", errNoBrowser
	}
	portFile := filepath.Join(l.profile(), "DevToolsActivePort")
	os.Remove(portFile)
	args := append([]string{
		"--user-data-dir=" + l.profile(),
		"--remote-debugging-port=0",
		"--no-first-run", "--no-default-browser-check", "--new-window",
		"--window-size=1500,940",
	}, extraArgs()...)
	if err := start(b, append(args, first)...); err != nil {
		return "", err
	}
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		time.Sleep(200 * time.Millisecond)
		if p := l.readPort(); p > 0 {
			l.port = p
			var ts []target
			if err := l.httpDo("GET", "/json/list", &ts); err != nil {
				continue
			}
			// 첫 실행 안내 탭 등이 함께 떠도 우리가 연 주소의 탭을 고른다.
			any := ""
			for _, t := range ts {
				if t.Type != "page" {
					continue
				}
				if strings.HasPrefix(t.URL, first) {
					return t.ID, nil
				}
				any = t.ID
			}
			if any != "" && time.Until(deadline) < 17*time.Second {
				return any, nil
			}
		}
	}
	l.port = 0
	return "", errors.New("조회용 브라우저를 시작하지 못했습니다")
}

// Open: 사이트들을 한 창의 탭으로 연다. 이미 열려 있으면 로그인 상태를 지키기 위해
// 주소에 지번이 들어가는 사이트(Navigate)만 새 주소로 이동시킨다.
func (l *Lookup) Open(sites []siteReq) (bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if findBrowser() == "" {
		for _, s := range sites {
			if err := openDefault(s.URL); err != nil {
				return false, err
			}
		}
		return false, nil
	}
	fresh := false
	if l.port == 0 {
		l.adopt() // 지난 실행이 비정상 종료돼 조회 브라우저만 남아 있는 경우
	}
	pg, err := l.pages()
	if err != nil || len(pg) == 0 {
		fresh = true
		l.tabs = map[string]string{}
		id, err := l.launch(sites[0].URL)
		if err != nil {
			return false, err
		}
		l.tabs[sites[0].Key] = id
		pg = map[string]bool{id: true}
	}
	for i, s := range sites {
		id, ok := l.tabs[s.Key]
		if ok && pg[id] {
			if s.Navigate && !(fresh && i == 0) {
				if c, err := l.dial(id); err == nil {
					c.call("Page.navigate", map[string]any{"url": s.URL})
					c.close()
				}
			}
			continue
		}
		id, err := l.newTab(s.URL)
		if err != nil {
			return true, fmt.Errorf("탭을 열지 못했습니다: %w", err)
		}
		l.tabs[s.Key] = id
	}
	l.front(l.tabs[sites[0].Key])
	return true, nil
}

func (l *Lookup) front(id string) {
	l.httpDo("GET", "/json/activate/"+id, nil)
	if c, err := l.dial(id); err == nil {
		c.call("Page.bringToFront", nil)
		c.close()
	}
}

// Type: 해당 탭을 앞으로 가져오고 지번을 입력한다.
// selector 가 있으면 그 입력칸을 찾아 채우고, 없으면 현재 커서가 놓인 칸에 입력한다.
func (l *Lookup) Type(key, text, selector string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	id, ok := l.tabs[key]
	pg, err := l.pages()
	if err != nil || !ok || !pg[id] {
		return errors.New("해당 탭이 열려 있지 않습니다. '조회 창 열기'를 먼저 눌러 주세요")
	}
	l.httpDo("GET", "/json/activate/"+id, nil)
	c, err := l.dial(id)
	if err != nil {
		return err
	}
	defer c.close()
	c.call("Page.bringToFront", nil)
	if selector != "" {
		sel, _ := json.Marshal(selector)
		val, _ := json.Marshal(text)
		js := `(()=>{const e=document.querySelector(` + string(sel) + `);if(!e)return false;e.focus();
const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value');
if(d&&d.set)d.set.call(e,` + string(val) + `);else e.value=` + string(val) + `;
e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`
		res, err := c.call("Runtime.evaluate", map[string]any{"expression": js, "returnByValue": true})
		if err == nil && strings.Contains(string(res), `"value":true`) {
			return nil
		}
		// 입력칸을 못 찾으면 커서 위치 입력으로 넘어간다.
	}
	if _, err := c.call("Input.insertText", map[string]any{"text": text}); err != nil {
		return fmt.Errorf("입력 실패: %w", err)
	}
	return nil
}

// Close: 프로그램 종료 시 조회용 브라우저(제어 포트 포함)를 함께 닫는다.
func (l *Lookup) Close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	pg, err := l.pages()
	if err != nil {
		return
	}
	for id := range pg {
		if c, err := l.dial(id); err == nil {
			c.call("Browser.close", nil)
			c.close()
			return
		}
	}
}

// ---- 최소 WebSocket 클라이언트 (DevTools 전용, 외부 라이브러리 없이) ----

type cdpConn struct {
	c  net.Conn
	br *bufio.Reader
	id int
}

func (l *Lookup) dial(targetID string) (*cdpConn, error) {
	addr := "127.0.0.1:" + strconv.Itoa(l.port)
	c, err := net.DialTimeout("tcp", addr, 3*time.Second)
	if err != nil {
		return nil, err
	}
	c.SetDeadline(time.Now().Add(15 * time.Second))
	key := make([]byte, 16)
	rand.Read(key)
	fmt.Fprintf(c, "GET /devtools/page/%s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		targetID, addr, base64.StdEncoding.EncodeToString(key))
	br := bufio.NewReader(c)
	status, err := br.ReadString('\n')
	if err != nil || !strings.Contains(status, " 101 ") {
		c.Close()
		return nil, errors.New("브라우저 제어 연결 실패")
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			c.Close()
			return nil, err
		}
		if line == "\r\n" {
			break
		}
	}
	return &cdpConn{c: c, br: br}, nil
}

func (c *cdpConn) close() { c.c.Close() }

func (c *cdpConn) writeText(p []byte) error {
	hdr := []byte{0x81}
	n := len(p)
	switch {
	case n < 126:
		hdr = append(hdr, 0x80|byte(n))
	case n < 65536:
		hdr = append(hdr, 0x80|126, byte(n>>8), byte(n))
	default:
		hdr = append(hdr, 0x80|127)
		hdr = binary.BigEndian.AppendUint64(hdr, uint64(n))
	}
	mask := make([]byte, 4)
	rand.Read(mask)
	hdr = append(hdr, mask...)
	out := make([]byte, n)
	for i := range p {
		out[i] = p[i] ^ mask[i%4]
	}
	_, err := c.c.Write(append(hdr, out...))
	return err
}

func (c *cdpConn) readMsg() ([]byte, error) {
	var msg []byte
	for {
		h := make([]byte, 2)
		if _, err := io.ReadFull(c.br, h); err != nil {
			return nil, err
		}
		fin, op := h[0]&0x80 != 0, h[0]&0x0f
		n := uint64(h[1] & 0x7f)
		switch n {
		case 126:
			b := make([]byte, 2)
			if _, err := io.ReadFull(c.br, b); err != nil {
				return nil, err
			}
			n = uint64(binary.BigEndian.Uint16(b))
		case 127:
			b := make([]byte, 8)
			if _, err := io.ReadFull(c.br, b); err != nil {
				return nil, err
			}
			n = binary.BigEndian.Uint64(b)
		}
		if n > 64<<20 {
			return nil, errors.New("응답이 너무 큽니다")
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(c.br, p); err != nil {
			return nil, err
		}
		switch op {
		case 0x8:
			return nil, io.EOF
		case 0x9, 0xA:
			continue
		}
		msg = append(msg, p...)
		if fin {
			return msg, nil
		}
	}
}

func (c *cdpConn) call(method string, params any) (json.RawMessage, error) {
	c.id++
	req := map[string]any{"id": c.id, "method": method}
	if params != nil {
		req["params"] = params
	}
	b, _ := json.Marshal(req)
	if err := c.writeText(b); err != nil {
		return nil, err
	}
	for {
		m, err := c.readMsg()
		if err != nil {
			return nil, err
		}
		var res struct {
			ID     int             `json:"id"`
			Result json.RawMessage `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(m, &res) != nil || res.ID != c.id {
			continue
		}
		if res.Error != nil {
			return nil, errors.New(res.Error.Message)
		}
		return res.Result, nil
	}
}

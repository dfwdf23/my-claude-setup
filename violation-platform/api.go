package main

import (
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed web
var webFS embed.FS

type Server struct {
	store   *Store
	token   string // 세션 쿠키 값(주소·명령줄에 노출되지 않음)
	secret  string // instance.json 에 기록: 재실행 시 창을 다시 띄워 달라는 요청 확인용
	dataDir string
	tkMu    sync.Mutex
	tickets map[string]time.Time // 일회용 입장권(?t=)
	host    string               // 127.0.0.1:port
	lookup  *Lookup
	quit    chan struct{}

	hbMu    sync.Mutex
	windows map[string]time.Time // 열려 있는 창 → 마지막 신호 시각
	emptyAt time.Time            // 마지막 창이 닫힌 시각
	grace   time.Time            // 이 시각까지는 종료하지 않음(새 창이 뜨는 중)
	seen    bool
}

var allowedExt = map[string]bool{
	"jpg": true, "jpeg": true, "png": true, "gif": true, "webp": true, "bmp": true, "heic": true,
	"pdf": true, "hwp": true, "hwpx": true, "odt": true, "doc": true, "docx": true, "xls": true, "xlsx": true, "txt": true, "zip": true,
}
var inlineExt = map[string]string{"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp", "bmp": "image/bmp"}

const maxAttach = 30 << 20

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// launchURL: 한 번만 쓸 수 있는 입장권이 붙은 주소. 쓰이면 세션 쿠키로 바뀌고 폐기된다.
func (s *Server) launchURL() string {
	t := randHex(24)
	s.tkMu.Lock()
	if s.tickets == nil {
		s.tickets = map[string]time.Time{}
	}
	for k, exp := range s.tickets {
		if time.Now().After(exp) {
			delete(s.tickets, k)
		}
	}
	s.tickets[t] = time.Now().Add(5 * time.Minute)
	s.tkMu.Unlock()
	return "http://" + s.host + "/?t=" + t
}

func (s *Server) useTicket(t string) bool {
	s.tkMu.Lock()
	defer s.tkMu.Unlock()
	exp, ok := s.tickets[t]
	delete(s.tickets, t)
	return ok && time.Now().Before(exp)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, limit int64, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		fail(w, 400, "요청 형식이 올바르지 않습니다")
		return false
	}
	return true
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(webFS, "web")
	static := http.FileServer(http.FS(sub))
	mux.Handle("GET /", static)

	mux.HandleFunc("GET /api/state", s.getState)
	mux.HandleFunc("PUT /api/cases/{id}", s.putCase)
	mux.HandleFunc("DELETE /api/cases/{id}", s.delCase)
	mux.HandleFunc("POST /api/cases/bulk", s.bulkCases)
	mux.HandleFunc("PUT /api/settings", s.putSettings)
	mux.HandleFunc("POST /api/cases/{id}/merge", s.mergeCase)
	mux.HandleFunc("POST /api/cases/{id}/attachments", s.addAttachment)
	mux.HandleFunc("GET /api/cases/{id}/attachments/{aid}", s.getAttachment)
	mux.HandleFunc("GET /api/cases/{id}/attachments/{aid}/tables", s.hwpxTables)
	mux.HandleFunc("GET /api/cases/{id}/attachments/{aid}/img/{name}", s.hwpxImage)
	mux.HandleFunc("DELETE /api/cases/{id}/attachments/{aid}", s.delAttachment)
	mux.HandleFunc("POST /api/export/xlsx", s.exportXLSX)
	mux.HandleFunc("POST /api/import/xlsx", s.importXLSX)
	mux.HandleFunc("POST /api/export/bundle", s.exportBundle)
	mux.HandleFunc("POST /api/import/bundle", s.importBundle)
	mux.HandleFunc("GET /api/backups", s.listBackups)
	mux.HandleFunc("POST /api/backups", s.makeBackup)
	mux.HandleFunc("POST /api/backups/restore", s.restoreBackup)
	mux.HandleFunc("POST /api/lookup/open", s.lookupOpen)
	mux.HandleFunc("POST /api/lookup/type", s.lookupType)
	mux.HandleFunc("POST /api/lookup/landprice", s.landPrice)
	mux.HandleFunc("POST /api/lookup/pnu", s.lookupPNU)
	mux.HandleFunc("POST /api/extract", s.extractText)
	mux.HandleFunc("POST /api/doc/odt", s.docODT)
	mux.HandleFunc("POST /api/ai/status", s.aiStatus)
	mux.HandleFunc("POST /api/ai/extract", s.aiExtract)
	mux.HandleFunc("POST /api/ping", s.ping)
	mux.HandleFunc("POST /api/bye", s.bye)
	return s.guard(mux)
}

// guard: 로컬 전용 접근 통제(Host 검사, 토큰 쿠키, 교차 출처 차단)와 보안 헤더.
func (s *Server) guard(next http.Handler) http.Handler {
	origin := "http://" + s.host
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		if r.Host != s.host {
			http.Error(w, "forbidden", 403)
			return
		}
		if r.Method == "POST" && r.URL.Path == "/api/reopen" {
			// 실행파일을 한 번 더 눌렀을 때: 이미 떠 있는 프로그램이 직접 창을 다시 연다.
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-VBX-Secret")), []byte(s.secret)) != 1 {
				http.Error(w, "forbidden", 403)
				return
			}
			s.holdOpen(90 * time.Second)
			if err := openAppWindow(s.dataDir, s.launchURL()); err != nil {
				http.Error(w, err.Error(), 500)
				return
			}
			w.WriteHeader(204)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/" && r.URL.Query().Get("t") != "" {
			if !s.useTicket(r.URL.Query().Get("t")) {
				http.Error(w, "만료된 주소입니다. 실행파일을 다시 열어 주세요.", 403)
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "vbx", Value: s.token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		ck, err := r.Cookie("vbx")
		if err != nil || subtle.ConstantTimeCompare([]byte(ck.Value), []byte(s.token)) != 1 {
			http.Error(w, "이 화면은 실행파일로 열어야 합니다.", 403)
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			if o := r.Header.Get("Origin"); (o != "" && o != origin) || r.Header.Get("X-VBX") != "1" {
				http.Error(w, "forbidden", 403)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) getState(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	writeJSON(w, 200, map[string]any{
		"cases":    s.store.liveCases(),
		"settings": s.store.db.Settings,
		"dataDir":  s.store.dir,
		"remote":   findBrowser() != "",
	})
}

func (s *Server) putCase(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !reID.MatchString(id) {
		fail(w, 400, "잘못된 식별자")
		return
	}
	var c Case
	if !readJSON(w, r, 4<<20, &c) {
		return
	}
	c.ID = id
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	out := s.store.upsertLocked(&c)
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, out)
}

func (s *Server) delCase(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	if !s.store.deleteLocked(r.PathValue("id")) {
		fail(w, 404, "대상을 찾을 수 없습니다")
		return
	}
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) bulkCases(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Cases []*Case `json:"cases"`
	}
	if !readJSON(w, r, 64<<20, &in) {
		return
	}
	if len(in.Cases) > 20000 {
		fail(w, 400, "한 번에 2만 건까지 가져올 수 있습니다")
		return
	}
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	if _, err := s.store.backupLocked("preimport"); err != nil {
		fail(w, 500, "백업 실패: "+err.Error())
		return
	}
	n := 0
	seq := map[string]int{} // 연도별 다음 번호(건마다 전체를 다시 훑지 않도록)
	for _, c := range in.Cases {
		if c == nil {
			continue
		}
		c.ID = newID()
		if c.MgmtNo == "" {
			year := caseYear(c)
			if _, ok := seq[year]; !ok {
				seq[year] = s.store.maxMgmtNo(year)
			}
			seq[year]++
			c.MgmtNo = fmt.Sprintf("%s-%04d", year, seq[year])
		}
		s.store.upsertLocked(c)
		n++
	}
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"added": n, "cases": s.store.liveCases()})
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if !readJSON(w, r, 2<<20, &raw) {
		return
	}
	var probe map[string]any
	if json.Unmarshal(raw, &probe) != nil {
		fail(w, 400, "설정 형식이 올바르지 않습니다")
		return
	}
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	s.store.db.Settings = raw
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func extOf(name string) string {
	return strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
}

func (s *Server) addAttachment(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	r.Body = http.MaxBytesReader(w, r.Body, maxAttach+1<<20)
	f, hdr, err := r.FormFile("file")
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다 (최대 30MB)")
		return
	}
	defer f.Close()
	ext := extOf(hdr.Filename)
	if !allowedExt[ext] {
		fail(w, 400, "첨부할 수 없는 파일 형식입니다: ."+ext)
		return
	}
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	c := s.store.find(id)
	if c == nil || c.Deleted {
		fail(w, 404, "대상을 찾을 수 없습니다")
		return
	}
	att := Attachment{ID: newID(), AddedAt: nowStamp()}
	if fo := strings.Join(strings.Fields(r.FormValue("folder")), " "); fo != "" && !strings.ContainsAny(fo, "<>\\/") {
		if rs := []rune(fo); len(rs) > 40 {
			fo = string(rs[:40])
		}
		att.Folder = fo
	}
	switch k := r.FormValue("kind"); k {
	case "사진", "위치도", "조사내역", "공문":
		att.Kind = k
	}
	att.File = att.ID + "." + ext
	att.Name = safeAttName(hdr.Filename, att.File)
	p, err := s.store.attPath(id, att.File)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		fail(w, 500, err.Error())
		return
	}
	out, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	att.Size, err = io.Copy(out, f)
	out.Close()
	if err != nil {
		os.Remove(p)
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	c.Attachments = append(c.Attachments, att)
	c.UpdatedAt = nowStamp()
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, c)
}

func (s *Server) findAtt(id, aid string) (*Case, int) {
	c := s.store.find(id)
	if c == nil || c.Deleted {
		return nil, -1
	}
	for i, a := range c.Attachments {
		if a.ID == aid {
			return c, i
		}
	}
	return nil, -1
}

func (s *Server) getAttachment(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	c, i := s.findAtt(r.PathValue("id"), r.PathValue("aid"))
	var att Attachment
	if c != nil {
		att = c.Attachments[i]
	}
	s.store.mu.Unlock()
	if c == nil {
		http.NotFound(w, r)
		return
	}
	p, err := s.store.attPath(c.ID, att.File)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ext := extOf(att.File)
	disp := "attachment"
	ct := "application/octet-stream"
	if t, ok := inlineExt[ext]; ok && r.URL.Query().Get("dl") == "" {
		disp, ct = "inline", t
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disp, map[string]string{"filename": safeAttName(att.Name, att.File)}))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	f, err := os.Open(p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	io.Copy(w, f)
}

func (s *Server) delAttachment(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	c, i := s.findAtt(r.PathValue("id"), r.PathValue("aid"))
	if c == nil {
		fail(w, 404, "첨부를 찾을 수 없습니다")
		return
	}
	if p, err := s.store.attPath(c.ID, c.Attachments[i].File); err == nil {
		os.Remove(p)
	}
	c.Attachments = append(c.Attachments[:i:i], c.Attachments[i+1:]...)
	c.UpdatedAt = nowStamp()
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, c)
}

func (s *Server) listBackups(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	writeJSON(w, 200, s.store.backups())
}

func (s *Server) makeBackup(w http.ResponseWriter, r *http.Request) {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	if _, err := s.store.backupLocked("manual"); err != nil {
		fail(w, 500, "백업 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, s.store.backups())
}

func (s *Server) restoreBackup(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	if err := s.store.restoreLocked(in.Name); err != nil {
		fail(w, 400, "복원 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

type siteReq struct {
	Key      string `json:"key"`
	URL      string `json:"url"`
	Navigate bool   `json:"navigate"`
}

func validURL(u string) bool {
	p, err := url.Parse(u)
	return err == nil && (p.Scheme == "http" || p.Scheme == "https") && p.Host != ""
}

func (s *Server) lookupOpen(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Sites []siteReq `json:"sites"`
	}
	if !readJSON(w, r, 1<<18, &in) {
		return
	}
	if len(in.Sites) == 0 || len(in.Sites) > 12 {
		fail(w, 400, "열 사이트가 없습니다")
		return
	}
	for _, st := range in.Sites {
		if !validURL(st.URL) {
			fail(w, 400, "사이트 주소가 올바르지 않습니다: "+st.URL)
			return
		}
	}
	remote, err := s.lookup.Open(in.Sites)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"remote": remote})
}

func (s *Server) lookupType(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Key      string `json:"key"`
		Text     string `json:"text"`
		Selector string `json:"selector"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	if err := s.lookup.Type(in.Key, in.Text, in.Selector); err != nil {
		fail(w, 409, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---- 수명 관리: 화면이 닫히면 프로그램도 종료 ----

func winID(r *http.Request) string {
	id := r.URL.Query().Get("w")
	if !reID.MatchString(id) {
		id = "default-window"
	}
	return id
}

func (s *Server) ping(w http.ResponseWriter, r *http.Request) {
	s.hbMu.Lock()
	if s.windows == nil {
		s.windows = map[string]time.Time{}
	}
	s.windows[winID(r)] = time.Now()
	s.seen = true
	s.grace = time.Time{} // 창이 떴으니 유예 종료
	s.hbMu.Unlock()
	w.WriteHeader(204)
}

func (s *Server) bye(w http.ResponseWriter, r *http.Request) {
	s.hbMu.Lock()
	delete(s.windows, winID(r))
	if len(s.windows) == 0 {
		s.emptyAt = time.Now()
	}
	s.hbMu.Unlock()
	w.WriteHeader(204)
}

// holdOpen: 새 창을 띄우는 동안에는 종료하지 않는다.
func (s *Server) holdOpen(d time.Duration) {
	s.hbMu.Lock()
	s.grace = time.Now().Add(d)
	s.hbMu.Unlock()
}

// watch: 모든 창이 닫히면 몇 초 뒤 종료한다. 창이 하나라도 살아 있으면 계속 실행한다.
// 인쇄 대화상자·절전 등으로 신호가 잠시 끊겨도 작업을 잃지 않도록 무응답 판정은 길게(45분) 잡는다.
func (s *Server) watch() {
	start, prev, lastBackup := time.Now(), time.Now(), time.Now()
	for range time.Tick(time.Second) {
		now := time.Now()
		resumed := now.Sub(prev) > 10*time.Second // PC가 절전에서 깨어남
		prev = now
		s.hbMu.Lock()
		for id, t := range s.windows {
			if resumed {
				s.windows[id] = now
			} else if now.Sub(t) > 45*time.Minute {
				delete(s.windows, id)
				if len(s.windows) == 0 {
					s.emptyAt = now
				}
			}
		}
		if resumed && s.emptyAt.IsZero() == false {
			s.emptyAt = now
		}
		quit := now.After(s.grace) && ((!s.seen && now.Sub(start) > 5*time.Minute) ||
			(s.seen && len(s.windows) == 0 && now.Sub(s.emptyAt) > 5*time.Second))
		s.hbMu.Unlock()
		if quit {
			close(s.quit)
			return
		}
		if now.Sub(lastBackup) > time.Hour { // 오래 켜 둔 PC를 위한 주기 백업(변경이 있을 때만 생김)
			lastBackup = now
			s.store.mu.Lock()
			if _, err := s.store.backupLocked(""); err != nil {
				log.Println("주기 백업 실패:", err)
			}
			s.store.mu.Unlock()
		}
	}
}

var errNoBrowser = errors.New("Edge 또는 Chrome 을 찾지 못했습니다")

func attachmentName(prefix, ext string) string {
	return fmt.Sprintf("%s_%s.%s", prefix, time.Now().Format("20060102_1504"), ext)
}

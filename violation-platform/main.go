// 위반건축물 통합관리 — 실행파일 하나로 동작하는 로컬 프로그램.
// 자기 PC(127.0.0.1)에서만 접속되는 내장 서버를 띄우고 Edge 전용 창으로 화면을 연다.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const appName = "위반건축물 통합관리"

type instance struct {
	Port   int    `json:"port"`
	Secret string `json:"secret"`
}

// dataDir: 기본은 사용자 계정 전용 폴더(%LOCALAPPDATA%) — 다른 계정이 읽을 수 없다.
// 실행파일 옆에 "위반건축물_자료" 폴더를 직접 만들어 두면 그 폴더를 쓴다(휴대용).
func dataDir() string {
	const name = "위반건축물_자료"
	if d := os.Getenv("VBX_DATA"); d != "" {
		return d
	}
	if exe, err := os.Executable(); err == nil {
		d := filepath.Join(filepath.Dir(exe), name)
		if st, err := os.Stat(d); err == nil && st.IsDir() {
			return d
		}
	}
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return filepath.Join(d, name)
	}
	base, err := os.UserConfigDir()
	if err != nil {
		base = os.TempDir()
	}
	return filepath.Join(base, name)
}

func die(err error) {
	log.Println("오류:", err)
	alert(appName, err.Error())
	os.Exit(1)
}

func main() {
	dir := dataDir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		die(fmt.Errorf("자료 폴더를 만들 수 없습니다: %w", err))
	}
	if lf, err := os.OpenFile(filepath.Join(dir, "app.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600); err == nil {
		log.SetOutput(lf)
	}
	instFile := filepath.Join(dir, "instance.json")

	// 먼저 포트를 열고 instance.json 을 "독점 생성"해 실행 잠금으로 쓴다.
	// 이미 있으면: 떠 있는 프로그램에 창을 다시 열어 달라고 요청하고 끝낸다(자료 동시 수정 방지).
	// 응답이 없으면 지난 실행이 비정상 종료된 흔적이므로 지우고 다시 시도한다.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		die(fmt.Errorf("내부 서버를 시작할 수 없습니다: %w", err))
	}
	port := ln.Addr().(*net.TCPAddr).Port
	srv := &Server{
		token:   randHex(24),
		secret:  randHex(24),
		dataDir: dir,
		host:    fmt.Sprintf("127.0.0.1:%d", port),
		lookup:  &Lookup{dataDir: dir, tabs: map[string]string{}},
		quit:    make(chan struct{}),
	}
	ib, _ := json.Marshal(instance{Port: port, Secret: srv.secret})
	locked := false
	for try := 0; try < 8 && !locked; try++ {
		f, err := os.OpenFile(instFile, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			f.Write(ib)
			f.Close()
			locked = true
			break
		}
		if askReopen(instFile) {
			return
		}
		if try >= 2 { // 여러 번 물어도 답이 없으면 죽은 실행의 흔적
			os.Remove(instFile)
		}
		time.Sleep(400 * time.Millisecond)
	}
	if !locked {
		die(fmt.Errorf("이미 실행 중인 프로그램과 연결할 수 없습니다. 잠시 뒤 다시 실행해 주세요"))
	}
	defer os.Remove(instFile)

	store, err := openStore(dir)
	if err != nil {
		os.Remove(instFile)
		die(err)
	}
	store.mu.Lock()
	if _, err := store.backupLocked(""); err != nil {
		log.Println("자동 백업 실패:", err)
	}
	store.mu.Unlock()
	srv.store = store

	hs := &http.Server{Handler: srv.handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := hs.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Println("서버 오류:", err)
		}
	}()
	if os.Getenv("VBX_NO_BROWSER") != "" {
		fmt.Println(srv.launchURL()) // 시험용: 입장권 두 장
		fmt.Println(srv.launchURL())
	}
	if err := openAppWindow(dir, srv.launchURL()); err != nil {
		die(fmt.Errorf("화면을 열 수 없습니다(Edge 또는 Chrome 필요): %w", err))
	}
	go srv.watch()
	<-srv.quit
	srv.lookup.Close()
	hs.Close()
}

// askReopen: 떠 있는 프로그램에 창을 다시 열어 달라고 요청한다. 응답 내용을 믿고 무언가를 여는 일은 없다.
func askReopen(instFile string) bool {
	b, err := os.ReadFile(instFile)
	if err != nil {
		return false
	}
	var in instance
	if json.Unmarshal(b, &in) != nil || in.Port <= 0 || in.Secret == "" {
		return false
	}
	req, _ := http.NewRequest("POST", fmt.Sprintf("http://127.0.0.1:%d/api/reopen", in.Port), nil)
	req.Header.Set("X-VBX-Secret", in.Secret)
	res, err := (&http.Client{Timeout: 4 * time.Second}).Do(req)
	if err != nil {
		return false
	}
	res.Body.Close()
	return res.StatusCode == http.StatusNoContent
}

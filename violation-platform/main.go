// 위반건축물 통합관리 — 실행파일 하나로 동작하는 로컬 프로그램.
// 자기 PC(127.0.0.1)에서만 접속되는 내장 서버를 띄우고 Edge 전용 창으로 화면을 연다.
package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const appName = "위반건축물 통합관리"

type instance struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
}

func dataDir() string {
	if d := os.Getenv("VBX_DATA"); d != "" {
		return d
	}
	exe, err := os.Executable()
	if err == nil {
		d := filepath.Join(filepath.Dir(exe), "위반건축물_자료")
		if os.MkdirAll(d, 0o700) == nil {
			probe := filepath.Join(d, ".write-test")
			if os.WriteFile(probe, nil, 0o600) == nil {
				os.Remove(probe)
				return d
			}
		}
	}
	base, err := os.UserConfigDir()
	if err != nil {
		base = os.TempDir()
	}
	return filepath.Join(base, "위반건축물_자료")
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

	// 이미 실행 중이면 창만 다시 띄우고 끝낸다(자료 파일 동시 수정 방지).
	if b, err := os.ReadFile(instFile); err == nil {
		var in instance
		if json.Unmarshal(b, &in) == nil && in.Port > 0 {
			base := fmt.Sprintf("http://127.0.0.1:%d", in.Port)
			c := &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
			if res, err := c.Get(base + "/?t=" + in.Token); err == nil {
				res.Body.Close()
				if res.StatusCode == http.StatusSeeOther && strings.Contains(res.Header.Get("Set-Cookie"), "vbx=") {
					openAppWindow(dir, base+"/?t="+in.Token)
					return
				}
			}
		}
	}

	store, err := openStore(dir)
	if err != nil {
		die(err)
	}
	store.mu.Lock()
	if _, err := store.backupLocked(""); err != nil {
		log.Println("자동 백업 실패:", err)
	}
	store.mu.Unlock()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		die(fmt.Errorf("내부 서버를 시작할 수 없습니다: %w", err))
	}
	port := ln.Addr().(*net.TCPAddr).Port
	tb := make([]byte, 24)
	if _, err := rand.Read(tb); err != nil {
		die(err)
	}
	srv := &Server{
		store:  store,
		token:  hex.EncodeToString(tb),
		host:   fmt.Sprintf("127.0.0.1:%d", port),
		lookup: &Lookup{dataDir: dir, tabs: map[string]string{}},
		quit:   make(chan struct{}),
	}
	ib, _ := json.Marshal(instance{Port: port, Token: srv.token})
	if err := os.WriteFile(instFile, ib, 0o600); err != nil {
		log.Println("instance 기록 실패:", err)
	}
	defer os.Remove(instFile)

	hs := &http.Server{Handler: srv.handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := hs.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Println("서버 오류:", err)
		}
	}()
	u := fmt.Sprintf("http://%s/?t=%s", srv.host, srv.token)
	if os.Getenv("VBX_NO_BROWSER") != "" {
		fmt.Println(u)
	}
	if err := openAppWindow(dir, u); err != nil {
		die(fmt.Errorf("화면을 열 수 없습니다(Edge 또는 Chrome 필요): %w", err))
	}
	go srv.watch()
	<-srv.quit
	srv.lookup.Close()
	hs.Close()
}

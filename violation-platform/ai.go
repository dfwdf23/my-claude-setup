package main

// 로컬 AI(선택 기능): 이 PC에서 돌아가는 Ollama 에만 연결한다.
// 주소가 내 컴퓨터(127.0.0.1/localhost)가 아니면 요청 자체를 거부하므로 문서 내용이 밖으로 나가지 않는다.

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// 프록시 설정을 무시하고 직접 연결한다(로컬 주소가 사내 프록시로 새지 않게).
var aiClient = &http.Client{Timeout: 180 * time.Second, Transport: &http.Transport{Proxy: nil},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func localAIBase(raw string) (string, error) {
	if raw == "" {
		raw = "http://127.0.0.1:11434"
	}
	u, err := url.Parse(strings.TrimRight(raw, "/"))
	if err != nil || u.Scheme != "http" || u.Host == "" {
		return "", errors.New("AI 주소 형식이 올바르지 않습니다")
	}
	h := u.Hostname()
	if ip := net.ParseIP(h); !(h == "localhost" || (ip != nil && ip.IsLoopback())) {
		return "", errors.New("로컬 AI는 이 컴퓨터(127.0.0.1) 주소만 쓸 수 있습니다. 외부 주소는 허용하지 않습니다")
	}
	if h == "localhost" { // 이름 풀이를 거치지 않도록 고정
		u.Host = net.JoinHostPort("127.0.0.1", u.Port())
		if u.Port() == "" {
			u.Host = "127.0.0.1"
		}
	}
	return u.Scheme + "://" + u.Host, nil
}

func (s *Server) aiStatus(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL string `json:"url"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	base, err := localAIBase(in.URL)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	c := *aiClient
	c.Timeout = 4 * time.Second
	res, err := c.Get(base + "/api/tags")
	if err != nil {
		writeJSON(w, 200, map[string]any{"ok": false, "models": []string{}})
		return
	}
	defer res.Body.Close()
	var tags struct {
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&tags)
	names := []string{}
	for _, m := range tags.Models {
		names = append(names, m.Name)
	}
	writeJSON(w, 200, map[string]any{"ok": res.StatusCode == 200, "models": names})
}

const aiPrompt = `다음은 위반건축물 한 건에 관한 폴더 이름과 문서 내용이다. 내용에서 확인되는 사실만 뽑아 JSON 하나로 답하라. 모르면 빈 문자열로 둔다. 추측하지 않는다.
키: address(대지위치 지번), dong(행정동), owner(건축주 성명), ownerAddr(건축주 주소), phone(연락처), vtype(무단증축|무단신축|무단용도변경|무단대수선|가설건축물|기타 중 하나), desc(위반내용 한두 문장), structure(구조), use(용도), area(위반면적 숫자, ㎡), receivedDate(적발 또는 접수일 YYYY-MM-DD), dueDate(시정기한 YYYY-MM-DD).

`

func (s *Server) aiExtract(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL   string `json:"url"`
		Model string `json:"model"`
		Text  string `json:"text"`
	}
	if !readJSON(w, r, 1<<20, &in) {
		return
	}
	base, err := localAIBase(in.URL)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if in.Model == "" {
		fail(w, 400, "AI 모델 이름을 설정해 주세요")
		return
	}
	if rs := []rune(in.Text); len(rs) > 12000 {
		in.Text = string(rs[:12000])
	}
	body, _ := json.Marshal(map[string]any{"model": in.Model, "prompt": aiPrompt + in.Text, "format": "json", "stream": false, "options": map[string]any{"temperature": 0}})
	res, err := aiClient.Post(base+"/api/generate", "application/json", bytes.NewReader(body))
	if err != nil {
		fail(w, 502, "로컬 AI에 연결하지 못했습니다. Ollama가 켜져 있는지 확인해 주세요")
		return
	}
	defer res.Body.Close()
	var out struct {
		Response string `json:"response"`
		Error    string `json:"error"`
	}
	json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&out)
	if res.StatusCode != 200 || out.Response == "" {
		fail(w, 502, "로컬 AI가 답하지 못했습니다: "+out.Error)
		return
	}
	var fields map[string]any
	if json.Unmarshal([]byte(out.Response), &fields) != nil {
		fail(w, 502, "로컬 AI의 답을 해석하지 못했습니다")
		return
	}
	writeJSON(w, 200, map[string]any{"fields": fields})
}

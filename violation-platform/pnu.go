package main

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
)

// 지번 주소 → 필지고유번호(PNU, 19자리) = 법정동코드(10) + 대지구분(1: 일반, 2: 산) + 본번(4) + 부번(4).
// 토지이음은 PNU 를 주소에 넣으면 그 필지 화면이 바로 열리므로, 사이트의 검색칸을 건드리지 않고 조회할 수 있다.
//
// bdong.tsv.gz: 전국 법정동코드 표(2022-09 기준, 폐지된 코드 제외). 그 뒤 바뀐 시도 코드는 아래에서 보정한다.
//
//go:embed bdong.tsv.gz
var bdongGz []byte

type bdong struct {
	code  string
	parts []string // 시도, 시군구(여러 낱말 가능), 읍면동, 리
	last  string   // 가장 작은 단위 이름(리 또는 읍면동)
}

var (
	bdongOnce sync.Once
	bdongAll  []bdong
)

// 2022-09 이후 바뀐 코드: 강원특별자치도(42→51), 전북특별자치도(45→52), 군위군의 대구 편입(47720→27720)
func currentCode(c string) string {
	switch {
	case strings.HasPrefix(c, "42"):
		return "51" + c[2:]
	case strings.HasPrefix(c, "45"):
		return "52" + c[2:]
	case strings.HasPrefix(c, "47720"):
		return "27720" + c[5:]
	}
	return c
}

func loadBdong() {
	zr, err := gzip.NewReader(bytes.NewReader(bdongGz))
	if err != nil {
		return
	}
	data, _ := io.ReadAll(zr)
	for _, line := range strings.Split(string(data), "\n") {
		f := strings.Split(line, "\t")
		if len(f) != 5 {
			continue
		}
		b := bdong{code: currentCode(f[0])}
		for _, p := range f[1:] {
			for _, w := range strings.Fields(p) {
				b.parts = append(b.parts, w)
				b.last = w
			}
		}
		bdongAll = append(bdongAll, b)
	}
}

var reLot = regexp.MustCompile(`^(산)?(\d{1,4})(?:-(\d{1,4}))?(?:번지)?`)
var reSido = regexp.MustCompile(`(특별시|광역시|특별자치시|특별자치도|도)$`)

type pnuResult struct {
	PNU  string `json:"pnu"`
	Name string `json:"name"` // 찾은 법정동 이름(확인용)
	Lot  string `json:"lot"`
}

func resolvePNU(addr string) (*pnuResult, error) {
	bdongOnce.Do(loadBdong)
	toks := strings.Fields(strings.NewReplacer(",", " ", "(", " ", ")", " ").Replace(addr))
	var admin []string
	var lot []string
	for i, t := range toks {
		if t == "산" && i+1 < len(toks) { // "산 12-3" 처럼 띄어 쓴 경우
			if m := reLot.FindStringSubmatch("산" + toks[i+1]); m != nil {
				lot = m
				break
			}
		}
		if m := reLot.FindStringSubmatch(t); m != nil {
			lot = m
			break
		}
		admin = append(admin, t)
	}
	if lot == nil || len(admin) == 0 {
		return nil, errors.New("주소에서 지번(예: ○○리 123-4)을 찾지 못했습니다")
	}
	last := admin[len(admin)-1]
	var hits []bdong
	for _, b := range bdongAll {
		if b.last != last {
			continue
		}
		ok := true
		for _, t := range admin[:len(admin)-1] {
			if reSido.MatchString(t) { // 시도 이름은 표기가 여러 가지(전북·전라북도·전북특별자치도)라 비교하지 않는다
				continue
			}
			found := false
			for _, p := range b.parts {
				if p == t {
					found = true
					break
				}
			}
			if !found {
				ok = false
				break
			}
		}
		if ok {
			hits = append(hits, b)
		}
	}
	if len(hits) == 0 {
		return nil, fmt.Errorf("법정동 “%s”을(를) 찾지 못했습니다. 읍·면·동·리 이름을 확인해 주세요", strings.Join(admin, " "))
	}
	if len(hits) > 1 {
		var names []string
		for i, b := range hits {
			if i == 4 {
				names = append(names, "…")
				break
			}
			names = append(names, strings.Join(b.parts, " "))
		}
		return nil, fmt.Errorf("같은 이름의 법정동이 %d곳 있습니다(%s). 시·군·구와 읍·면까지 적어 주세요", len(hits), strings.Join(names, ", "))
	}
	kind := "1"
	if lot[1] != "" {
		kind = "2"
	}
	sub := lot[3]
	if sub == "" {
		sub = "0"
	}
	name := lot[1] + lot[2]
	if lot[3] != "" {
		name += "-" + lot[3]
	}
	return &pnuResult{PNU: fmt.Sprintf("%s%s%04s%04s", hits[0].code, kind, lot[2], sub), Name: strings.Join(hits[0].parts[1:], " "), Lot: name}, nil
}

// eumParcelURL: 설정에 적힌 토지이음 주소와 같은 사이트의, 해당 필지 화면 주소
func eumParcelURL(siteURL, pnu string) string {
	u, err := url.Parse(siteURL)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + "/web/ar/lu/luLandDet.jsp?pnu=" + pnu + "&mode=search&isNoScr=script&selGbn=umd"
}

func (s *Server) lookupPNU(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Addr string `json:"addr"`
		Site string `json:"site"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	res, err := resolvePNU(in.Addr)
	if err != nil {
		fail(w, 422, err.Error())
		return
	}
	writeJSON(w, 200, map[string]string{"pnu": res.PNU, "name": res.Name, "lot": res.Lot, "url": eumParcelURL(in.Site, res.PNU)})
}

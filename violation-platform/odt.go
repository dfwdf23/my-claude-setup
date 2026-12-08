package main

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"embed"
	"encoding/xml"
	"fmt"
	"hash/crc32"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
)

// 공문 양식(.odt): 실제 기안문에서 바뀌는 자리만 {{키}}로 바꿔 둔 틀이다.
// 머리글·결재란·글자 모양 등 나머지는 원본 그대로이며, 화면에서 보낸 값으로 {{키}}만 채운다.
//
//go:embed tpl/*.odt
var odtTpl embed.FS

var reOdtKey = regexp.MustCompile(`\{\{([^{}]+)\}\}`)

func xmlEsc(s string) string {
	var b bytes.Buffer
	xml.EscapeText(&b, []byte(s))
	return b.String()
}

var reOdtCell = regexp.MustCompile(`(?s)(<table:table-cell\b)(.*?</table:table-cell>)((?:<table:covered-table-cell/>)*)`)

// spanRow: 줄 틀에 세로 합치기를 적용한다. span 0 = 윗칸에 합쳐짐, 2 이상 = 그만큼 아래로 합침.
func spanRow(row string, span []int) string {
	j := -1
	return reOdtCell.ReplaceAllStringFunc(row, func(seg string) string {
		j++
		if j >= len(span) || span[j] == 1 {
			return seg
		}
		m := reOdtCell.FindStringSubmatch(seg)
		if span[j] <= 0 {
			return "<table:covered-table-cell/>" + m[3]
		}
		return m[1] + ` table:number-rows-spanned="` + itoa(span[j]) + `"` + m[2] + m[3]
	})
}

func fillOdt(content string, vals map[string]string, units [][]string, spans [][]int) string {
	fill := func(s string, m map[string]string) string {
		return reOdtKey.ReplaceAllStringFunc(s, func(k string) string { return xmlEsc(m[k[2:len(k)-2]]) })
	}
	if a, b := strings.Index(content, "<!--ROW-->"), strings.Index(content, "<!--/ROW-->"); a >= 0 && b > a {
		row := content[a+len("<!--ROW-->") : b]
		var rows strings.Builder
		for ui, u := range units {
			m := map[string]string{}
			for i, v := range u {
				m["u"+itoa(i)] = v
			}
			one := row
			if len(spans) == len(units) {
				one = spanRow(row, spans[ui])
			}
			rows.WriteString(fill(one, m))
		}
		content = content[:a] + rows.String() + content[b+len("<!--/ROW-->"):]
	}
	return fill(content, vals)
}

func (s *Server) docODT(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Type  string            `json:"type"`
		Name  string            `json:"name"`
		Vals  map[string]string `json:"vals"`
		Units [][]string        `json:"units"`
		Spans [][]int           `json:"spans"`
	}
	if !readJSON(w, r, 1<<20, &in) {
		return
	}
	if in.Type == "urge" { // 2차 이후 시정명령도 시정명령 틀을 쓴다
		in.Type = "order"
	}
	if in.Type != "prior" && in.Type != "order" {
		fail(w, 400, "이 공문 종류는 양식 파일이 없습니다")
		return
	}
	if len(in.Units) > 200 {
		in.Units = in.Units[:200]
	}
	raw, err := odtTpl.ReadFile("tpl/" + in.Type + ".odt")
	if err != nil {
		fail(w, 500, "양식을 읽을 수 없습니다")
		return
	}
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		fail(w, 500, "양식을 읽을 수 없습니다")
		return
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, f := range zr.File { // mimetype 이 맨 앞·무압축이어야 한글/오피스가 문서로 인식한다(틀의 순서를 그대로 따른다)
		rc, err := f.Open()
		if err != nil {
			fail(w, 500, "양식을 읽을 수 없습니다")
			return
		}
		data, _ := io.ReadAll(rc)
		rc.Close()
		if f.Name == "content.xml" {
			if in.Vals == nil {
				in.Vals = map[string]string{}
			}
			// 표를 담은 틀의 높이: 제목 5줄 + 자료 줄 + 합계 1줄(원본은 15줄에 9.992cm)
			in.Vals["표높이"] = fmt.Sprintf("%.3fcm", float64(len(in.Units)+6)*0.6661)
			data = []byte(fillOdt(string(data), in.Vals, in.Units, in.Spans))
		}
		// 크기·CRC를 머리에 미리 적는다(뒤에 붙이는 방식은 오피스 프로그램이 문서로 읽지 못한다).
		fh := &zip.FileHeader{Name: f.Name, Method: f.Method, CRC32: crc32.ChecksumIEEE(data), UncompressedSize64: uint64(len(data))}
		body := data
		if f.Method == zip.Deflate {
			var cb bytes.Buffer
			fl, _ := flate.NewWriter(&cb, flate.DefaultCompression)
			fl.Write(data)
			fl.Close()
			body = cb.Bytes()
		} else {
			fh.Method = zip.Store
		}
		fh.CompressedSize64 = uint64(len(body))
		fw, err := zw.CreateRaw(fh)
		if err != nil {
			fail(w, 500, "파일 생성 실패")
			return
		}
		fw.Write(body)
	}
	zw.Close()
	name := strings.Map(func(c rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, c) || c < 32 {
			return '_'
		}
		return c
	}, in.Name)
	if rs := []rune(name); len(rs) > 80 {
		name = string(rs[:80])
	}
	if strings.TrimSpace(name) == "" {
		name = "공문"
	}
	w.Header().Set("Content-Type", "application/vnd.oasis.opendocument.text")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + ".odt"}))
	w.Write(buf.Bytes())
}

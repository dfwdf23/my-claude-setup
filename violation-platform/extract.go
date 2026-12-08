package main

// 폴더 가져오기용 문서 읽기: 올라온 파일에서 글자만 뽑아 돌려준다(파일은 저장하지 않음).
// 지원: 한글(.hwp, .hwpx), 워드(.docx), 엑셀(.xlsx), PDF(글자가 들어 있는 것), 텍스트.
// 모든 처리는 이 PC 안에서만 이루어진다.

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/ledongthuc/pdf"
	"github.com/richardlehane/mscfb"
	"github.com/xuri/excelize/v2"
	"golang.org/x/text/encoding/korean"
)

const (
	maxExtractFile = 40 << 20
	maxExtractText = 60000 // 파일당 돌려주는 글자 수 상한
	maxInflate     = 64 << 20
)

func clip(s string) string {
	if rs := []rune(s); len(rs) > maxExtractText {
		return string(rs[:maxExtractText])
	}
	return s
}

func (s *Server) extractText(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxExtractFile+1<<20)
	up, hdr, err := r.FormFile("file")
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다 (문서는 40MB까지 읽습니다)")
		return
	}
	defer up.Close()
	data, err := io.ReadAll(io.LimitReader(up, maxExtractFile))
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다")
		return
	}
	text, err := extractDoc(extOf(hdr.Filename), data)
	if err != nil {
		writeJSON(w, 200, map[string]any{"ok": false, "text": "", "note": err.Error()})
		return
	}
	res := map[string]any{"ok": true, "text": clip(text)}
	if extOf(hdr.Filename) == "odt" {
		func() {
			defer func() { recover() }()
			res["tables"], res["merged"] = odtTables(data)
		}()
	}
	writeJSON(w, 200, res)
}

// extractDoc: 조작된 파일이 프로그램을 죽이지 못하도록 패닉을 오류로 바꾼다.
func extractDoc(ext string, data []byte) (text string, err error) {
	defer func() {
		if rec := recover(); rec != nil {
			text, err = "", errors.New("문서 형식을 해석하지 못했습니다")
		}
	}()
	switch ext {
	case "hwp":
		return readHWP(data)
	case "hwpx":
		return readZipXML(data, func(n string) bool { return strings.HasPrefix(n, "Contents/section") && strings.HasSuffix(n, ".xml") }, "p")
	case "odt":
		return readZipXML(data, func(n string) bool { return n == "content.xml" }, "p")
	case "docx":
		return readZipXML(data, func(n string) bool { return n == "word/document.xml" }, "p")
	case "xlsx", "xlsm":
		return readXLSXText(data)
	case "pdf":
		return readPDF(data)
	case "txt", "csv", "md":
		return decodeText(data), nil
	}
	return "", errors.New("글자를 읽을 수 없는 형식입니다")
}

func decodeText(b []byte) string {
	b = bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF})
	if len(b) >= 2 && b[0] == 0xFF && b[1] == 0xFE {
		u := make([]uint16, 0, len(b)/2)
		for i := 2; i+1 < len(b); i += 2 {
			u = append(u, binary.LittleEndian.Uint16(b[i:]))
		}
		return string(utf16.Decode(u))
	}
	if utf8.Valid(b) {
		return string(b)
	}
	if out, err := korean.EUCKR.NewDecoder().Bytes(b); err == nil { // 메모장 ANSI(CP949)
		return string(out)
	}
	return strings.ToValidUTF8(string(b), "")
}

// readZipXML: hwpx·docx 는 zip 안의 XML. 태그는 버리고 글자만 모으되 문단(local name = para)마다 줄을 바꾼다.
func readZipXML(data []byte, want func(string) bool, para string) (string, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", errors.New("문서를 열 수 없습니다(암호가 걸렸거나 손상됨)")
	}
	var names []string
	files := map[string]*zip.File{}
	for _, f := range zr.File {
		if want(f.Name) {
			names = append(names, f.Name)
			files[f.Name] = f
		}
	}
	if len(names) == 0 {
		return "", errors.New("문서 본문을 찾지 못했습니다")
	}
	sort.Strings(names)
	var sb strings.Builder
	for _, n := range names {
		rc, err := files[n].Open()
		if err != nil {
			continue
		}
		dec := xml.NewDecoder(io.LimitReader(rc, maxInflate))
		dec.Strict = false
		for sb.Len() < maxExtractText*4 {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.CharData:
				sb.Write(t)
			case xml.EndElement:
				switch t.Name.Local {
				case para:
					sb.WriteByte('\n')
				case "tc", "cell": // 표의 칸 사이
					sb.WriteByte('\t')
				}
			case xml.StartElement:
				if t.Name.Local == "tab" {
					sb.WriteByte('\t')
				}
			}
		}
		rc.Close()
	}
	return sb.String(), nil
}

func readXLSXText(data []byte) (string, error) {
	f, err := excelize.OpenReader(bytes.NewReader(data), excelize.Options{UnzipSizeLimit: 400 << 20, UnzipXMLSizeLimit: 200 << 20})
	if err != nil {
		return "", errors.New("엑셀을 열 수 없습니다")
	}
	defer f.Close()
	var sb strings.Builder
	for _, sh := range f.GetSheetList() {
		it, err := f.Rows(sh)
		if err != nil {
			continue
		}
		for n := 0; it.Next() && n < 2000 && sb.Len() < maxExtractText*4; n++ {
			cols, _ := it.Columns()
			if len(cols) > 60 {
				cols = cols[:60]
			}
			sb.WriteString(strings.Join(cols, "\t"))
			sb.WriteByte('\n')
		}
		it.Close()
	}
	return sb.String(), nil
}

func readPDF(data []byte) (string, error) {
	rd, err := pdf.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", errors.New("PDF를 열 수 없습니다(암호가 걸렸거나 손상됨)")
	}
	var sb strings.Builder
	for i := 1; i <= rd.NumPage() && i <= 60 && sb.Len() < maxExtractText*4; i++ {
		p := rd.Page(i)
		if p.V.IsNull() {
			continue
		}
		rows, err := p.GetTextByRow()
		if err != nil {
			continue
		}
		for _, row := range rows {
			for _, t := range row.Content {
				sb.WriteString(t.S)
			}
			sb.WriteByte('\n')
		}
	}
	if len(strings.TrimSpace(sb.String())) < 5 {
		return "", errors.New("글자가 없는 PDF입니다(스캔본은 읽지 못합니다)")
	}
	return sb.String(), nil
}

// ---- 한글 5.x (.hwp) ----
// OLE 복합문서 안의 BodyText/Section* 스트림(보통 압축)을 레코드 단위로 읽어 문단 글자(PARA_TEXT)만 모은다.

var reSection = regexp.MustCompile(`^Section(\d+)$`)

func readHWP(data []byte) (string, error) {
	doc, err := mscfb.New(bytes.NewReader(data))
	if err != nil {
		return "", errors.New("한글 문서를 열 수 없습니다(구버전 형식이거나 손상됨)")
	}
	var header []byte
	sections := map[int][]byte{}
	for e, err := doc.Next(); err == nil; e, err = doc.Next() {
		switch {
		case e.Name == "FileHeader" && len(e.Path) == 0:
			header, _ = io.ReadAll(io.LimitReader(e, 4096))
		case len(e.Path) == 1 && e.Path[0] == "BodyText":
			if m := reSection.FindStringSubmatch(e.Name); m != nil {
				var n int
				fmt.Sscanf(m[1], "%d", &n)
				b, _ := io.ReadAll(io.LimitReader(e, maxInflate))
				sections[n] = b
			}
		}
	}
	if len(header) < 40 || !bytes.HasPrefix(header, []byte("HWP Document File")) {
		return "", errors.New("한글 문서가 아닙니다")
	}
	flags := binary.LittleEndian.Uint32(header[36:40])
	if flags&2 != 0 {
		return "", errors.New("암호가 걸린 한글 문서는 읽을 수 없습니다")
	}
	if flags&4 != 0 {
		return "", errors.New("배포용 한글 문서는 읽을 수 없습니다")
	}
	if len(sections) == 0 {
		return "", errors.New("문서 본문을 찾지 못했습니다")
	}
	var idx []int
	for n := range sections {
		idx = append(idx, n)
	}
	sort.Ints(idx)
	var sb strings.Builder
	for _, n := range idx {
		b := sections[n]
		if flags&1 != 0 {
			out, err := io.ReadAll(io.LimitReader(flate.NewReader(bytes.NewReader(b)), maxInflate))
			if err != nil && len(out) == 0 {
				continue
			}
			b = out
		}
		hwpRecords(b, &sb)
	}
	return sb.String(), nil
}

func hwpRecords(b []byte, sb *strings.Builder) {
	for len(b) >= 4 && sb.Len() < maxExtractText*4 {
		h := binary.LittleEndian.Uint32(b)
		tag, size := h&0x3ff, int(h>>20)
		b = b[4:]
		if size == 0xfff {
			if len(b) < 4 {
				return
			}
			size = int(binary.LittleEndian.Uint32(b))
			b = b[4:]
		}
		if size < 0 || size > len(b) {
			return
		}
		if tag == 67 { // HWPTAG_PARA_TEXT
			hwpParaText(b[:size], sb)
			sb.WriteByte('\n')
		}
		b = b[size:]
	}
}

func hwpParaText(b []byte, sb *strings.Builder) {
	var run []uint16
	for i := 0; i+1 < len(b); i += 2 {
		c := binary.LittleEndian.Uint16(b[i:])
		switch {
		case c >= 32:
			run = append(run, c)
		case c == 9: // 탭(8글자 폭의 제어 문자)
			run = append(run, '\t')
			i += 14
		case c == 10:
			run = append(run, '\n')
		case c == 0 || c == 13 || (c >= 24 && c <= 31):
			// 한 글자짜리 제어 문자
		default: // 표·그림 등 8글자 폭의 제어 문자
			i += 14
		}
	}
	sb.WriteString(string(utf16.Decode(run)))
}

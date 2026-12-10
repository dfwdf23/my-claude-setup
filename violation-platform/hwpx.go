package main

import (
	"archive/zip"
	"encoding/xml"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
)

// 한글(.hwpx) 첨부를 표 단위로 보여 주기: "위치도", "위반내역", "현장 사진" 처럼 표마다 제목·그림·설명을 뽑아
// 프로그램 안에서 바로 확인할 수 있게 한다(한글 프로그램을 열지 않아도 됨).

type hwpxCell struct {
	Text    string   `json:"text"`
	Imgs    []string `json:"imgs,omitempty"`
	ColSpan int      `json:"colSpan"`
	RowSpan int      `json:"rowSpan"`
}
type hwpxBlock struct {
	Title string       `json:"title"`
	Rows  [][]hwpxCell `json:"rows"`
}

var reImgID = regexp.MustCompile(`^[A-Za-z0-9_\-]{1,64}$`)

func hwpxBlocks(zr *zip.Reader) []hwpxBlock {
	var out []hwpxBlock
	for _, f := range zr.File {
		if !strings.HasPrefix(f.Name, "Contents/section") || !strings.HasSuffix(f.Name, ".xml") {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			continue
		}
		dec := xml.NewDecoder(io.LimitReader(rc, maxInflate))
		dec.Strict = false
		depth := 0         // 표 안쪽 깊이(표 안의 표는 바깥 칸의 내용으로 합친다)
		var title []string // 표 앞에 나온 글(제목)
		var para strings.Builder
		var cur *hwpxBlock
		var cell *hwpxCell
		inT := false
		for len(out) < 200 {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.StartElement:
				switch t.Name.Local {
				case "tbl":
					depth++
					if depth == 1 {
						if s := strings.TrimSpace(para.String()); s != "" {
							title = append(title, s)
						}
						para.Reset()
						ttl := ""
						if n := len(title); n > 0 {
							ttl = title[n-1]
						}
						cur = &hwpxBlock{Title: ttl}
						title = nil
					}
				case "tr":
					if depth == 1 && cur != nil {
						cur.Rows = append(cur.Rows, nil)
					}
				case "tc":
					if depth == 1 && cur != nil && len(cur.Rows) > 0 {
						cur.Rows[len(cur.Rows)-1] = append(cur.Rows[len(cur.Rows)-1], hwpxCell{ColSpan: 1, RowSpan: 1})
						cell = &cur.Rows[len(cur.Rows)-1][len(cur.Rows[len(cur.Rows)-1])-1]
					}
				case "cellSpan":
					if depth == 1 && cell != nil {
						for _, a := range t.Attr {
							if n, err := strconv.Atoi(a.Value); err == nil && n >= 1 && n < 200 {
								if a.Name.Local == "colSpan" {
									cell.ColSpan = n
								} else if a.Name.Local == "rowSpan" {
									cell.RowSpan = n
								}
							}
						}
					}
				case "img":
					for _, a := range t.Attr {
						if a.Name.Local == "binaryItemIDRef" && reImgID.MatchString(a.Value) && cell != nil && len(cell.Imgs) < 20 {
							cell.Imgs = append(cell.Imgs, a.Value)
						}
					}
				case "t":
					inT = true
				}
			case xml.CharData:
				if !inT {
					break
				}
				if cell != nil {
					if len(cell.Text) < 2000 {
						cell.Text += string(t)
					}
				} else if para.Len() < 500 {
					para.Write(t)
				}
			case xml.EndElement:
				switch t.Name.Local {
				case "t":
					inT = false
				case "p":
					if cell != nil {
						if cell.Text != "" && !strings.HasSuffix(cell.Text, "\n") {
							cell.Text += "\n"
						}
					} else if depth == 0 {
						if s := strings.TrimSpace(para.String()); s != "" {
							title = append(title, s)
						}
						para.Reset()
					}
				case "tc":
					if depth == 1 && cell != nil {
						cell.Text = strings.TrimSpace(cell.Text)
						cell = nil
					}
				case "tbl":
					if depth == 1 && cur != nil {
						out = append(out, *cur)
						cur = nil
					}
					if depth > 0 {
						depth--
					}
				}
			}
		}
		rc.Close()
	}
	return out
}

func (s *Server) openHwpx(w http.ResponseWriter, r *http.Request) (*zip.ReadCloser, bool) {
	s.store.mu.Lock()
	c, i := s.findAtt(r.PathValue("id"), r.PathValue("aid"))
	var att Attachment
	if c != nil {
		att = c.Attachments[i]
	}
	s.store.mu.Unlock()
	if c == nil || extOf(att.File) != "hwpx" {
		fail(w, 404, "표로 볼 수 있는 한글(.hwpx) 첨부가 아닙니다")
		return nil, false
	}
	p, err := s.store.attPath(c.ID, att.File)
	if err != nil {
		fail(w, 404, "첨부를 찾을 수 없습니다")
		return nil, false
	}
	if st, err := os.Stat(p); err != nil || st.Size() > 200<<20 {
		fail(w, 400, "파일을 열 수 없습니다")
		return nil, false
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		fail(w, 400, "한글 파일을 열 수 없습니다(암호가 걸렸거나 손상됨)")
		return nil, false
	}
	return zr, true
}

// GET /api/cases/{id}/attachments/{aid}/tables : 표 목록
func (s *Server) hwpxTables(w http.ResponseWriter, r *http.Request) {
	zr, ok := s.openHwpx(w, r)
	if !ok {
		return
	}
	defer zr.Close()
	var blocks []hwpxBlock
	func() {
		defer func() { recover() }()
		blocks = hwpxBlocks(&zr.Reader)
	}()
	if blocks == nil {
		blocks = []hwpxBlock{}
	}
	writeJSON(w, 200, map[string]any{"blocks": blocks})
}

var hwpxImgType = map[string]string{"bmp": "image/bmp", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "gif": "image/gif"}

// GET /api/cases/{id}/attachments/{aid}/img/{name} : 한글 파일 안의 그림 한 장
func (s *Server) hwpxImage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !reImgID.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	zr, ok := s.openHwpx(w, r)
	if !ok {
		return
	}
	defer zr.Close()
	for _, f := range zr.File {
		if !strings.HasPrefix(f.Name, "BinData/"+name+".") || f.UncompressedSize64 > 60<<20 {
			continue
		}
		ct, ok := hwpxImgType[extOf(f.Name)]
		if !ok {
			break
		}
		rc, err := f.Open()
		if err != nil {
			break
		}
		defer rc.Close()
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Cache-Control", "private, max-age=600")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		io.Copy(w, io.LimitReader(rc, 60<<20))
		return
	}
	http.NotFound(w, r)
}

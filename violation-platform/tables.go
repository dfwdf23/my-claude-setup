package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strconv"
	"strings"
)

// odtTables: .odt 본문의 표를 칸 구조 그대로 읽는다(글자만 뽑으면 합쳐진 칸 때문에 줄·칸이 어긋난다).
// 세로로 합쳐진 칸은 아래 줄에도 같은 값을 채워, 줄마다 모든 칸이 차 있는 격자로 돌려준다.
func odtTables(data []byte) ([][][]string, [][][]bool) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, nil
	}
	var f *zip.File
	for _, x := range zr.File {
		if x.Name == "content.xml" {
			f = x
		}
	}
	if f == nil {
		return nil, nil
	}
	rc, err := f.Open()
	if err != nil {
		return nil, nil
	}
	defer rc.Close()
	type cell struct {
		text    strings.Builder
		rows    int
		covered bool
	}
	type table struct {
		rows [][]*cell
		cur  *cell
	}
	var stack []*table
	var out [][][]string
	var merged [][][]bool // 윗칸과 세로로 합쳐진 칸
	dec := xml.NewDecoder(io.LimitReader(rc, maxInflate))
	dec.Strict = false
	cells := 0
	for cells < 20000 && len(out) < 60 {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		var top *table
		if len(stack) > 0 {
			top = stack[len(stack)-1]
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "table":
				stack = append(stack, &table{})
			case "table-row":
				if top != nil {
					top.rows = append(top.rows, nil)
				}
			case "table-cell", "covered-table-cell":
				if top == nil || len(top.rows) == 0 {
					break
				}
				c := &cell{rows: 1, covered: t.Name.Local == "covered-table-cell"}
				for _, a := range t.Attr {
					if a.Name.Local == "number-rows-spanned" {
						if n, err := strconv.Atoi(a.Value); err == nil && n > 1 && n < 500 {
							c.rows = n
						}
					}
				}
				top.rows[len(top.rows)-1] = append(top.rows[len(top.rows)-1], c)
				top.cur = c
				cells++
			case "s", "tab":
				if top != nil && top.cur != nil {
					top.cur.text.WriteByte(' ')
				}
			}
		case xml.CharData:
			if top != nil && top.cur != nil && top.cur.text.Len() < 4000 {
				top.cur.text.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "p":
				if top != nil && top.cur != nil {
					top.cur.text.WriteByte(' ')
				}
			case "table-cell", "covered-table-cell":
				if top != nil {
					top.cur = nil
				}
			case "table":
				if top == nil {
					break
				}
				stack = stack[:len(stack)-1]
				grid := make([][]string, len(top.rows))
				mg := make([][]bool, len(top.rows))
				for r, row := range top.rows {
					mg[r] = make([]bool, len(row))
					grid[r] = make([]string, len(row))
					for c, x := range row {
						grid[r][c] = strings.Join(strings.Fields(x.text.String()), " ")
					}
				}
				for r, row := range top.rows {
					for c, x := range row {
						for k := 1; k < x.rows && r+k < len(top.rows); k++ {
							if c < len(top.rows[r+k]) && top.rows[r+k][c].covered {
								grid[r+k][c] = grid[r][c]
								mg[r+k][c] = true
							}
						}
					}
				}
				out = append(out, grid)
				merged = append(merged, mg)
			}
		}
	}
	return out, merged
}

package main

import (
	"bytes"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
)

func yn(b bool) string {
	if b {
		return "표기"
	}
	return "미표기"
}

func (s *Server) exportXLSX(w http.ResponseWriter, r *http.Request) {
	var in struct {
		IDs    []string `json:"ids"`
		Title  string   `json:"title"`
		Layout string   `json:"layout"`
	}
	if !readJSON(w, r, 8<<20, &in) {
		return
	}
	s.store.mu.Lock()
	var rows []*Case
	for _, id := range in.IDs {
		if c := s.store.find(id); c != nil && !c.Deleted {
			cp := *c
			rows = append(rows, &cp)
		}
	}
	s.store.mu.Unlock()
	if in.Layout == "jb" {
		exportJB(w, rows)
		return
	}

	f := excelize.NewFile()
	defer f.Close()
	const sh = "위반건축물 대장"
	f.SetSheetName("Sheet1", sh)
	title := in.Title
	if title == "" {
		title = "위반건축물 관리대장"
	}
	heads := []string{"연번", "관리번호", "접수일", "적발경위", "행정동", "대지위치", "건축주", "건축주 주소", "연락처", "위반유형", "위반내용", "위반조항", "구조", "용도", "위반면적(㎡)", "처리단계", "시정기한", "건축물대장 표기", "부과횟수", "부과총액(원)", "미납액(원)", "담당자", "비고"}
	widths := []float64{6, 12, 12, 10, 10, 30, 10, 30, 14, 12, 36, 28, 12, 12, 12, 14, 12, 12, 9, 14, 14, 10, 24}
	last, _ := excelize.ColumnNumberToName(len(heads))
	tStyle, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Size: 16}, Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"}})
	border := []excelize.Border{{Type: "left", Color: "9AA5B1", Style: 1}, {Type: "right", Color: "9AA5B1", Style: 1}, {Type: "top", Color: "9AA5B1", Style: 1}, {Type: "bottom", Color: "9AA5B1", Style: 1}}
	hStyle, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Color: "FFFFFF"}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"1F3A5F"}}, Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center", WrapText: true}, Border: border})
	cStyle, _ := f.NewStyle(&excelize.Style{Alignment: &excelize.Alignment{Vertical: "center", WrapText: true}, Border: border})
	nFmt := "#,##0"
	nStyle, _ := f.NewStyle(&excelize.Style{Alignment: &excelize.Alignment{Vertical: "center", Horizontal: "right"}, Border: border, CustomNumFmt: &nFmt})
	aFmt := "#,##0.00"
	aStyle, _ := f.NewStyle(&excelize.Style{Alignment: &excelize.Alignment{Vertical: "center", Horizontal: "right"}, Border: border, CustomNumFmt: &aFmt})

	f.MergeCell(sh, "A1", last+"1")
	f.SetCellStr(sh, "A1", title)
	f.SetCellStyle(sh, "A1", last+"1", tStyle)
	f.SetRowHeight(sh, 1, 34)
	for i, h := range heads {
		col, _ := excelize.ColumnNumberToName(i + 1)
		f.SetCellStr(sh, col+"2", h)
		f.SetColWidth(sh, col, col, widths[i])
	}
	f.SetCellStyle(sh, "A2", last+"2", hStyle)
	f.SetRowHeight(sh, 2, 26)

	const fsh = "이행강제금 부과내역"
	f.NewSheet(fsh)
	fheads := []string{"관리번호", "대지위치", "건축주", "회차", "부과일", "부과금액(원)", "납부여부", "납부일", "비고"}
	fw := []float64{12, 30, 10, 7, 12, 14, 9, 12, 24}
	for i, h := range fheads {
		col, _ := excelize.ColumnNumberToName(i + 1)
		f.SetCellStr(fsh, col+"1", h)
		f.SetColWidth(fsh, col, col, fw[i])
	}
	f.SetCellStyle(fsh, "A1", "I1", hStyle)
	fr := 2

	for i, c := range rows {
		row := i + 3
		var total, unpaid int64
		for _, fn := range c.Fines {
			total += fn.Amount
			if !fn.Paid {
				unpaid += fn.Amount
			}
			vals := []any{c.MgmtNo, c.Address, c.Owner, fn.Round, fn.Date, fn.Amount, map[bool]string{true: "납부", false: "미납"}[fn.Paid], fn.PaidDate, fn.Note}
			for j, v := range vals {
				col, _ := excelize.ColumnNumberToName(j + 1)
				setCell(f, fsh, col, fr, v)
			}
			f.SetCellStyle(fsh, "A"+itoa(fr), "I"+itoa(fr), cStyle)
			f.SetCellStyle(fsh, "F"+itoa(fr), "F"+itoa(fr), nStyle)
			fr++
		}
		vals := []any{i + 1, c.MgmtNo, c.ReceivedDate, c.Source, c.Dong, c.Address, c.Owner, c.OwnerAddr, c.Phone, c.VType, c.Desc, strings.Join(c.Articles, ", "), c.Structure, c.Use, c.Area, c.Stage, c.DueDate, yn(c.RegisterMarked), len(c.Fines), total, unpaid, c.Officer, c.Memo}
		for j, v := range vals {
			col, _ := excelize.ColumnNumberToName(j + 1)
			setCell(f, sh, col, row, v)
		}
		f.SetCellStyle(sh, "A"+itoa(row), last+itoa(row), cStyle)
		f.SetCellStyle(sh, "O"+itoa(row), "O"+itoa(row), aStyle)
		f.SetCellStyle(sh, "S"+itoa(row), "U"+itoa(row), nStyle)
	}
	f.SetPanes(sh, &excelize.Panes{Freeze: true, YSplit: 2, TopLeftCell: "A3", ActivePane: "bottomLeft"})
	if len(rows) > 0 {
		f.AutoFilter(sh, "A2:"+last+itoa(len(rows)+2), nil)
	}
	landscape := "landscape"
	fit := 1
	fitH := 0
	f.SetPageLayout(sh, &excelize.PageLayoutOptions{Orientation: &landscape, FitToWidth: &fit, FitToHeight: &fitH})

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		fail(w, 500, "엑셀 생성 실패: "+err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": attachmentName("위반건축물_대장", "xlsx")}))
	w.Write(buf.Bytes())
}

func itoa(n int) string { return strconv.Itoa(n) }

// 문자열은 항상 문자열 셀로 기록한다(= 로 시작해도 수식으로 실행되지 않음).
func setCell(f *excelize.File, sheet, col string, row int, v any) {
	ref := col + itoa(row)
	switch x := v.(type) {
	case string:
		f.SetCellStr(sheet, ref, x)
	default:
		f.SetCellValue(sheet, ref, x)
	}
}

// 기존 엑셀 대장 읽기: 첫 시트(또는 지정 시트)의 내용을 그대로 돌려주고, 열 매칭은 화면에서 한다.
func (s *Server) importXLSX(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 40<<20)
	up, _, err := r.FormFile("file")
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다 (최대 40MB)")
		return
	}
	defer up.Close()
	f, err := excelize.OpenReader(io.LimitReader(up, 40<<20), excelize.Options{RawCellValue: true, UnzipSizeLimit: 400 << 20, UnzipXMLSizeLimit: 200 << 20})
	if err != nil {
		fail(w, 400, "엑셀(.xlsx) 파일을 열 수 없습니다. 구버전 .xls 는 엑셀에서 .xlsx 로 다시 저장한 뒤 가져오세요")
		return
	}
	defer f.Close()
	sheets := f.GetSheetList()
	// 조작된 파일이 메모리를 고갈시키지 못하게 줄·열·칸 길이를 읽는 즉시 자른다.
	const maxRows, maxCols, maxCell = 20001, 200, 2000
	left := maxRows
	read := func(sheet string) ([][]string, bool) {
		it, err := f.Rows(sheet)
		if err != nil {
			return nil, false
		}
		defer it.Close()
		rows := [][]string{}
		for left > 0 && it.Next() {
			cols, err := it.Columns()
			if err != nil {
				return nil, false
			}
			if len(cols) > maxCols {
				cols = cols[:maxCols]
			}
			row := make([]string, len(cols))
			for i, c := range cols {
				if rs := []rune(c); len(rs) > maxCell {
					c = string(rs[:maxCell])
				}
				row[i] = c
			}
			rows = append(rows, row)
			left--
		}
		return rows, true
	}
	// all=1: 모든 시트를 한 번에 돌려준다(시트가 여러 장인 대장의 양식을 화면에서 판별).
	if r.FormValue("all") == "1" {
		type book struct {
			Name string     `json:"name"`
			Rows [][]string `json:"rows"`
		}
		books := []book{}
		for _, name := range sheets {
			if rows, ok := read(name); ok {
				books = append(books, book{name, rows})
			}
		}
		writeJSON(w, 200, map[string]any{"sheets": sheets, "books": books})
		return
	}
	sheet := r.FormValue("sheet")
	if sheet == "" && len(sheets) > 0 {
		sheet = sheets[0]
	}
	rows, ok := read(sheet)
	if !ok {
		fail(w, 400, "시트를 읽을 수 없습니다")
		return
	}
	writeJSON(w, 200, map[string]any{"sheets": sheets, "sheet": sheet, "rows": rows})
}

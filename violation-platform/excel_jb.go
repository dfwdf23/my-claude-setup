package main

import (
	"bytes"
	"mime"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
)

// "적발현황" 양식: 기존에 쓰던 엑셀 대장과 같은 열 순서(머리글 2줄)로 내보낸다.
// 열 번호는 0부터. 가져오기(web/jeokbal.js)와 짝을 이루므로 머리글 문구를 바꾸면 양쪽을 함께 고쳐야 한다.
var jbGroup = map[int]string{21: "사전통지", 23: "공시송달", 24: "시정명령(1차)", 26: "공시송달", 27: "시정명령(2차)", 29: "공시송달", 30: "연장(~까지)", 31: "고발", 32: "이행강제금", 34: "이행강제금", 37: "공시송달", 38: "시정명령(1차)", 40: "시정명령(2차)", 42: "재부과"}
var jbHead = []string{"적발년도", "관리번호", "", "", "마지막 조치일자", "세움터입력", "건축물\n대장표시", "건축주", "비가림시설 해당", "읍면", "대지위치", "용도(주거용,비주거용)", "위반내용", "이행강제금 감경적용여부(소유권, 임차인, 30㎡ 이하)", "2023시정명령 여부", "2023.12.31.기준", "비고", "인수인계", "시정완료", "시정종류", "",
	"통지일", "기간", "기간", "통지일", "기간", "기간", "통지일", "기간", "기간", "", "고발일", "계고일", "공시송달", "부과일", "부과금액", "수납", "기간", "통지일", "기간", "통지일", "기간", "계고일", "부과일", "부과금액"}

var reRound = regexp.MustCompile(`(\d+)차`)
var rePlan = regexp.MustCompile(`부과예정 ([\d,]+)원`)

func ymd(d string) any {
	if len(d) == 10 && d[4] == '-' && d[7] == '-' {
		if n, err := strconv.Atoi(d[:4] + d[5:7] + d[8:]); err == nil {
			return n
		}
	}
	return d
}

func jbRow(c *Case) []any {
	v := make([]any, len(jbHead))
	for i := range v {
		v[i] = ""
	}
	ext := c.Ext
	if ext == nil {
		ext = map[string]string{}
	}
	num := func(s string) any {
		if n, err := strconv.Atoi(s); err == nil {
			return n
		}
		return s
	}
	year := ext["적발년도"]
	if year == "" && len(c.ReceivedDate) >= 4 {
		year = c.ReceivedDate[:4]
	}
	v[0] = num(year)
	if _, ok := ext["관리번호"]; ok || ext["관리연도"] != "" {
		v[1], v[2] = num(ext["관리연도"]), num(ext["관리번호"])
	} else if i := strings.LastIndex(c.MgmtNo, "-"); i > 0 {
		v[1], v[2] = num(c.MgmtNo[:i]), num(strings.TrimLeft(c.MgmtNo[i+1:], "0"))
	} else {
		v[2] = c.MgmtNo
	}
	v[3], v[5] = ext["구분"], ext["세움터입력"]
	mark := ext["건축물대장표시"]
	isOn := mark == "표시" || mark == "있음"
	switch {
	case c.RegisterMarked && !isOn:
		mark = "표시"
	case !c.RegisterMarked && isOn:
		mark = ""
	}
	v[6], v[7], v[8], v[9], v[10], v[11] = mark, c.Owner, ext["비가림시설"], c.Dong, c.Address, c.Use
	v[12] = c.Desc
	if c.Desc == "" {
		v[12] = c.VType
	}
	v[13], v[14], v[15], v[16], v[17], v[19] = ext["감경적용"], ext["2023시정명령"], ext["2023기준"], c.Memo, ext["인수인계"], ext["시정종류"]

	hist := append([]HistoryItem(nil), c.History...)
	sort.SliceStable(hist, func(i, j int) bool { return hist[i].Date < hist[j].Date })
	set := func(col int, d string) {
		if d != "" {
			v[col] = ymd(d)
		}
	}
	maxRound, pubs := 0, map[string]int{"사전통지": 23, "시정명령(1차)": 26, "시정명령(2차)": 29, "이행강제금 계고": 33, "이행강제금 부과": 37}
	orders := 0
	for _, h := range hist {
		switch {
		case h.Kind == "사전통지":
			if v[21] == "" {
				set(21, h.Date)
				set(22, h.Due)
			}
		case h.Kind == "시정명령" || h.Kind == "시정촉구":
			orders++
			round := orders
			if m := reRound.FindStringSubmatch(h.Note); m != nil {
				round, _ = strconv.Atoi(m[1])
			} else if h.Kind == "시정촉구" && round < 2 {
				round = 2
			}
			col := 24
			if strings.HasPrefix(h.Note, "부과 후") {
				col = 38
				if round >= 2 {
					col = 40
				}
			} else {
				if round >= 2 {
					col = 27
				}
				if round > maxRound {
					maxRound = round
				}
			}
			v[col], v[col+1] = "", ""
			set(col, h.Date)
			set(col+1, h.Due)
		case h.Kind == "부과예고":
			col := 32
			if strings.HasPrefix(h.Note, "재부과") {
				col = 42
			}
			set(col, h.Date)
			if m := rePlan.FindStringSubmatch(h.Note); m != nil && len(c.Fines) == 0 {
				n, _ := strconv.Atoi(strings.ReplaceAll(m[1], ",", ""))
				v[35] = n
			}
		case h.Kind == "시정완료 확인":
			set(18, h.Date)
		case strings.HasPrefix(h.Note, "공시송달("):
			if col, ok := pubs[strings.TrimSuffix(strings.TrimPrefix(h.Note, "공시송달("), ")")]; ok {
				set(col, h.Date)
			}
		case strings.HasPrefix(h.Note, "시정기한 연장"):
			set(30, h.Due)
		case h.Note == "고발":
			set(31, h.Date)
		}
	}
	fines := append([]Fine(nil), c.Fines...)
	sort.SliceStable(fines, func(i, j int) bool { return fines[i].Round < fines[j].Round })
	if len(fines) > 0 {
		f := fines[0]
		set(34, f.Date)
		v[35] = f.Amount
		v[36] = "미수납"
		if f.Paid {
			v[36] = "수납"
		} else if strings.Contains(f.Note, "수납 여부 미기재") {
			v[36] = ""
		}
	}
	if len(fines) > 1 {
		f := fines[len(fines)-1]
		set(43, f.Date)
		v[44] = f.Amount
	}
	if n := len(hist); n > 0 {
		h := hist[n-1]
		label := h.Kind
		switch {
		case h.Kind == "이행강제금 부과" && len(fines) > 1:
			label = "재부과"
		case h.Kind == "이행강제금 부과", h.Kind == "부과예고":
			label = "이행강제금"
		case h.Kind == "시정명령" || h.Kind == "시정촉구":
			label = "시정명령(" + itoa(max(maxRound, 1)) + "차)"
		case h.Kind == "기타" && h.Note != "":
			label = h.Note
		}
		v[4] = h.Date + "(" + label + ")"
	}
	switch c.Stage {
	case "시정명령":
		v[20] = "시정1차"
	case "시정촉구":
		v[20] = "시정" + itoa(max(maxRound, 2)) + "차"
	case "부과예고":
		v[20] = "계고"
		if len(fines) > 0 {
			v[20] = "재부과계고"
		}
	case "이행강제금 부과":
		v[20] = "부과"
		if len(fines) > 1 {
			v[20] = "재부과"
		}
	default:
		v[20] = c.Stage
	}
	return v
}

func exportJB(w http.ResponseWriter, rows []*Case) {
	f := excelize.NewFile()
	defer f.Close()
	const sh = "위반건축물"
	f.SetSheetName("Sheet1", sh)
	border := []excelize.Border{{Type: "left", Color: "9AA5B1", Style: 1}, {Type: "right", Color: "9AA5B1", Style: 1}, {Type: "top", Color: "9AA5B1", Style: 1}, {Type: "bottom", Color: "9AA5B1", Style: 1}}
	hStyle, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"DDE7F3"}}, Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center", WrapText: true}, Border: border})
	cStyle, _ := f.NewStyle(&excelize.Style{Alignment: &excelize.Alignment{Vertical: "center"}, Border: border})
	last, _ := excelize.ColumnNumberToName(len(jbHead))
	for i, h := range jbHead {
		col, _ := excelize.ColumnNumberToName(i + 1)
		f.SetCellStr(sh, col+"1", jbGroup[i])
		f.SetCellStr(sh, col+"2", h)
		wd := 10.0
		switch i {
		case 10, 16, 17:
			wd = 28
		case 4:
			wd = 24
		case 2, 3:
			wd = 7
		}
		f.SetColWidth(sh, col, col, wd)
	}
	f.SetCellStyle(sh, "A1", last+"2", hStyle)
	f.SetRowHeight(sh, 2, 32)
	for i, c := range rows {
		for j, val := range jbRow(c) {
			col, _ := excelize.ColumnNumberToName(j + 1)
			setCell(f, sh, col, i+3, val)
		}
		f.SetCellStyle(sh, "A"+itoa(i+3), last+itoa(i+3), cStyle)
	}
	f.SetPanes(sh, &excelize.Panes{Freeze: true, XSplit: 11, YSplit: 2, TopLeftCell: "L3", ActivePane: "bottomRight"})
	if len(rows) > 0 {
		f.AutoFilter(sh, "A2:"+last+itoa(len(rows)+2), nil)
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		fail(w, 500, "엑셀 생성 실패: "+err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": attachmentName("위반건축물_적발현황", "xlsx")}))
	w.Write(buf.Bytes())
}

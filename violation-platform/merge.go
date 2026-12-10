package main

import (
	"net/http"
	"os"
	"strings"
)

// 중복 건 합치기: from 건의 이력·부과 내역·첨부·비어 있는 항목을 대상 건(id)으로 옮기고 from 건을 지운다.
// 지우기 전 상태는 자동 백업("premerge")으로 남기고, 지운 건의 삭제 표식은 다른 PC와 합칠 때도 전달된다.
func (s *Server) mergeCase(w http.ResponseWriter, r *http.Request) {
	var in struct {
		From string `json:"from"`
	}
	if !readJSON(w, r, 1<<12, &in) {
		return
	}
	id := r.PathValue("id")
	if !reID.MatchString(id) || !reID.MatchString(in.From) || id == in.From {
		fail(w, 400, "잘못된 식별자")
		return
	}
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	dst, src := s.store.find(id), s.store.find(in.From)
	if dst == nil || src == nil || dst.Deleted || src.Deleted {
		fail(w, 404, "합칠 건을 찾을 수 없습니다")
		return
	}
	if _, err := s.store.backupLocked("premerge"); err != nil {
		fail(w, 500, "백업 실패: "+err.Error())
		return
	}
	// 처분 이력: 날짜와 종류가 같은 것은 이미 있는 것으로 본다
	for _, h := range src.History {
		dup := false
		for _, x := range dst.History {
			if x.Date == h.Date && x.Kind == h.Kind {
				dup = true
				break
			}
		}
		if !dup {
			dst.History = append(dst.History, h)
		}
	}
	for _, f := range src.Fines {
		dup := false
		for _, x := range dst.Fines {
			if x.Date == f.Date && x.Amount == f.Amount {
				dup = true
				break
			}
		}
		if !dup {
			f.Round = len(dst.Fines) + 1
			dst.Fines = append(dst.Fines, f)
		}
	}
	// 첨부: 파일을 대상 건 폴더로 옮긴다. 이름과 크기가 같은 파일이 이미 있으면 옮기지 않는다(지워지는 건의 폴더와 함께 휴지통으로 간다).
	moved := 0
	for _, a := range src.Attachments {
		dup := false
		for _, x := range dst.Attachments {
			if x.Name == a.Name && x.Size == a.Size {
				dup = true
				break
			}
		}
		if dup {
			continue
		}
		from, err1 := s.store.attPath(src.ID, a.File)
		to, err2 := s.store.attPath(dst.ID, a.File)
		if err1 != nil || err2 != nil {
			continue
		}
		if err := os.MkdirAll(s.store.attDir()+string(os.PathSeparator)+dst.ID, 0o700); err != nil {
			continue
		}
		if err := os.Rename(from, to); err != nil {
			continue
		}
		dst.Attachments = append(dst.Attachments, a)
		moved++
	}
	// 비어 있는 항목만 채운다(대상 건의 값이 우선)
	fill := func(d *string, v string) {
		if strings.TrimSpace(*d) == "" {
			*d = v
		}
	}
	fill(&dst.Owner, src.Owner)
	fill(&dst.OwnerAddr, src.OwnerAddr)
	fill(&dst.Phone, src.Phone)
	fill(&dst.Desc, src.Desc)
	fill(&dst.Structure, src.Structure)
	fill(&dst.Use, src.Use)
	fill(&dst.Zone, src.Zone)
	fill(&dst.SiteDesc, src.SiteDesc)
	fill(&dst.DueDate, src.DueDate)
	fill(&dst.ReceivedDate, src.ReceivedDate)
	if dst.VType == "" || dst.VType == "기타" {
		if src.VType != "" {
			dst.VType = src.VType
		}
	}
	if dst.Area == 0 {
		dst.Area = src.Area
	}
	if len(dst.Articles) == 0 {
		dst.Articles = src.Articles
	}
	if len(dst.Units) == 0 {
		dst.Units = src.Units
	}
	// 처리단계는 더 나중 단계로(대상 건이 이미 종결이면 그대로)
	order := map[string]int{"접수": 0, "현장조사": 1, "사전통지": 2, "시정명령": 3, "시정촉구": 4, "부과예고": 5, "이행강제금 부과": 6, "시정완료": 7, "종결": 8}
	if order[src.Stage] > order[dst.Stage] && order[dst.Stage] < 7 {
		dst.Stage = src.Stage
		if src.DueDate != "" {
			dst.DueDate = src.DueDate
		}
	}
	note := "중복 건 합침: " + src.MgmtNo + " " + src.Address
	if !strings.Contains(dst.Memo, note) {
		if dst.Memo != "" {
			dst.Memo += "\n"
		}
		dst.Memo += note
	}
	dst.UpdatedAt = bumpStamp(dst.UpdatedAt)
	s.store.deleteLocked(src.ID)
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"moved": moved, "cases": s.store.liveCases()})
}

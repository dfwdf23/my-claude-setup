package main

import (
	"archive/zip"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// 내보내기 파일(.vbx): zip 안에 vbx.json + attachments/<건ID>/<파일>.
// 여러 담당자의 파일을 가져오면 건 ID 기준으로 합쳐진다(같은 건은 최근 수정본 우선).

type bundleMeta struct {
	Format     string  `json:"format"`
	Version    int     `json:"version"`
	ExportedAt string  `json:"exportedAt"`
	ExportedBy string  `json:"exportedBy"`
	Cases      []*Case `json:"cases"`
}

func (s *Server) exportBundle(w http.ResponseWriter, r *http.Request) {
	var in struct {
		By string `json:"by"`
	}
	if !readJSON(w, r, 1<<16, &in) {
		return
	}
	// 잠금은 목록을 떠 두는 동안만 잡고, 파일은 메모리에 쌓지 않고 바로 흘려보낸다.
	s.store.mu.Lock()
	meta := bundleMeta{Format: "vbx-bundle", Version: 1, ExportedAt: nowStamp(), ExportedBy: in.By, Cases: s.store.db.Cases}
	if meta.Cases == nil {
		meta.Cases = []*Case{}
	}
	mb, err := json.Marshal(&meta)
	type item struct{ name, path string }
	var items []item
	for _, c := range s.store.db.Cases {
		for _, a := range c.Attachments {
			if p, err := s.store.attPath(c.ID, a.File); err == nil {
				items = append(items, item{"attachments/" + c.ID + "/" + a.File, p})
			}
		}
	}
	s.store.mu.Unlock()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": attachmentName("위반건축물_내보내기", "vbx")}))
	zw := zip.NewWriter(w)
	if f, err := zw.Create("vbx.json"); err == nil {
		f.Write(mb)
	}
	for _, it := range items {
		src, err := os.Open(it.path)
		if err != nil {
			continue
		}
		// 사진·문서는 이미 압축돼 있어 다시 압축하지 않는다(속도).
		if dst, err := zw.CreateHeader(&zip.FileHeader{Name: it.name, Method: zip.Store}); err == nil {
			io.Copy(dst, src)
		}
		src.Close()
	}
	zw.Close()
}

type mergeReport struct {
	From        string   `json:"from"`
	Added       int      `json:"added"`
	Updated     int      `json:"updated"`
	Deleted     int      `json:"deleted"`
	Skipped     int      `json:"skipped"`
	Invalid     int      `json:"invalid"`
	Suspected   []string `json:"suspected"`
	UpdatedList []string `json:"updatedList"`
	DeletedList []string `json:"deletedList"`
	LostList    []string `json:"lostList"`  // 갱신하면 내 쪽에만 있던 이력·부과 내역이 사라지는 건
	DupNoList   []string `json:"dupNoList"` // 관리번호가 다른 건과 겹치는 건
	Applied     bool     `json:"applied"`
}

func normAddr(a string) string {
	return strings.Join(strings.Fields(a), "")
}

const (
	maxBundleMeta  = 64 << 20 // vbx.json 압축 해제 상한
	maxBundleCases = 50000
	maxCaseAtts    = 200
	maxBundleBytes = 3 << 30 // 첨부 총량 상한
)

// validStamp: 수정시각은 RFC3339 여야 하고 미래일 수 없다(조작된 시각으로 남의 자료를 덮거나 지우는 것 방지).
func validStamp(ts string) bool {
	t, err := time.Parse(time.RFC3339, ts)
	return err == nil && t.Before(time.Now().Add(5*time.Minute))
}

// importBundle: ?dry=1 이면 무엇이 바뀌는지만 계산해 돌려주고, 아니면 실제로 합친다.
func (s *Server) importBundle(w http.ResponseWriter, r *http.Request) {
	dry := r.URL.Query().Get("dry") == "1"
	r.Body = http.MaxBytesReader(w, r.Body, 4<<30)
	up, _, err := r.FormFile("file")
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다(최대 4GB)")
		return
	}
	defer up.Close()
	tmp, err := os.CreateTemp(s.store.dir, "import-*.tmp")
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	size, err := io.Copy(tmp, up)
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다")
		return
	}
	zr, err := zip.NewReader(tmp, size)
	if err != nil {
		fail(w, 400, "내보내기 파일(.vbx)이 아닙니다")
		return
	}
	files := map[string]*zip.File{}
	for _, f := range zr.File {
		files[f.Name] = f
	}
	mf := files["vbx.json"]
	if mf == nil || mf.UncompressedSize64 > maxBundleMeta {
		fail(w, 400, "내보내기 파일(.vbx)이 아니거나 너무 큽니다")
		return
	}
	rc, err := mf.Open()
	if err != nil {
		fail(w, 400, "파일이 손상되었습니다")
		return
	}
	var meta bundleMeta
	err = json.NewDecoder(io.LimitReader(rc, maxBundleMeta)).Decode(&meta)
	rc.Close()
	if err != nil || meta.Format != "vbx-bundle" {
		fail(w, 400, "내보내기 파일 형식이 올바르지 않습니다")
		return
	}
	if meta.Version > 1 {
		fail(w, 400, "더 새로운 버전에서 만든 파일입니다. 프로그램을 최신으로 바꾼 뒤 가져오세요")
		return
	}
	if len(meta.Cases) > maxBundleCases {
		fail(w, 400, "한 파일에 5만 건까지 합칠 수 있습니다")
		return
	}

	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	rep := mergeReport{From: meta.ExportedBy, Suspected: []string{}, UpdatedList: []string{}, DeletedList: []string{}, LostList: []string{}, DupNoList: []string{}}
	byNo := map[string]string{}
	for _, c := range s.store.liveCases() {
		if c.MgmtNo != "" {
			byNo[c.MgmtNo] = c.ID
		}
	}
	if len([]rune(rep.From)) > 60 {
		rep.From = string([]rune(rep.From)[:60])
	}
	byAddr := map[string]string{}
	for _, c := range s.store.liveCases() {
		if k := normAddr(c.Address); k != "" {
			byAddr[k] = c.ID
		}
	}
	label := func(c *Case) string { return strings.TrimSpace(c.MgmtNo + " " + c.Address) }

	// 1단계: 계획만 세운다(자료는 건드리지 않음).
	type op struct {
		in  *Case
		old *Case
	}
	var ops []op
	seen := map[string]bool{}
	var total uint64
	for _, in := range meta.Cases {
		if in == nil || !reID.MatchString(in.ID) || seen[in.ID] || !validStamp(in.UpdatedAt) {
			rep.Invalid++
			continue
		}
		seen[in.ID] = true
		normalize(in)
		old := s.store.find(in.ID)
		if old != nil && old.UpdatedAt >= in.UpdatedAt {
			rep.Skipped++
			continue
		}
		if in.Deleted {
			if old == nil || old.Deleted {
				rep.Skipped++ // 내가 가진 적 없는 건의 삭제 표식은 보관하지 않는다
				continue
			}
			rep.Deleted++
			rep.DeletedList = append(rep.DeletedList, label(old))
			ops = append(ops, op{in, old})
			continue
		}
		// 첨부: 이름 규칙에 맞고 실제 파일이 들어 있는 것만 받아들인다(경로 조작·형식 위장 방지).
		atts := []Attachment{}
		for _, a := range in.Attachments {
			zf := files["attachments/"+in.ID+"/"+a.File]
			if len(atts) >= maxCaseAtts || !reFile.MatchString(a.File) || !reID.MatchString(a.ID) || zf == nil || !allowedExt[extOf(a.File)] || zf.UncompressedSize64 > maxAttach {
				continue
			}
			total += zf.UncompressedSize64
			a.Name = safeAttName(a.Name, a.File)
			atts = append(atts, a)
		}
		in.Attachments = atts
		if old == nil || old.Deleted {
			if k := normAddr(in.Address); k != "" {
				if other, ok := byAddr[k]; ok && other != in.ID {
					rep.Suspected = append(rep.Suspected, in.Address)
				}
			}
			if other, ok := byNo[in.MgmtNo]; ok && other != in.ID {
				rep.DupNoList = append(rep.DupNoList, label(in))
			}
			rep.Added++
		} else {
			rep.Updated++
			rep.UpdatedList = append(rep.UpdatedList, label(old))
			// 첨부는 잃지 않도록 양쪽 것을 합친다.
			have := map[string]bool{}
			for _, a := range in.Attachments {
				have[a.ID] = true
			}
			for _, a := range old.Attachments {
				if !have[a.ID] {
					in.Attachments = append(in.Attachments, a)
				}
			}
			// 이력·부과 내역은 보낸 쪽 것으로 바뀐다. 내 쪽에만 있던 것이 있으면 미리 알린다.
			hs, fs := map[string]bool{}, map[string]bool{}
			for _, x := range in.History {
				hs[x.ID] = true
			}
			for _, x := range in.Fines {
				fs[x.ID] = true
			}
			lost := 0
			for _, x := range old.History {
				if !hs[x.ID] {
					lost++
				}
			}
			for _, x := range old.Fines {
				if !fs[x.ID] {
					lost++
				}
			}
			if lost > 0 {
				rep.LostList = append(rep.LostList, label(old))
			}
		}
		ops = append(ops, op{in, old})
	}
	if total > maxBundleBytes {
		fail(w, 400, "첨부파일 총량이 너무 큽니다(3GB 초과)")
		return
	}
	if dry {
		writeJSON(w, 200, rep)
		return
	}

	// 2단계: 첨부를 먼저 풀고(실패하면 푼 것을 되돌림), 그다음 대장을 바꾼다.
	if _, err := s.store.backupLocked("premerge"); err != nil {
		fail(w, 500, "백업 실패: "+err.Error())
		return
	}
	var created []string
	for _, o := range ops {
		for _, a := range o.in.Attachments {
			p, err := s.store.attPath(o.in.ID, a.File)
			if err != nil {
				continue
			}
			if _, err := os.Stat(p); err == nil {
				continue
			}
			zf := files["attachments/"+o.in.ID+"/"+a.File]
			if zf == nil {
				continue
			}
			if err := extract(zf, p); err != nil {
				for _, c := range created {
					os.Remove(c)
				}
				fail(w, 500, "첨부 복사 실패(변경하지 않았습니다): "+err.Error())
				return
			}
			created = append(created, p)
		}
	}
	for _, o := range ops {
		switch {
		case o.in.Deleted:
			*o.old = Case{ID: o.in.ID, MgmtNo: o.old.MgmtNo, CreatedAt: o.old.CreatedAt, UpdatedAt: o.in.UpdatedAt, Deleted: true}
			normalize(o.old)
			s.store.trashAtt(o.in.ID)
		case o.old == nil:
			s.store.db.Cases = append(s.store.db.Cases, o.in)
		default:
			*o.old = *o.in
		}
	}
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
	rep.Applied = true
	writeJSON(w, 200, rep)
}

func extract(zf *zip.File, dst string) error {
	rc, err := zf.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, io.LimitReader(rc, maxAttach))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(dst)
	}
	return err
}

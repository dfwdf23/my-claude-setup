package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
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
	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	meta := bundleMeta{Format: "vbx-bundle", Version: 1, ExportedAt: nowStamp(), ExportedBy: in.By, Cases: s.store.db.Cases}
	if meta.Cases == nil {
		meta.Cases = []*Case{}
	}
	f, _ := zw.Create("vbx.json")
	if err := json.NewEncoder(f).Encode(&meta); err != nil {
		fail(w, 500, err.Error())
		return
	}
	for _, c := range s.store.db.Cases {
		for _, a := range c.Attachments {
			p, err := s.store.attPath(c.ID, a.File)
			if err != nil {
				continue
			}
			src, err := os.Open(p)
			if err != nil {
				continue
			}
			dst, err := zw.Create("attachments/" + c.ID + "/" + a.File)
			if err == nil {
				_, err = io.Copy(dst, src)
			}
			src.Close()
			if err != nil {
				fail(w, 500, "내보내기 실패: "+err.Error())
				return
			}
		}
	}
	if err := zw.Close(); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": attachmentName("위반건축물_내보내기", "vbx")}))
	w.Write(buf.Bytes())
}

type mergeReport struct {
	From      string   `json:"from"`
	Added     int      `json:"added"`
	Updated   int      `json:"updated"`
	Deleted   int      `json:"deleted"`
	Skipped   int      `json:"skipped"`
	Invalid   int      `json:"invalid"`
	Suspected []string `json:"suspected"`
}

func normAddr(a string) string {
	return strings.Join(strings.Fields(a), "")
}

func (s *Server) importBundle(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<30)
	up, _, err := r.FormFile("file")
	if err != nil {
		fail(w, 400, "파일을 읽을 수 없습니다")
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
	if mf == nil || mf.UncompressedSize64 > 512<<20 {
		fail(w, 400, "내보내기 파일(.vbx)이 아닙니다")
		return
	}
	rc, err := mf.Open()
	if err != nil {
		fail(w, 400, "파일이 손상되었습니다")
		return
	}
	var meta bundleMeta
	err = json.NewDecoder(io.LimitReader(rc, 512<<20)).Decode(&meta)
	rc.Close()
	if err != nil || meta.Format != "vbx-bundle" {
		fail(w, 400, "내보내기 파일 형식이 올바르지 않습니다")
		return
	}
	if meta.Version > 1 {
		fail(w, 400, "더 새로운 버전에서 만든 파일입니다. 프로그램을 최신으로 바꾼 뒤 가져오세요")
		return
	}

	s.store.mu.Lock()
	defer s.store.mu.Unlock()
	if _, err := s.store.backupLocked("premerge"); err != nil {
		fail(w, 500, "백업 실패: "+err.Error())
		return
	}
	rep := mergeReport{From: meta.ExportedBy, Suspected: []string{}}
	byAddr := map[string]string{}
	for _, c := range s.store.liveCases() {
		if k := normAddr(c.Address); k != "" {
			byAddr[k] = c.ID
		}
	}
	for _, in := range meta.Cases {
		if in == nil || !reID.MatchString(in.ID) {
			rep.Invalid++
			continue
		}
		normalize(in)
		// 첨부: 이름 규칙에 맞고 실제 파일이 들어 있는 것만 받아들인다(경로 조작 방지).
		atts := []Attachment{}
		for _, a := range in.Attachments {
			zf := files["attachments/"+in.ID+"/"+a.File]
			if !reFile.MatchString(a.File) || !reID.MatchString(a.ID) || zf == nil || !allowedExt[extOf(a.File)] || zf.UncompressedSize64 > maxAttach {
				continue
			}
			a.Name = filepath.Base(strings.ReplaceAll(a.Name, "\\", "/"))
			atts = append(atts, a)
		}
		in.Attachments = atts
		old := s.store.find(in.ID)
		if old != nil && old.UpdatedAt >= in.UpdatedAt {
			rep.Skipped++
			continue
		}
		if in.Deleted {
			if old == nil || old.Deleted {
				rep.Skipped++
				if old == nil {
					s.store.db.Cases = append(s.store.db.Cases, &Case{ID: in.ID, UpdatedAt: in.UpdatedAt, Deleted: true, Articles: []string{}, History: []HistoryItem{}, Fines: []Fine{}, Attachments: []Attachment{}})
				}
				continue
			}
			*old = Case{ID: in.ID, MgmtNo: old.MgmtNo, CreatedAt: old.CreatedAt, UpdatedAt: in.UpdatedAt, Deleted: true}
			normalize(old)
			os.RemoveAll(filepath.Join(s.store.attDir(), in.ID))
			rep.Deleted++
			continue
		}
		for _, a := range in.Attachments {
			p, err := s.store.attPath(in.ID, a.File)
			if err != nil {
				continue
			}
			if _, err := os.Stat(p); err == nil {
				continue
			}
			if err := extract(files["attachments/"+in.ID+"/"+a.File], p); err != nil {
				fail(w, 500, "첨부 복사 실패: "+err.Error())
				return
			}
		}
		if old == nil {
			if k := normAddr(in.Address); k != "" {
				if other, ok := byAddr[k]; ok && other != in.ID {
					rep.Suspected = append(rep.Suspected, in.Address)
				}
			}
			s.store.db.Cases = append(s.store.db.Cases, in)
			rep.Added++
		} else {
			*old = *in
			rep.Updated++
		}
	}
	if err := s.store.save(); err != nil {
		fail(w, 500, "저장 실패: "+err.Error())
		return
	}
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

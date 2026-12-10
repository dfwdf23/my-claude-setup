package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type Fine struct {
	ID       string `json:"id"`
	Round    int    `json:"round"`
	Date     string `json:"date"`
	Amount   int64  `json:"amount"`
	Paid     bool   `json:"paid"`
	PaidDate string `json:"paidDate"`
	Note     string `json:"note"`
}

type HistoryItem struct {
	ID   string `json:"id"`
	Date string `json:"date"`
	Kind string `json:"kind"`
	Note string `json:"note"`
	Due  string `json:"due,omitempty"` // 그 조치의 기한(의견제출·시정기한 등)
}

// Unit: 공문의 "동(층)별개요" 한 줄
type Unit struct {
	Kind      string   `json:"kind"` // 구분(기존·증축 등)
	Dong      string   `json:"dong"`
	Floor     string   `json:"floor"`
	Use       string   `json:"use"`
	Structure string   `json:"structure"`
	Area      string   `json:"area"`
	Year      string   `json:"year"` // 행위년도
	Note      string   `json:"note"`
	Fixed     string   `json:"fixed,omitempty"` // 이 줄이 시정된 날짜(일부 시정)
	M         []string `json:"m,omitempty"`     // 윗줄과 세로로 합친 칸(kind·dong·floor·use·structure·area·year·note)
}

type Attachment struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	File    string `json:"file"`
	Size    int64  `json:"size"`
	AddedAt string `json:"addedAt"`
	Kind    string `json:"kind,omitempty"`   // 사진·위치도·조사내역·공문 구분
	Folder  string `json:"folder,omitempty"` // 가져온 단계 폴더 이름(사전통지·시정명령1차 …)
}

type Case struct {
	ID             string            `json:"id"`
	MgmtNo         string            `json:"mgmtNo"`
	ReceivedDate   string            `json:"receivedDate"`
	Source         string            `json:"source"`
	Address        string            `json:"address"`
	Dong           string            `json:"dong"`
	Owner          string            `json:"owner"`
	OwnerAddr      string            `json:"ownerAddr"`
	Phone          string            `json:"phone"`
	VType          string            `json:"vtype"`
	Desc           string            `json:"desc"`
	Articles       []string          `json:"articles"`
	Structure      string            `json:"structure"`
	Use            string            `json:"use"`
	Area           float64           `json:"area"`
	Stage          string            `json:"stage"`
	DueDate        string            `json:"dueDate"`
	RegisterMarked bool              `json:"registerMarked"`
	Officer        string            `json:"officer"`
	Memo           string            `json:"memo"`
	History        []HistoryItem     `json:"history"`
	Fines          []Fine            `json:"fines"`
	Attachments    []Attachment      `json:"attachments"`
	Zone           string            `json:"zone,omitempty"`     // 지역지구
	SiteDesc       string            `json:"siteDesc,omitempty"` // 공문 "대지위치"란(외 필지 목록 포함)
	Units          []Unit            `json:"units,omitempty"`
	Ext            map[string]string `json:"ext,omitempty"` // 기존 엑셀 대장에만 있는 추가 항목(세움터입력 등)
	CreatedAt      string            `json:"createdAt"`
	UpdatedAt      string            `json:"updatedAt"`
	Deleted        bool              `json:"deleted,omitempty"`
}

type DB struct {
	Version  int             `json:"version"`
	Cases    []*Case         `json:"cases"`
	Settings json.RawMessage `json:"settings"`
}

type Store struct {
	mu       sync.Mutex
	dir      string
	db       DB
	bakCount map[string]int
}

var (
	reID   = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)
	reFile = regexp.MustCompile(`^[A-Za-z0-9]{8,64}\.[A-Za-z0-9]{1,8}$`)
	reBak  = regexp.MustCompile(`^db-\d{8}-\d{6}(-[a-z]+)?\.json$`)
)

func nowStamp() string { return time.Now().UTC().Format(time.RFC3339) }

func newID() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func (s *Store) dbPath() string    { return filepath.Join(s.dir, "db.json") }
func (s *Store) attDir() string    { return filepath.Join(s.dir, "attachments") }
func (s *Store) backupDir() string { return filepath.Join(s.dir, "backups") }
func (s *Store) trashDir() string  { return filepath.Join(s.dir, "attachments-trash") }

// trashAtt: 건의 첨부 폴더를 지우지 않고 휴지통으로 옮긴다(삭제·합치기 실수 복구용).
func (s *Store) trashAtt(id string) {
	if !reID.MatchString(id) {
		return
	}
	src := filepath.Join(s.attDir(), id)
	if _, err := os.Stat(src); err != nil {
		return
	}
	_ = os.MkdirAll(s.trashDir(), 0o700)
	dst := filepath.Join(s.trashDir(), id+"__"+time.Now().Format("20060102-150405.000000000"))
	if os.Rename(src, dst) != nil {
		_ = os.RemoveAll(src)
	}
}

// untrashAtt: 복원된 건의 첨부 폴더가 없으면 휴지통의 가장 최근 것을 되돌린다.
func (s *Store) untrashAtt(id string) {
	if _, err := os.Stat(filepath.Join(s.attDir(), id)); err == nil {
		return
	}
	m, _ := filepath.Glob(filepath.Join(s.trashDir(), id+"__*"))
	if len(m) == 0 {
		return
	}
	sort.Strings(m)
	_ = os.Rename(m[len(m)-1], filepath.Join(s.attDir(), id))
}

// safeAttName: 표시·다운로드용 이름. 확장자는 실제 저장 파일의 (검증된) 확장자와 반드시 같게 한다.
func safeAttName(name, file string) string {
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || strings.ContainsRune(`<>:"|?*`, r) {
			return -1
		}
		return r
	}, name)
	if rs := []rune(name); len(rs) > 120 {
		name = string(rs[len(rs)-120:])
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(file), "."))
	if name == "" || name == "." {
		name = "첨부"
	}
	if strings.ToLower(strings.TrimPrefix(filepath.Ext(name), ".")) != ext {
		name += "." + ext
	}
	return name
}
func (s *Store) attPath(caseID, file string) (string, error) {
	if !reID.MatchString(caseID) || !reFile.MatchString(file) {
		return "", errors.New("잘못된 첨부 경로")
	}
	return filepath.Join(s.attDir(), caseID, file), nil
}

func openStore(dir string) (*Store, error) {
	s := &Store{dir: dir}
	for _, d := range []string{dir, s.attDir(), s.backupDir()} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, err
		}
	}
	b, err := os.ReadFile(s.dbPath())
	if errors.Is(err, os.ErrNotExist) {
		s.db = DB{Version: 1}
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &s.db); err != nil {
		// 손상된 파일은 덮어쓰지 않고 보존한다.
		bad := filepath.Join(dir, "db-damaged-"+time.Now().Format("20060102-150405")+".json")
		_ = os.WriteFile(bad, b, 0o600)
		return nil, fmt.Errorf("자료 파일(db.json)을 읽을 수 없습니다. 손상본을 %s 로 보존했습니다. backups 폴더의 최근 백업을 db.json으로 복사해 복구하세요: %w", filepath.Base(bad), err)
	}
	for _, c := range s.db.Cases {
		normalize(c)
	}
	return s, nil
}

func normalize(c *Case) {
	if c.Articles == nil {
		c.Articles = []string{}
	}
	if c.History == nil {
		c.History = []HistoryItem{}
	}
	if c.Fines == nil {
		c.Fines = []Fine{}
	}
	if c.Attachments == nil {
		c.Attachments = []Attachment{}
	}
}

// save: 호출자가 mu 를 잡고 있어야 한다. 임시 파일에 쓴 뒤 교체(원자적).
func (s *Store) save() error {
	b, err := json.Marshal(&s.db)
	if err != nil {
		return err
	}
	tmp := s.dbPath() + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync() // 정전에도 파일이 비지 않게 디스크까지 내려쓴다
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	// 백신·색인 프로그램이 파일을 잠깐 잡고 있으면 교체가 실패할 수 있어 몇 번 다시 시도한다.
	for i := 0; ; i++ {
		if err = os.Rename(tmp, s.dbPath()); err == nil || i >= 6 {
			return err
		}
		time.Sleep(120 * time.Millisecond)
	}
}

func (s *Store) find(id string) *Case {
	for _, c := range s.db.Cases {
		if c.ID == id {
			return c
		}
	}
	return nil
}

func (s *Store) maxMgmtNo(year string) int {
	max := 0
	for _, c := range s.db.Cases {
		if strings.HasPrefix(c.MgmtNo, year+"-") {
			var n int
			if _, err := fmt.Sscanf(c.MgmtNo[len(year)+1:], "%d", &n); err == nil && n > max {
				max = n
			}
		}
	}
	return max
}

func (s *Store) nextMgmtNo(year string) string {
	return fmt.Sprintf("%s-%04d", year, s.maxMgmtNo(year)+1)
}

func caseYear(c *Case) string {
	if len(c.ReceivedDate) >= 4 {
		return c.ReceivedDate[:4]
	}
	return time.Now().Format("2006")
}

// bumpStamp: 수정시각은 항상 이전 값보다 뒤가 되게 한다(PC 간 시계 차이로 내 수정이 묻히지 않도록).
func bumpStamp(prev string) string {
	now := time.Now().UTC()
	if t, err := time.Parse(time.RFC3339, prev); err == nil && !now.After(t) {
		now = t.Add(time.Second)
	}
	return now.Format(time.RFC3339)
}

// upsert: 첨부 목록은 서버가 관리하므로 클라이언트 값은 무시한다.
func (s *Store) upsertLocked(in *Case) *Case {
	normalize(in)
	now := nowStamp()
	old := s.find(in.ID)
	if old != nil {
		now = bumpStamp(old.UpdatedAt)
	}
	in.UpdatedAt = now
	in.Deleted = false
	if old != nil && !old.Deleted {
		in.CreatedAt = old.CreatedAt
		in.Attachments = old.Attachments
		if in.MgmtNo == "" {
			in.MgmtNo = old.MgmtNo
		}
		*old = *in
		return old
	}
	in.CreatedAt = now
	in.Attachments = []Attachment{}
	if in.MgmtNo == "" {
		in.MgmtNo = s.nextMgmtNo(caseYear(in))
	}
	if old != nil {
		*old = *in
		return old
	}
	s.db.Cases = append(s.db.Cases, in)
	return in
}

func (s *Store) deleteLocked(id string) bool {
	c := s.find(id)
	if c == nil || c.Deleted {
		return false
	}
	// 삭제 표식(톰스톤)만 남겨 합치기 때 삭제가 전파되도록 한다.
	*c = Case{ID: id, MgmtNo: c.MgmtNo, CreatedAt: c.CreatedAt, UpdatedAt: bumpStamp(c.UpdatedAt), Deleted: true}
	normalize(c)
	s.trashAtt(id)
	return true
}

func (s *Store) liveCases() []*Case {
	out := make([]*Case, 0, len(s.db.Cases))
	for _, c := range s.db.Cases {
		if !c.Deleted {
			out = append(out, c)
		}
	}
	return out
}

// ---- 백업 ----

type BackupInfo struct {
	Name  string `json:"name"`
	Size  int64  `json:"size"`
	Cases int    `json:"cases"`
}

func (s *Store) backupLocked(tag string) (string, error) {
	b, err := os.ReadFile(s.dbPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", nil
		}
		return "", err
	}
	list := s.backupNames()
	if tag == "" && len(list) > 0 {
		if prev, err := os.ReadFile(filepath.Join(s.backupDir(), list[0])); err == nil && sha256.Sum256(prev) == sha256.Sum256(b) {
			return "", nil // 변경 없음
		}
	}
	name := "db-" + time.Now().Format("20060102-150405")
	if tag != "" {
		name += "-" + tag
	}
	name += ".json"
	// 같은 초에 이미 만든 백업이 있으면 더 이전 상태인 그 백업을 그대로 둔다(덮어쓰지 않음).
	bf, err := os.OpenFile(filepath.Join(s.backupDir(), name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if errors.Is(err, os.ErrExist) {
		return name, nil
	}
	if err != nil {
		return "", err
	}
	_, err = bf.Write(b)
	if cerr := bf.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", err
	}
	// 자동 백업 30개, 그 밖(수동·합치기 전 등)은 종류별 10개까지 보관한다.
	kept := map[string]int{}
	for _, n := range s.backupNames() {
		t := ""
		if m := reBak.FindStringSubmatch(n); m != nil {
			t = m[1]
		}
		kept[t]++
		if limit := map[bool]int{true: 30, false: 10}[t == ""]; kept[t] > limit {
			_ = os.Remove(filepath.Join(s.backupDir(), n))
		}
	}
	return name, nil
}

// 최신순
func (s *Store) backupNames() []string {
	ents, _ := os.ReadDir(s.backupDir())
	var names []string
	for _, e := range ents {
		if reBak.MatchString(e.Name()) {
			names = append(names, e.Name())
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	return names
}

func (s *Store) backups() []BackupInfo {
	out := []BackupInfo{}
	for _, n := range s.backupNames() {
		p := filepath.Join(s.backupDir(), n)
		st, err := os.Stat(p)
		if err != nil {
			continue
		}
		info := BackupInfo{Name: n, Size: st.Size(), Cases: -1}
		if c, ok := s.bakCount[n]; ok {
			info.Cases = c
		} else if b, err := os.ReadFile(p); err == nil {
			var d DB
			if json.Unmarshal(b, &d) == nil {
				info.Cases = 0
				for _, c := range d.Cases {
					if !c.Deleted {
						info.Cases++
					}
				}
				if s.bakCount == nil {
					s.bakCount = map[string]int{}
				}
				s.bakCount[n] = info.Cases // 백업 파일은 바뀌지 않으므로 한 번만 센다
			}
		}
		out = append(out, info)
	}
	return out
}

func (s *Store) restoreLocked(name string) error {
	if !reBak.MatchString(name) {
		return errors.New("잘못된 백업 이름")
	}
	b, err := os.ReadFile(filepath.Join(s.backupDir(), name))
	if err != nil {
		return err
	}
	var d DB
	if err := json.Unmarshal(b, &d); err != nil {
		return fmt.Errorf("백업 파일이 손상되었습니다: %w", err)
	}
	if _, err := s.backupLocked("prerestore"); err != nil {
		return err
	}
	for _, c := range d.Cases {
		normalize(c)
		if !c.Deleted && len(c.Attachments) > 0 && reID.MatchString(c.ID) {
			s.untrashAtt(c.ID)
		}
	}
	s.db = d
	return s.save()
}

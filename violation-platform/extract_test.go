package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSampleHWP(t *testing.T) {
	dir := os.Getenv("HWP_SAMPLES")
	if dir == "" {
		t.Skip()
	}
	n := 0
	filepath.Walk(dir, func(p string, st os.FileInfo, err error) error {
		if err != nil || st.IsDir() || filepath.Ext(p) != ".hwp" {
			return nil
		}
		b, _ := os.ReadFile(p)
		txt, err := extractDoc("hwp", b)
		r := []rune(txt)
		if len(r) > 70 {
			r = r[:70]
		}
		t.Logf("%s: len=%d err=%v %q", filepath.Base(p), len(txt), err, string(r))
		n++
		return nil
	})
	for _, bad := range [][]byte{nil, []byte("x"), make([]byte, 5000)} {
		if _, err := extractDoc("hwp", bad); err == nil {
			t.Error("garbage accepted")
		}
		extractDoc("pdf", bad)
		extractDoc("docx", bad)
		extractDoc("xlsx", bad)
	}
}

package main

import (
	"os"
	"testing"
)

// 실제 공문으로 확인할 때: ODT_SAMPLE=파일경로 go test -run OdtTables -v
func TestOdtTables(t *testing.T) {
	p := os.Getenv("ODT_SAMPLE")
	if p == "" {
		t.Skip("ODT_SAMPLE 없음")
	}
	data, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	tabs, _ := odtTables(data)
	for _, g := range tabs {
		if len(g) > 4 && len(g[4]) > 0 && g[4][0] == "구분" {
			for _, row := range g[4:] {
				t.Log(len(row), row)
			}
			return
		}
	}
	t.Fatal("동(층)별개요 표를 찾지 못함")
}

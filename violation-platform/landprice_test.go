package main

import "testing"

func TestParseLandPrice(t *testing.T) {
	for _, c := range []struct {
		in    string
		price int64
		basis string
	}{
		{"개별공시지가(㎡당) 12,300원 (2025/01) 연도별보기", 12300, "2025년 01월"},
		{"개별공시지가 메뉴 안내@@개별공시지가 ( ㎡ 당 ) 1,234,000 원 (2026.1)", 1234000, "2026년 1월"},
		{"개별공시지가 2025년 기준 85,000원", 85000, ""},
		{"개별공시지가 열람 서비스", 0, ""},
		{"개별공시지가 5원", 0, ""},
		{"개별공시지가 열람 안내 완주군 고산면 성재리 562 지목 대 개별공시지가(㎡당) 12,300원", 0, ""},
	} {
		r := parseLandPrice(c.in)
		if c.price == 0 {
			if r != nil {
				t.Errorf("%q: want none, got %+v", c.in, r)
			}
			continue
		}
		if r == nil || r.Price != c.price || r.Basis != c.basis {
			t.Errorf("%q: got %+v", c.in, r)
		}
	}
}

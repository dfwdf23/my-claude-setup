package main

import "testing"

func TestResolvePNU(t *testing.T) {
	ok := map[string]string{
		"완주군 고산면 성재리 562번지 외 12필지": "5271036028105620000",
		"전북특별자치도 완주군 구이면 계곡리 산4-1": "",
		"완주군 봉동읍 둔산리 892-11":       "",
		"서울특별시 종로구 청운동 1-2":        "1111010100100010002",
		"완주군 고산면 성재리 산 193-1":      "5271036028201930001",
	}
	for a, want := range ok {
		r, err := resolvePNU(a)
		if err != nil {
			t.Errorf("%s: %v", a, err)
			continue
		}
		if len(r.PNU) != 19 || (want != "" && r.PNU != want) {
			t.Errorf("%s: got %s (%s)", a, r.PNU, r.Name)
		}
		t.Log(a, "→", r.PNU, r.Name, r.Lot)
	}
	for _, a := range []string{"성재리", "없는리 12", "중앙동 1"} {
		if r, err := resolvePNU(a); err == nil {
			t.Errorf("%s: expected error, got %+v", a, r)
		} else {
			t.Log(a, "→", err)
		}
	}
}

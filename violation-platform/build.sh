#!/usr/bin/env bash
# 윈도우용 단일 실행파일을 만든다. (-H=windowsgui: 검은 콘솔 창 없이 실행)
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H=windowsgui" -o "dist/위반건축물관리.exe" .
ls -lh dist

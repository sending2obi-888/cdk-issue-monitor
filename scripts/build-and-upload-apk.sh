#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[1/2] Building release Android APK..."
flutter -C "$PROJECT_ROOT/flutter_app" build apk --release "$@" || (
  cd "$PROJECT_ROOT/flutter_app" && flutter build apk --release "$@"
)

mkdir -p "$PROJECT_ROOT/releases"
cp "$PROJECT_ROOT/flutter_app/build/app/outputs/flutter-apk/app-release.apk" \
   "$PROJECT_ROOT/releases/cdk-issue-monitor.apk"

echo "[2/2] Uploading newly created APK to Google Drive..."
node "$PROJECT_ROOT/scripts/upload-apk-to-drive.mjs" "$PROJECT_ROOT/releases/cdk-issue-monitor.apk"

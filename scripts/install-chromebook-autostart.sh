#!/usr/bin/env bash
set -euo pipefail

# Installs CDK Issue Monitor as a systemd user service on ChromeOS Linux / Ubuntu
# on port 8090 (avoiding port 8080 if Preston Guest Scout is also running).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SERVICE_DIR="$HOME/.config/systemd/user"
mkdir -p "$SERVICE_DIR"

cat > "$SERVICE_DIR/cdk-issue-monitor.service" <<EOF
[Unit]
Description=CDK Issue Monitor Backend & Web App (Google Drive + Sheets Sync)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$PROJECT_ROOT/backend
ExecStart=$(command -v node) $PROJECT_ROOT/backend/server.mjs
Restart=always
RestartSec=5
Environment=PORT=8090

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now cdk-issue-monitor.service
echo "Installed and started cdk-issue-monitor.service on http://localhost:8090"

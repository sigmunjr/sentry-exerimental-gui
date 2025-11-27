#!/bin/bash

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_FILE="$SCRIPT_DIR/sentry-gui.service"
USER_NAME="$(whoami)"

echo "Generating systemd unit at $SERVICE_FILE"
echo "User: $USER_NAME"
echo "Serving from: $SCRIPT_DIR/public"

cat <<EOL > "$SERVICE_FILE"
[Unit]
Description=Sentry GUI Server
Requires=network-online.target
After=network-online.target

[Service]
Type=simple
User=$USER_NAME
WorkingDirectory=$SCRIPT_DIR/public
ExecStart=/usr/bin/python3 -m http.server 80
Restart=always
RestartSec=5s
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOL

echo "✅ Generated $SERVICE_FILE"


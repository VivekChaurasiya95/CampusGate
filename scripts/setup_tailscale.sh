#!/usr/bin/env bash
# ==============================================================================
# CampusGate - Tailscale Mesh VPN Setup for Cloud VM (Azure / AWS / Ubuntu)
# ==============================================================================
# Allows Docker containers (backend & vision-worker) to reach private-network
# RTSP/IP cameras (100.x.y.z Tailscale devices or 192.168.x.x subnet routes)
# without opening router ports.
# ==============================================================================
set -euo pipefail

echo "[1/3] Installing Tailscale..."
if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
else
  echo "Tailscale is already installed."
fi

echo "[2/3] Enabling Linux IP forwarding so Docker containers can route via tailscale0..."
sudo tee /etc/sysctl.d/99-tailscale.conf >/dev/null <<'EOF'
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
EOF
sudo sysctl -p /etc/sysctl.d/99-tailscale.conf

echo "[3/3] Connecting VM to Tailscale with subnet route acceptance (--accept-routes)..."
sudo tailscale up --accept-routes

echo ""
echo "Tailscale is active! Your VM's Tailscale IPv4 address:"
tailscale ip -4 || true
echo ""
echo "Next:"
echo "  - Phone IP Webcam: install Tailscale + IP Webcam on your phone, then add http://<phone-100.x-ip>:8080/video in CampusGate."
echo "  - Physical LAN RTSP camera: run 'tailscale up --advertise-routes=192.168.1.0/24' on a PC on the camera's Wi-Fi and approve the route in the Tailscale Admin Console."


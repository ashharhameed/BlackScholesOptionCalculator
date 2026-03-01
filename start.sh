#!/bin/bash

# ── GreeksLive — One command startup ──────────────────────────────────────────
set -e

GREEN='\033[0;32m'
CYAN='\033[0;36m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

echo -e "${CYAN}"
echo "  ██████╗ ██████╗ ███████╗███████╗██╗  ██╗███████╗"
echo "  ██╔════╝ ██╔══██╗██╔════╝██╔════╝██║ ██╔╝██╔════╝"
echo "  ██║  ███╗██████╔╝█████╗  █████╗  █████╔╝ ███████╗"
echo "  ██║   ██║██╔══██╗██╔══╝  ██╔══╝  ██╔═██╗ ╚════██║"
echo "  ╚██████╔╝██║  ██║███████╗███████╗██║  ██╗███████║"
echo "   ╚═════╝ ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝"
echo -e "                    L I V E${NC}"
echo ""

# ── Kill anything already on our ports ────────────────────────────────────────
echo -e "${YELLOW}► Clearing ports 8000 and 5173...${NC}"
fuser -k 8000/tcp 2>/dev/null && echo "  Killed process on 8000" || echo "  Port 8000 clear"
fuser -k 5173/tcp 2>/dev/null && echo "  Killed process on 5173" || echo "  Port 5173 clear"
sleep 1

# ── Backend setup ─────────────────────────────────────────────────────────────
echo ""
echo -e "${YELLOW}► Setting up backend...${NC}"
mkdir -p "$BACKEND_DIR"
cd "$BACKEND_DIR"

if [ -f "$ROOT_DIR/opc.py" ]; then
  cp "$ROOT_DIR/opc.py" "$BACKEND_DIR/main.py"
  echo -e "  ${GREEN}opc.py → backend/main.py${NC}"
fi

if [ ! -d "venv" ]; then
  echo "  No venv found — creating one..."
  python3 -m venv venv
  echo -e "  ${GREEN}venv created${NC}"
else
  echo "  venv exists, skipping creation"
fi

source venv/bin/activate
echo "  Checking Python dependencies..."
pip install -q fastapi uvicorn yfinance scipy numpy pydantic --upgrade
echo -e "  ${GREEN}Backend dependencies ready${NC}"

# ── Frontend setup ────────────────────────────────────────────────────────────
echo ""
echo -e "${YELLOW}► Setting up frontend...${NC}"
mkdir -p "$FRONTEND_DIR"
cd "$FRONTEND_DIR"

# Step 1 — Init Vite if needed (this overwrites src/)
if [ ! -f "package.json" ]; then
  echo "  No package.json found — initializing Vite project..."
  npm create vite@latest . -- --template react --yes 2>/dev/null || \
    echo y | npm create vite@latest . -- --template react
  echo -e "  ${GREEN}Vite project initialized${NC}"
else
  echo "  package.json exists, skipping Vite init"
fi

# Step 2 — Install deps
if [ ! -d "node_modules" ]; then
  echo "  Installing node_modules..."
  npm install --legacy-peer-deps
  echo -e "  ${GREEN}node_modules installed${NC}"
else
  echo "  node_modules exists, skipping install"
fi

if [ ! -d "node_modules/recharts" ]; then
  echo "  Installing recharts + react-is..."
  npm install recharts react-is --legacy-peer-deps --silent
  echo -e "  ${GREEN}recharts + react-is installed${NC}"
fi

# Step 3 — Patch vite.config.js
if ! grep -q "optimizeDeps" "$FRONTEND_DIR/vite.config.js" 2>/dev/null; then
  echo "  Patching vite.config.js..."
  cat > "$FRONTEND_DIR/vite.config.js" << 'EOF'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: ['recharts', 'react-is'],
  },
})
EOF
  echo -e "  ${GREEN}vite.config.js patched${NC}"
fi

# Step 4 — NOW copy our files (after Vite init so they don't get overwritten)
echo ""
echo -e "${YELLOW}► Copying source files...${NC}"
mkdir -p "$FRONTEND_DIR/src"

if [ -f "$ROOT_DIR/App.jsx" ]; then
  cp "$ROOT_DIR/App.jsx" "$FRONTEND_DIR/src/App.jsx"
  echo -e "  ${GREEN}App.jsx → frontend/src/App.jsx${NC}"
else
  echo -e "  ${RED}App.jsx not found in root!${NC}"
fi

# Clear default Vite CSS
> "$FRONTEND_DIR/src/index.css"
rm -f "$FRONTEND_DIR/src/App.css"
echo -e "  ${GREEN}Default CSS cleared${NC}"

# ── Launch both servers ───────────────────────────────────────────────────────
echo ""
echo -e "${YELLOW}► Starting servers...${NC}"

cd "$BACKEND_DIR"
source venv/bin/activate
uvicorn main:app --reload --port 8000 &
BACKEND_PID=$!

sleep 2

cd "$FRONTEND_DIR"
npm run dev &
FRONTEND_PID=$!

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}  GreeksLive is running!${NC}"
echo -e "${GREEN}  Frontend → http://localhost:5173${NC}"
echo -e "${GREEN}  Backend  → http://localhost:8000${NC}"
echo -e "${GREEN}  API Docs → http://localhost:8000/docs${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "  Press ${RED}Ctrl+C${NC} to stop everything"
echo ""

# ── Clean shutdown ────────────────────────────────────────────────────────────
cleanup() {
  echo ""
  echo -e "${YELLOW}► Shutting down GreeksLive...${NC}"
  kill $BACKEND_PID 2>/dev/null
  kill $FRONTEND_PID 2>/dev/null
  fuser -k 8000/tcp 2>/dev/null
  fuser -k 5173/tcp 2>/dev/null
  echo -e "${GREEN}  All processes stopped. Goodbye!${NC}"
  exit 0
}

trap cleanup SIGINT SIGTERM
wait

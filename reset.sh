#!/bin/bash

# ── GreeksLive — Nuclear Frontend Reset ───────────────────────────────────────
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"

echo -e "${RED}"
echo "  ███╗   ██╗██╗   ██╗██╗  ██╗███████╗"
echo "  ████╗  ██║██║   ██║██║ ██╔╝██╔════╝"
echo "  ██╔██╗ ██║██║   ██║█████╔╝ █████╗  "
echo "  ██║╚██╗██║██║   ██║██╔═██╗ ██╔══╝  "
echo "  ██║ ╚████║╚██████╔╝██║  ██╗███████╗"
echo "  ╚═╝  ╚═══╝ ╚═════╝ ╚═╝  ╚═╝╚══════╝"
echo -e "         FRONTEND RESET${NC}"
echo ""

echo -e "${YELLOW}► Killing any running Vite processes...${NC}"
fuser -k 5173/tcp 2>/dev/null && echo "  Killed port 5173" || echo "  Port 5173 clear"
pkill -f vite 2>/dev/null && echo "  Killed vite process" || echo "  No vite process found"
sleep 1

echo ""
echo -e "${YELLOW}► Nuking cache and node_modules...${NC}"
cd "$FRONTEND_DIR"
rm -rf node_modules .vite dist
echo -e "  ${GREEN}node_modules removed${NC}"
echo -e "  ${GREEN}.vite cache cleared${NC}"
echo -e "  ${GREEN}dist removed${NC}"

echo ""
echo -e "${YELLOW}► Reinstalling dependencies...${NC}"
npm install --legacy-peer-deps
echo -e "  ${GREEN}Base deps installed${NC}"

npm install recharts react-is --legacy-peer-deps
echo -e "  ${GREEN}recharts + react-is installed${NC}"

echo ""
echo -e "${YELLOW}► Patching vite.config.js...${NC}"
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

# Re-copy App.jsx in case it got wiped
if [ -f "$ROOT_DIR/App.jsx" ]; then
  cp "$ROOT_DIR/App.jsx" "$FRONTEND_DIR/src/App.jsx"
  echo -e "  ${GREEN}App.jsx restored${NC}"
fi

# Clear default CSS
> "$FRONTEND_DIR/src/index.css"
rm -f "$FRONTEND_DIR/src/App.css"

echo ""
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}  Frontend reset complete!${NC}"
echo -e "${GREEN}  Run ./start.sh to launch the app${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

#!/bin/bash

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Running reset..."
bash "$ROOT_DIR/reset.sh"

echo "Starting app..."
bash "$ROOT_DIR/start.sh"

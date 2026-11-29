#!/usr/bin/env bash
# Installs the boardroom for this user. Safe to run again.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODELS="$ROOT/tts/models"
RELEASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"

mkdir -p "$HOME/.local/bin" "$HOME/.claude/skills" "$MODELS"
ln -sfn "$ROOT/bin/board" "$HOME/.local/bin/board"
ln -sfn "$ROOT/bin/board-tts" "$HOME/.local/bin/board-tts"
ln -sfn "$ROOT/skills/ux-critique" "$HOME/.claude/skills/ux-critique"

command -v uv >/dev/null || brew install uv
for file in kokoro-v1.0.onnx voices-v1.0.bin; do
  [[ -f "$MODELS/$file" ]] || curl -sSLf -o "$MODELS/$file" "$RELEASE/$file"
done

# Hands-free listening helper. The libc++ flags work around stale headers some Command Line Tools installs leave behind.
SDK="$(xcrun --show-sdk-path)"
swift build -c release --package-path "$ROOT/ears" --build-system native \
  -Xcxx -nostdinc++ -Xcxx -isystem -Xcxx "$SDK/usr/include/c++/v1"
"$ROOT/ears/.build/release/board-ears" --download

claude plugin marketplace add "$ROOT" 2>/dev/null || claude plugin marketplace update boardroom
claude plugin install boardroom-voice@boardroom

echo "Installed. In a project: copy templates/board.md to .claude/board.md, edit it, then run: board"

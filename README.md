# Boardroom

A spoken boardroom for Claude Code. You talk to a facilitator and a board of specialists (Product, Engineering, UX, or whoever a project defines). They answer out loud in different voices and challenge each other. When you're ready, the same session plans in the repo, and nothing is implemented until you approve the plan on screen.

The boardroom *is* Claude Code, not a layer on top of it, so it has the project's CLAUDE.md, skills, tickets, memory and code.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| `bin/board` | linked to `~/.local/bin/board` | Starts `claude` in plan mode with the facilitator instructions and `BOARDROOM=1` |
| `facilitator.md` | appended to the system prompt by `board` | Turn format, `<spoken>` blocks, brevity, authority rules |
| `plugins/boardroom-voice` | installed plugin (mod) | Speaks `<spoken who voice>` blocks, announces approvals and questions, blocks destructive commands. **Does nothing unless `BOARDROOM=1`.** |
| `tts/server.py` | started in the background by `board` | Local Kokoro speech on `127.0.0.1:8880`; `board-tts status`, `board-tts stop`, `board-tts say <voice> <text>` |
| `skills/ux-critique` | linked to `~/.claude/skills/ux-critique` | A general UX-critique skill any board can use |
| `templates/board.md` | copied per project to `.claude/board.md` | The project's board: role, skill, voice, push-back points |

## Install

Requires macOS, Claude Code, and Homebrew (the installer adds `uv` and downloads the Kokoro model, about 340 MB).

```bash
git clone https://github.com/mdebashi/boardroom ~/workspace/boardroom
cd ~/workspace/boardroom && ./install.sh
```

## Use

In a project: copy `templates/board.md` to `.claude/board.md` and edit it. Then:

```bash
board          # then /voice inside the session; hold Space to talk
```

## Safety

- Implementation needs the on-screen plan approval. A spoken "yes" is never approval.
- In board sessions, the mod hard-blocks `rm -rf`, `git push --force`, `git reset --hard`, `git clean -f`, `prisma migrate reset` / `db drop`, `--accept-data-loss`, `DROP` / `TRUNCATE`, `sudo` and `chmod -R 777`.
- A missing spoken summary is announced, not skipped silently. A speech failure shows a toast.

## Known limits (Phase 1)

- Input is push-to-talk `/voice` (terminal). No talking over it to interrupt.
- Voices: Kokoro ids (`bm_george`, `bf_emma`, `bm_lewis`, `bf_isabella`, `bm_fable`, ...) or macOS voice names. If Kokoro is down, a toast says so and system voices are used.
- Kokoro adds about 1.5 s before the first line plays. A new prompt stops Kokoro playback; system-voice speech can't be stopped.
- The mod API is early access and may change between Claude Code releases.

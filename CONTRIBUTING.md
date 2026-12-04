# Contributing to Hive

Thanks for taking a look. Hive is young, and feedback from people who run Claude Code agents in
parallel is the most useful thing you can give it.

## Ways to help

- **Open an issue** for a bug, a rough edge or an idea. Say what you expected, what you saw, your
  OS and your Claude Code version (`claude --version`).
- **Linux support** is the biggest open item on the [roadmap](README.md#roadmap). If you run Linux,
  testing and patches there are very welcome.
- **Pull requests** are welcome. For anything larger than a small fix, open an issue first so we
  can agree on the approach.

## Working on Hive

```bash
pnpm install
pnpm demo         # invented sessions, no Claude Code needed (UI on http://127.0.0.1:5174)
pnpm dev          # your real sessions, the server reloads on every change
pnpm test
pnpm typecheck
```

- Tests use synthetic fixtures only. Never commit real transcripts, session files or anything
  from your own `~/.claude`.
- Hive is localhost-only by design. Changes that touch the server's guards, the approval hook or
  the embedded terminal need a note in the PR on how they keep the
  [security model](README.md#security-model) intact.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`,
  `docs:`...).

## Code of conduct

Be kind and assume good intent. Critique the code, never the person.

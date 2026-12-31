# Working in this repo

## Checking your work

- After an edit, run `npm run typecheck`. It catches the same type errors as a build for a fraction of the CPU and memory.
- Run `npm run test:offline -w apps/web` for tests that need no network. New offline tests go in `apps/web/tests/*.test.ts`. `npm test` also runs the live publisher checks.
- Run `npm run build` once, before you commit or hand off, or when you change something only a build exercises: `next.config.ts`, dependencies, routes, fonts or static rendering.
- Lint the files you changed (`npx eslint <files>` from `apps/web`), not the whole app.
- Run one dev server at a time. If port 3000 is taken, use the server that is already running.

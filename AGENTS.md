# Repository Guidelines

## Project Structure & Module Organization
- `src/functions/`: Azure Function entrypoints (e.g., `whatsapp.ts`, `line.ts`).
- `src/lib/`: shared logic (AI orchestration, DB access, file helpers).
- `src/types/`: TypeScript domain types.
- `dist/`: compiled output from `tsc`.
- `host.json`, `local.settings.json`: Azure Functions runtime and local config.
- `__blobstorage__`, `__queuestorage__`, `__azurite_db_*`: local Azurite storage artifacts.

## Build, Test, and Development Commands
- `npm run build`: compile TypeScript into `dist/`.
- `npm run watch`: compile in watch mode for local dev.
- `npm run clean`: remove `dist/`.
- `npm run start`: run Azure Functions locally (`func start`); uses `local.settings.json`.
- `npm run test`: currently a placeholder (`No tests yet...`).

## Coding Style & Naming Conventions
- Language: TypeScript (CommonJS output).
- Indentation: 2 spaces; keep line lengths reasonable and favor clear naming.
- Files: `camelCase.ts` for utilities (e.g., `getProjectOutline.ts`).
- Types/interfaces: `PascalCase` in `src/types/`.
- Prefer small, focused modules under `src/lib/` with explicit exports.

## Testing Guidelines
- No test framework is wired yet.
- If you add tests, co-locate under `src/` (e.g., `src/lib/db/users.test.ts`) or create a `tests/` folder and update `npm run test`.
- Keep test names descriptive and reflect behavior (e.g., `users.getById returns null when missing`).

## Commit & Pull Request Guidelines
- Git history is not available in this repo, so no existing commit convention is visible.
- Suggested commit style: Conventional Commits (`feat:`, `fix:`, `chore:`).
- PRs should include: a concise description, linked issue (if any), and steps to verify.
- If changes affect integrations (Azure Functions, DB, LLM tools), include notes on local setup and validation.

## Security & Configuration Tips
- Keep secrets in `local.settings.json` for local runs and do not commit them.
- Review connection strings and AI provider keys before sharing logs or screenshots.

## Rules
• 質問には、まず質問に対して回答をすること。実装に進む必要はない。
• 実装をする前に必ず実装プランを立てて、そのプランで進めていいかどうかを確認し、指示を仰いでから実装に進むこと。

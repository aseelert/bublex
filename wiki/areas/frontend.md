# Frontend

React + TypeScript app in [frontend/src](../../frontend/src/main.tsx), built with Vite.

- Routes and providers: [App.tsx](../../frontend/src/App.tsx). Main workspace: [MainPage.tsx](../../frontend/src/components/MainPage.tsx).
- `components/` is grouped by feature: `account-page`, `accounts`, `activities`, `ai`, `auth`, `home`, `notes`, `opportunities`, `search`, `settings`, `statistics`, `today`, `goals`, `manager-report`, `common` (shared widgets such as `AiBubbles`, `ModalDialog`).
- API client: [services/api/](../../frontend/src/services/api/client.ts), one `*.api.ts` per backend resource, kept in step with the REST shape; shared types in [types/index.ts](../../frontend/src/types/index.ts).
- State: TanStack Query ([hooks/queries](../../frontend/src/hooks/queries/useAccountsQuery.ts)), contexts ([LayoutContext.tsx](../../frontend/src/contexts/LayoutContext.tsx)), hooks such as [useFeatureFlags.ts](../../frontend/src/hooks/useFeatureFlags.ts).
- Pure logic with tests lives in `utils/`.
- Two layouts: *Bubble* (default) and *Insights*; the Mac app and the browser must behave alike ([design rules](../../.claude/rules/design.md)).
- `frontend/dist` is tracked and rebuilt only in dedicated PRs.

Talks to the backend REST API described in [Ways in](../ways-in.md).

## Sources
- frontend/src/main.tsx
- frontend/src/App.tsx
- frontend/src/components/MainPage.tsx
- frontend/src/services/api/client.ts
- frontend/src/types/index.ts
- frontend/src/hooks/queries/useAccountsQuery.ts
- frontend/src/contexts/LayoutContext.tsx
- frontend/src/hooks/useFeatureFlags.ts
- .claude/rules/design.md

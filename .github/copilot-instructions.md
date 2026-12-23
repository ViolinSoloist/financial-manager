# Financial Manager

## Current repository state

The repository has a Vite and TypeScript foundation with a responsive HTML/CSS dashboard, client-side page navigation, pure finance calculations, and a transaction workflow. Users can add dynamic income and expenses with optional times, manage recurring commitments and one-time items on the Accounts and subscriptions page, and choose eligible fixed items for manual transactions. Subscriptions and opted-in fixed income generate idempotent transactions on due cycles; all local transaction and template data is validated and stored in the browser. Search, Firebase synchronization, and authentication remain later steps.

Keep the existing design as a visual reference while building features in separate, verifiable increments. Do not add a UI framework or connect external services unless the owner asks for them.

## Product objective

Build a Portuguese-language, single-user-oriented personal financial manager for a middle-aged Brazilian client. The interface must be intuitive, fast, and comfortable to understand rather than feature-dense.

The system tracks:

- fixed and dynamic income;
- fixed and dynamic expenses;
- available balances and emergency reserves;
- investments at potentially different institutions and rates;
- historical trends and statistics;
- spending goals/plans.

The application should work on desktop and mobile and is intended to become a Progressive Web App. Firebase Authentication and Cloud Firestore are planned for later private synchronization across devices. Do not implement authentication, persistence, or external services without an explicit implementation step or user requirement.

## Planned architecture

The stack specified by the project owner is HTML, CSS, and TypeScript, without a UI framework. Vite serves and builds the app; domain types and pure calculations live in `src/domain`, and page navigation starts in `src/main.ts`.

Organize the implementation around these three areas when code is created:

- **Home:** a basic, high-level summary with useful period views (daily, weekly, monthly, or longer) and a prominent route to quick entry/editing.
- **Control:** add and remove income and expenses; separate fixed from dynamic entries; manage fixed-payment frequency and payment status; maintain investments and their yields.
- **Statistics:** visualize income, expenses, investments, trends, anomalies, and savings goals. Include understandable, actionable feedback.

Keep feature boundaries visible to the user without unnecessarily increasing navigation complexity. Use direct home-page actions for frequent daily updates.

## UI and domain conventions

- User-facing text, labels, validation messages, and financial terminology must be in Portuguese.
- Favor a calm blue palette and a clean visual style. The design should be original and not resemble a generic AI-generated dashboard.
- Prioritize readable typography, comfortable font sizes, clear contrast, and low cognitive load. The client is the primary user.
- Desktop and mobile are the initial priorities. The project explicitly requests adaptive layout rather than merely shrinking desktop layouts. Recheck key flows on both narrow and wide screens.
- Snoopy-inspired personalization is optional and secondary; do not use copyrighted artwork or external assets unless the owner approves a licensed source.
- Fixed expenses and income may have recurrence: daily, weekly, monthly, semiannual, annual, or another specified interval.
- Fixed entries should indicate whether the next occurrence is pending or has been satisfied.
- Dynamic entries are normally recorded manually.
- An emergency reserve may be restricted from ordinary spending. If investment classes are modeled, separate reserve, investable balance, and contributed principal/yield concepts clearly.
- Financial calculations must be based on explicit amounts and percentages; avoid silently rounding or mixing unformatted currency values.
- Charts and plans should remain understandable: label periods, distinguish income from expense, and explain anomalies or trends in plain Portuguese.

## Build, test, and lint

- Development server: `npm run dev`.
- Production build and type-check: `npm run build`.
- Type-check only: `npm run typecheck`.
- Test suite: `npm test`.
- Single test file: `npm test -- src/domain/calculations.test.ts`.
- Watch tests: `npm run test:watch`.
- Lint: not configured.

## Implementation discipline

Do not implement the entire specification at once. Finish small, coherent feature groups and verify them before starting the next.

For a new feature, preserve the owner's distinction between fixed and dynamic financial entries and the home/control/statistics navigation model. Add Firebase only when authentication and synchronization are explicitly part of the implementation step.

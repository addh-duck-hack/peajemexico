# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

PeajeMexico is a two-service web app for calculating Mexican highway toll ("caseta") costs for routes with multiple destinations, backed by INEGI's toll API. It consists of:

- `app-angular/` — Angular 20 (zoneless, standalone components) frontend
- `backend/` — Express + MongoDB (Mongoose) API that proxies/authenticates requests to the external INEGI toll-cost service and handles auth/mail

Both services are containerized independently and composed via `docker-compose.yml` (Angular behind Nginx on host port 105, backend on host port 106 mapped to container port 5000).

**Product direction (in progress, not yet reflected in code):**
- Target production domain is **peajesmx.com** (superseding the earlier "peajesmexico.com" idea). No code currently hardcodes either domain, but when deployment/CORS/email-link config is touched, use `peajesmx.com`.
- Access model is moving from fully closed (every calculation requires a registered/authenticated user) to open: any visitor can run the core toll calculation, with new premium features reserved for registered users. The specific premium features aren't defined yet — confirm with the user before assuming what's gated. **Backend done (2026-07-29):** `destination.routes.js` (`GET /:search`) and `route.cost.routes.js` (`POST /calculate`, `POST /details`) no longer require `verifyToken` — they're public, rate-limited to 30 req/10min per IP via `tollCalculatorRateLimiter` (`middleware/rateLimitMiddleware.js`). Same limit applies to anonymous and authenticated callers for now (no premium differentiation yet). `user.routes.js` is mounted (`/api/ds/users`) and the login flow is live. **Frontend done (2026-08-02):** the calculator page lives at `pages/price-calculator/price-calculator.ts`, routed at `/calcular-mi-ruta` (no `/dashboard` route exists anymore — the old `pages/dashboard/` tree — `dashboard.ts` wrapper, `home-dashboard`, `history-dashboard` — was leftover admin-style chrome from a different project and was deleted entirely, along with `shared/components/dashboard/detail-cost-item` which was relocated to `pages/price-calculator/detail-cost-item` since it's only used there). The navbar and home-page "Calcular mi ruta" CTAs route to `/calcular-mi-ruta`; after a successful login (or when an already-authenticated visitor lands on `/login`), `auth/login/login.ts` redirects to `/calcular-mi-ruta` as well. `price-calculator.ts` doesn't redirect guests when there's no valid session token — it just calls the public endpoints with an empty bearer token. The navbar (`shared/components/navbar/navbar.ts`) reflects session state directly via `UserService.sessionUser`: logged-out visitors see a "Calcular mi ruta" CTA (or "Iniciar sesión" when already on `/calcular-mi-ruta`), logged-in visitors see a "Hola, {nombre}" button that opens a small menu with "Cerrar sesión". The Angular `InegiService` still always sends an `Authorization: Bearer <token>` header (empty string for guests) — harmless since the backend doesn't require it.

## Commands

### Frontend (`app-angular/`)
Run from inside `app-angular/`:
- `npm start` / `ng serve` — dev server at `http://localhost:4200`
- `npm run build` — production build to `dist/`
- `npm run watch` — dev build with `--watch`
- `npm test` / `ng test` — Karma/Jasmine unit tests
- `ng test --include='**/some.spec.ts'` — run a single spec file
- `ng generate component path/to/name` — scaffold a new standalone component

### Backend (`backend/`)
Run from inside `backend/`:
- `npm start` — starts the API with `node server.js`
- No lint/test scripts are configured (`npm test` is a placeholder that exits with an error)
- Uses **Mongoose 9** (MongoDB driver 7.x, Node ≥20.19): `pre` hooks are `async function () {}` with no `next()` (throw to abort), and use `{ returnDocument: "after" }` instead of the deprecated `{ new: true }` on `findOneAndUpdate`/`findByIdAndUpdate`.
- Requires a `.env` file (see `.env.example`) — the server throws on startup if `MONGO_URL_GLOBAL`, `CORS_ALLOWED_ORIGINS`, or any required `JWT_*` var is missing/invalid (`JWT_SECRET` must be ≥32 chars)

### Docker
- `docker-compose up --build` from the repo root builds and runs both services together (frontend on `:105`, backend on `:106`).

## Architecture

### Backend request flow
`backend/server.js` wires global middleware (`cors`, `helmet`, JSON body parsing) and mounts routers under `/api/ds/...`. Route handlers follow a consistent middleware chain: rate limiter → payload validator (`middleware/validationMiddleware.js`) → auth (`verifyToken` / `authorizeRoles` / `authorizeSelfOrRoles` / `authorizeSelf` from `middleware/authMiddleware.js`) → handler. All error responses go through the shared `sendError(res, status, code, message, details)` helper in `utils/httpResponses.js`, producing a uniform `{ ok: false, error: { status, code, message, details? } }` shape.

**Currently mounted routes** (see `server.js`): `mail.routes.js` (`/api/ds/mail`), `destination.routes.js` (`/api/ds/destination`), `route.cost.routes.js` (`/api/ds/route/cost`), `user.routes.js` (`/api/ds/users`) — the login/register/verify/reset-password flow is live and matches the frontend's `UserService`. `upload.routes.js` exists and is fully implemented but is still **commented out** in `server.js` — check there before assuming it's live. `openapi.yaml` documents `/api/users/...` (no `/ds` prefix), which doesn't match the live mount; don't treat it as ground truth without cross-checking `server.js`.

**Auth model**: JWTs are signed/verified in `utils/jwt.js` with four distinct token types (`access`, `email_verification`, `reset_password`, `email_preferences`) that are mutually rejected by each verify function — a token minted for one purpose cannot be used for another. Access and reset-password tokens also carry a `pv` claim matching the user's `passwordVersion` (incremented on every password change, `models/user.model.js`): `verifyToken` looks the user up on every request and rejects with `401 TOKEN_REVOKED` if the account is gone or `pv` no longer matches (so a password change/reset logs out every session), and takes the role from the DB, not the token. Reset links are single-use via the atomic `User.resetPasswordIfVersion`. Tokens without `pv` count as version 0. Roles are `super_admin` and `customer` (`middleware/authMiddleware.js`'s `ROLES`); `authorizeSelfOrRoles`/`authorizeSelf` let a user act on their own resource without needing an elevated role.

**Welcome email / unsubscribe**: the first successful `GET /users/verify` fires a non-blocking welcome email (`buildWelcomeEmail` in `utils/emailTemplates.js`). Its footer (and `List-Unsubscribe` header) links to the frontend page `/baja?token=...` (`auth/unsubscribe/`), carrying a long-lived `email_preferences` token (`JWT_EMAIL_PREFERENCES_EXPIRES_IN`, optional, default `365d`). That page first asks `POST /users/email-preferences/status` and renders according to the result — subscribed (offer unsubscribe), unsubscribed (offer re-subscribe), or `404 USER_NOT_FOUND` (account already deleted: show that and a link to `/login?form=register`). All actions are token-authorized and session-less: `POST /users/email-preferences/unsubscribe` / `subscribe` (toggle `emailOptOut` on the user, account kept) and `POST /users/email-preferences/delete-account` (deletes the user; `customer` role only). Any future informational/promotional email must skip users with `emailOptOut` and pass `unsubscribeUrl` to `renderLayout`; transactional emails the user requests (verification, password reset) ignore the flag.

**User admin (`/admin/usuarios`)**: `pages/admin/admin-users-list` (super_admin only) lists users via `GET /users` (name, email, role, `createdAt`, `isVerified`, `emailOptOut`, `welcomeEmailSentAt`) and offers one per-row action depending on state: `POST /users/:id/send-verification-email` for unverified accounts (fresh token) or `POST /users/:id/send-welcome-email` for verified ones (refused with 409 if the user opted out). Both await the SMTP result (`502 EMAIL_SEND_FAILED` on failure). `welcomeEmailSentAt` is set by `sendWelcomeEmail` on both the automatic and manual send; users verified before the welcome email existed have it `null` ("Pendiente"). Other `user.routes.js` routes (`PUT /:id`, `GET /:id`, `DELETE /:id`) still reference the nonexistent `ROLES.STORE_ADMIN` and fail with `500 RBAC_CONFIGURATION_INVALID` for non-self callers.

**INEGI integration**: `destination.routes.js` and `route.cost.routes.js` are thin authenticated proxies to the external INEGI API — they build `application/x-www-form-urlencoded` requests using `INEGI_*` env vars (URL, API key, response type, projection, etc.) and pass through the JSON response wrapped as `{ ok, message, inegi }`. The fetch + error mapping is shared in `utils/inegi.js`: requests time out after `INEGI_TIMEOUT_MS` (default 15000) and upstream failures map to `503 INEGI_UNAVAILABLE` (connection failed/closed), `504 INEGI_TIMEOUT`, or `502 INEGI_API_ERROR`/`INEGI_INVALID_RESPONSE` (non-2xx or non-JSON reply) — never a generic 500.

**Image uploads**: `middleware/imageUploadMiddleware.js` accepts a file into memory via `multer`, then re-validates it by actual decoded content (via `sharp`, not just mimetype) and re-encodes it to strip unexpected payloads before writing to disk with a random filename. `utils/uploads.js` resolves the writable uploads directory, preferring `UPLOADS_DIR` and falling back to `/tmp/media-uploads`.

**CORS**: origins are strictly allow-listed via `CORS_ALLOWED_ORIGINS`; a separate `CORS_ALLOW_LOCAL_DEV=true` flag additionally allows a fixed set of localhost ports (4200/4201/3000/3001/5173) and requests with no `Origin` header — this flag should stay `false` in production.

### Frontend structure
Standalone Angular components (no NgModules), zoneless change detection, lazy-loaded routes (`app.routes.ts`) via `loadComponent`. Layout:
- `app/pages/` — routed top-level pages (`home`, `about-us`, `contact-us`, `services`, `price-calculator` — the toll calculator, routed at `/calcular-mi-ruta`)
- `app/auth/` — `login`, `reset-password`, `validate-email`, `unsubscribe` (routed at `/baja`) flows
- `app/shared/components/` — reusable UI (navbar, footers, carousels, skeleton loaders)
- `app/shared/interfaces/` — TypeScript interfaces mirroring backend response shapes
- `app/interceptors/` — `sessionExpiredInterceptor` (registered in `app.config.ts`): on a backend 401 with `TOKEN_REVOKED`/`TOKEN_INVALID_OR_EXPIRED`/`TOKEN_INVALID_ROLE` for the *current* session token, clears the session and, if on `/admin/**`, sends the user to `/login?sesion=expirada` (the login page shows a notice). The error is re-thrown so components still handle it. On app start `app.ts` calls `UserService.refreshSession()`, which hits `GET /users/me` (backend: current user, behind `verifyToken`, declared before `GET /:id`) to confirm the stored session is still valid — a revoked token is cleared by the interceptor; network/5xx errors keep the session — and refreshes the stored name/role. It's called from `app.ts`, not `UserService`'s constructor, because the interceptor injects `UserService` (circular DI).
- `app/services/` — `UserService` (session/auth, backed by `localStorage` under `environment.localStorageName`, with JWT expiry checked client-side by decoding the payload) and `InegiService` (destination search + route cost calculation, both requiring a bearer token from the session)

Environment config lives in `src/environments/environment*.ts` (imported via the `@environments/*` TS path alias) and defines `urlbackend`, `companyName`, `companySlogan`, and `localStorageName`. Styling uses Tailwind CSS v4 (`@tailwindcss/postcss`) plus `@tailwindplus/elements`; route maps use `leaflet`.

## Working across the two services

Backend and frontend are developed and versioned together in this repo but deployed as separate containers with no shared code/types — when changing an API contract, update both the Express route and the corresponding Angular service/interface by hand, and check `backend/openapi.yaml` for drift (it documents `/api/users/...` paths that don't match the live `/api/ds/...` mount prefix, so don't treat it as ground truth without cross-checking `server.js`).

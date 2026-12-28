# Strangersly

A self-hosted random video and text chat starter for adults (18+), built with React, Vite, Node.js, Express, Socket.IO, WebRTC and SQLite.

## Features

- Email/password registration and login (bcrypt password hashing, JWT sessions)
- Random one-to-one matchmaking
- Instant free matchmaking
- Optional country filter and shared-interest matching
- Free region and language matching
- Text chat over Socket.IO
- Peer-to-peer video/audio using WebRTC
- Camera and microphone controls
- Report and block actions
- Responsive dark UI

## Requirements

- Node.js 20 or newer (LTS recommended)
- npm 10 or newer
- A modern browser with camera/microphone support for video

## Run locally

1. Extract the ZIP and open the `strangerly` folder in VS Code.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Create the server environment file:

   - Copy `server/.env.example` to `server/.env`.
   - Replace `JWT_SECRET` with a long random secret (at least 32 random characters).
   - For local development, `CLIENT_ORIGIN=http://localhost:5173` is correct.

4. Start both frontend and backend:

   ```bash
   npm run dev
   ```

5. Open **http://localhost:5173**.

The SQLite database is created automatically at `server/data/strangerly.sqlite` the first time the server starts.

## Test with two people

- Open the site in two separate browsers or use a normal window and an incognito window.
- Register two different accounts.
- Press **Find someone** in both sessions.
- For text chat, select Text before matching.
- For video, allow camera and microphone access.

For video testing on one computer, browsers may allow camera access on localhost. To test across devices, deploy over HTTPS.

## Video connectivity: STUN and TURN

The app uses public Google STUN servers to discover peer network routes. STUN alone does **not** guarantee that every pair of networks can connect. For reliable production calls, configure a TURN relay (for example, a managed TURN provider or a self-hosted coturn server) and add its `urls`, `username`, and `credential` to `ICE_SERVERS` in `client/src/App.jsx`.

Never put long-lived TURN credentials in a public repository. Use short-lived credentials from a backend endpoint for a production deployment.

## Production deployment outline

1. Deploy the Node server to a host that supports persistent WebSocket connections.
2. Use a persistent disk/volume for `server/data/strangerly.sqlite`, or migrate to PostgreSQL for multi-instance production.
3. Build the frontend with `npm run build` in the project root.
4. Serve `client/dist` from a static host or configure the backend/reverse proxy to serve it.
5. Set `CLIENT_ORIGIN` to your exact HTTPS frontend origin and set a strong `JWT_SECRET`.
6. Configure HTTPS, rate limits, request logging, backups, moderation workflows and TURN.

## GitHub Pages deployment

The repository includes `.github/workflows/deploy-pages.yml`. Push to `main` to build `client/dist` and deploy it to GitHub Pages automatically.

1. Create a GitHub repository with the name `strangerly` under the `strangerly` GitHub account.
2. Push this project to the repository's `main` branch.
3. Open `Settings > Pages`.
4. Under **Build and deployment**, select **GitHub Actions**.
5. Add optional repository variables:
   - `VITE_API_BASE_URL`: the HTTPS URL of the separately hosted backend, for example `https://api.example.com`
   - `VITE_SOCKET_URL`: the Socket.IO server URL, usually the same backend origin
6. Run or re-run the **Deploy Strangersly to GitHub Pages** workflow.
7. Open `https://strangerly.github.io/`.

GitHub Pages cannot run Express, Socket.IO, SQLite, authentication, or WebRTC signaling. Keep the frontend on Pages and host the Node server separately on a persistent WebSocket-capable service. Free-tier options include Render, Railway trial credit, Fly.io, or a VPS free tier. SQLite is suitable for a small single-server deployment; use PostgreSQL for a durable multi-instance deployment. GitHub Pages and a backend host must both use HTTPS.

## Security baseline added

- Helmet security headers and removal of the Express technology header
- Exact-origin allowlist for browser API and Socket.IO connections
- Request-size limits and API/authentication rate limits
- Shorter two-hour JWT lifetime; production startup fails if JWT_SECRET is missing or shorter than 32 characters
- Basic per-socket limits for matching, chat messages and WebRTC signaling
- WebRTC signaling payload size checks
- Password minimum raised to 12 characters

These controls reduce common risks but do not make any public website impossible to hack. Keep dependencies updated, use HTTPS, protect deployment secrets, monitor logs, back up the database and perform an independent security review before launch.

## Important limitations before public launch

This is a functional MVP starter, not a fully hardened public service:

- There is no admin moderation dashboard yet. Reports are stored in SQLite for an operator to review directly.
- Email verification, password reset, account deletion, secure HttpOnly session cookies, CSRF protections, retention policies, abuse detection and a moderation dashboard are still needed before public launch. The current browser token storage uses localStorage, which increases impact if a cross-site scripting bug occurs.
- The 18+ checkbox is self-attestation, not age verification. Do not advertise this as verified age protection. Obtain legal advice and implement appropriate age assurance and safeguarding before opening to the public.
- Add a real moderation/on-call process and clear community rules.
- The current SQLite setup is intended for one server instance. Use PostgreSQL and a shared matchmaking adapter for horizontal scaling.
- The sample matching queue is in memory and clears when the server restarts.
- Random video chat can expose personal information. Remind users not to share addresses, phone numbers, passwords or financial details.
- Never deploy without HTTPS. Browsers generally require a secure context for camera/microphone access.

## API overview

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/me`
- `PUT /api/me/preferences`
- `POST /api/safety/report`
- `POST /api/safety/block`
- `GET /api/health`

Socket events include `find-partner`, `cancel-search`, `next-partner`, `matched`, `chat-message`, `webrtc-offer`, `webrtc-answer`, `webrtc-ice`, and `partner-left`.

## License

Use and modify this starter for your own project. Add a license file if you plan to distribute it.


## Admin dashboard and report evidence

Set `ADMIN_USER_IDS` in the server environment to a comma-separated list of administrator user IDs. Sign in with one of those accounts; the Admin button appears in the app. Admin APIs use the signed-in account and server-side allowlist, not a browser-exposed admin key. Protect the administrator email account with a unique password and secure email access.

The video safety flow displays a notice before a user starts video chat. While a video chat is active, the browser keeps a small rolling buffer of recent frames from the remote video in memory. It does not upload or persist those frames during the call. If a participant submits a report, the closest available frame from about two seconds before opening the report is attached to that report and stored privately under the server data directory. Evidence is only accessible to allowlisted admins through the authenticated dashboard. Configure a persistent, access-restricted disk for `DB_DIR`; back it up securely and define a short retention/deletion policy before public launch. This feature may not capture a frame on some browsers or if the remote video is not ready.

A report marked as sexual content/suspected nudity triggers a 24-hour temporary safety hold and moves the report to `needs_confirmation`. An administrator must review the report and explicitly confirm a permanent ban or dismiss the report. This is **report-triggered triage, not automatic visual nudity detection**. No computer-vision detector is bundled or claimed. To add automated frame classification, integrate a vetted moderation provider server-side, document it in the privacy notice, test false positives/appeals, and keep the human confirmation step.

Evidence images can contain sensitive personal data. Obtain legal/privacy review for the countries where the service operates, disclose capture and retention clearly before video use, restrict admin access, and delete evidence when no longer necessary.

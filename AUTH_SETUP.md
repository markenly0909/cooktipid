# CookTipid account setup

The site uses a Node.js/Express API for account registration, login, and logout. The API connects to the MongoDB deployment you provide; it does not create or provision a MongoDB server or cluster.
Visitors must log in or register before the app content is shown. Logging out returns them to the full-screen account page.

## Run locally

1. Install Node.js 20.19 or newer.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` to your MongoDB connection string. The database name can be part of the URI; use a MongoDB database user with access to that database.
4. Replace `JWT_SECRET` with a random secret of at least 32 characters. Keep `.env` private and never commit it.
5. Install dependencies and start the app:

   ```sh
   npm install
   npm start
   ```

6. Open `http://localhost:3000`.

The application creates a `cooktipidusers` collection and a unique email index in the database named by your connection string when it starts. This is application data setup only; it does not provision a MongoDB server or cluster.

## Deploy

Deploy this project as a Node.js service, configure `MONGODB_URI`, `JWT_SECRET`, `PORT` (if required by the host), and `NODE_ENV=production` in the hosting provider's environment settings, and serve it over HTTPS. If the host places a known number of trusted proxies in front of the app, set `TRUST_PROXY` to that number (often `1`) so IP-based rate limiting works correctly. In production the session cookie is marked `Secure`; it is also HTTP-only and same-site. Do not expose the MongoDB URI or JWT secret to frontend code.

Passwords are hashed with bcrypt before storage. Sessions last up to seven days, and account endpoints are rate-limited.

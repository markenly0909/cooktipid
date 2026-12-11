# CookTipid account setup

The site uses a Node.js/Express API for account registration, login, logout, and community recipes. The API connects to the MongoDB deployment you provide; it does not create or provision a MongoDB server or cluster.
Visitors must log in or register before the app content is shown. Registration asks for one username made of 3–24 letters only, birthday, and matching password and confirmation fields. A six-digit verification code is emailed before the new account can log in. MongoDB stores that username as the account name; it no longer stores a duplicate `name` field. Logging out asks for confirmation.

## Run locally

1. Install a MongoDB-driver-supported Node.js version: 20.19+, 22.x, or 24.x. Node.js 26 is not listed in the compatibility table for this project's MongoDB driver.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` to your MongoDB connection string. The database name can be part of the URI; use a MongoDB database user with access to that database.
4. Replace `JWT_SECRET` with a random secret of at least 32 characters. Keep `.env` private and never commit it.
5. Configure email verification by creating an email API key with Resend and verifying a sender domain, then set `RESEND_API_KEY` and `EMAIL_FROM` in `.env`. These are server-only secrets. Resend's REST API accepts a sender, recipient, subject, and message at its email endpoint; see the [Resend email API](https://resend.com/docs/api-reference/emails/send-email). If email settings are missing or rejected, registration stops and removes the incomplete account.
6. Install dependencies and start the app:

   ```sh
   npm install
   npm start
   ```

6. Open `http://localhost:3000`.

The application creates a `cooktipidusers` collection and a `cooktipidcommunityrecipes` collection in the database named by your connection string when it starts. At startup it adds any built-in recipes from `recipe-seed.json` that are missing in MongoDB without overwriting existing recipe records; this also adds new built-in recipes when the seed catalog grows. The app reads its recipe catalog and recipe pages from MongoDB. Community recipes are stored as pending review by default. Only recipes approved through the reviewer API appear in the public catalog.

User account status snapshots are stored in a separate `cooktipid_backups` MongoDB database by default, in its `userbackups` collection. Registration and account deletion each create a snapshot of username, email, role/status, preferences, bookmarks, and dates. Password and recovery-code hashes are never backed up. Existing accounts receive a registration snapshot the next time the server starts. Set `MONGODB_BACKUP_DB` to use another database name. The MongoDB database user needs write access to both databases. In Atlas, add a `readWrite` database role for the backup database to the application database user. Account deletion uses a MongoDB transaction so the account and its deletion snapshot change together; use an Atlas replica set or another transaction-capable MongoDB deployment. A deleted user's community recipes remain in the catalog but display as anonymous; admins can still see the archived submitter details when reviewing them.

## Recipe photos

Put JPG files for built-in recipes in `public/images/`. MongoDB stores the recipe's image URL, while the JPG itself is served as a static file by the app. Built-in recipes use the lowercase recipe name with hyphens as the filename, for example `public/images/adobong-manok.jpg` is served at `/images/adobong-manok.jpg`. Use `.jpg` filenames with lowercase letters, numbers, and hyphens. Community photos are uploaded through the dedicated recipe form and stored as image data in MongoDB's recipe image collection; their filenames do not need to match the recipe name.

For page backgrounds, put `login-background.jpg` and `main-background.jpg` in the same folder. The CSS uses the first on the login/register screen and the second on the signed-in main page and full-recipe page. The full-recipe view places a readable white panel above the background. To change either filename, edit its `url(...)` in `styles.css`. A light overlay is included to help keep text readable.

If the project is deployed, include the built-in JPG files in the deployed project's `public/images/` folder too. A MongoDB record cannot display a built-in image file that is missing from the app's static image folder.

The recipe card opens a side panel. Its **View Full Recipe** link opens `recipe.html`, which loads the full recipe record from MongoDB.

## Community recipes and review

Logged-in users can open the detailed **Share your recipe** page at `/create-recipe.html` from the main navigation. Recipe names accept letters and spaces only. Meal type choices are Breakfast, Lunch, Dinner, Dessert, and Others; time fields accept numbers only. The page collects a description, estimated serving cost, servings, prep and cooking time, ingredient amounts, detailed cooking steps, allergen notes, optional tips, optional anonymity, and an optional JPG/PNG/WebP photo up to 5 MB. The recipe record and photo bytes are stored in MongoDB. Submissions are tied to the account that shared them and stay private until reviewed; approved recipes appear in the main Recipes list.

Set a long random `RECIPE_REVIEW_TOKEN` in the server environment. Keep it private. A reviewer can list pending recipes with `GET /api/recipes/review` and approve one with `PATCH /api/recipes/{id}/verify`, sending `Authorization: Bearer <token>`. Approved recipes are marked “Verified” in the catalog. Configure this token in the deployment environment; it is not sent to the browser.

The recipe form asks contributors to include ingredient amounts, heat levels, cooking times, and doneness cues. Its price field is the estimated ingredient cost for the whole batch and listed yield, not a per-serving price. Treat this as a local shopping estimate: prices vary, and buying full-size store packages can cost more than the quantities used. Shared recipes require at least three detailed steps, each 35–700 characters, and remain private until an admin checks and approves them. Directions are guidance; cooks should follow package instructions and safe doneness temperatures for their ingredients.

## Email verification and password recovery

New accounts must enter the six-digit code sent to their email within ten minutes. Codes are stored only as hashes, and the verification page can request a replacement. Existing accounts remain verified. For password recovery, email-only resets are unsafe, so the app uses a recovery code. The code is generated after registration is verified (or at the next login for older accounts that do not have one), shown once, and stored only as a hash. Save it somewhere private. The Forgot password form asks for the account email or username, recovery code, and matching new password fields. A successful reset rotates the code and displays the replacement once. Login, verification, and reset attempts are rate limited.

## Admin panel

Choose the initial admin in MongoDB Atlas Data Explorer: open your app database's `cooktipidusers` collection, edit the chosen user's document, and set `role` to the string `admin`. Admin access is determined only by this MongoDB role; email domains do not grant or restrict it. All newly registered accounts default to `role: "user"`. Once logged in as an admin, open **My Cookbook → Admin control → Registered users** to change other accounts between `user` and `admin`. An admin cannot change their own role through the panel. Only a logged-in account whose current MongoDB role is `admin` sees **Admin control** or can call admin endpoints.

The profile page's Admin control lists pending community recipes with their photo, ingredients, detailed directions, and submitter account, plus accept/deny/remove actions. Admins can edit a community recipe from the review panel or full recipe page, including its meal category; editing sends it back into the review queue. The Registered users view has search, A–Z/newest/oldest sorting, profile descriptions, and submitted recipes, and lets admins change other accounts' roles, suspend/restore accounts, or delete accounts. Suspended accounts cannot log in or use signed-in endpoints. Admin deletion saves a password-free status backup and anonymizes the user's submitted recipes. Admin roles and suspension status are stored in MongoDB with user documents.

**My Cookbook** opens the separate `/profile.html` profile page. The landing view shows the user's about description and submitted recipes; **Edit profile** opens separate blank username, email, password, and about forms. Changes require the current password; the password form requires matching new password fields. Account deletion always asks for confirmation and the current password. Admin suspension and deletion also ask for confirmation and require the acting admin's password. Users can also view another recipe creator's public profile and approved public recipes.

Users can save pantry, meal-type, and budget preferences in their account. The recipe list uses these saved choices to filter meals; every selected pantry ingredient must be present in a matching recipe. **My cookbook** shows account information, saved recipe bookmarks, and the user's submitted recipes. Community recipe authors can choose to appear anonymous publicly; admins still see the submitter's account details in the review panel.

The private **Meal planner** in `/profile.html` shows a month calendar. A signed-in user selects a date, opens the recipe picker, previews a recipe in the side panel, chooses a meal slot and servings, then adds it to that date. The picker can show all verified recipes or only saved bookmarks. Recipe cards show the estimated total to prepare the full batch and its yield. In a meal plan, the estimate is prorated from the full-batch cost to the number of servings selected; the calendar shows daily and monthly totals. Each date is saved independently to the account. Meal plans are available only through the signed-in user's own account endpoint and are not included in public member profiles or admin user detail views.

## Deploy

Deploy this project as a Node.js service, configure `MONGODB_URI`, `JWT_SECRET`, `PORT` (if required by the host), and `NODE_ENV=production` in the hosting provider's environment settings, and serve it over HTTPS. If the host places a known number of trusted proxies in front of the app, set `TRUST_PROXY` to that number (often `1`) so IP-based rate limiting works correctly. In production the session cookie is marked `Secure`; it is also HTTP-only and same-site. Do not expose the MongoDB URI or JWT secret to frontend code.

Passwords are hashed with bcrypt before storage. Sessions last up to seven days, and account endpoints are rate-limited.

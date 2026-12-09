require("dotenv").config();

const bcrypt = require("bcryptjs");
const cookieParser = require("cookie-parser");
const express = require("express");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const path = require("path");

const app = express();
const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET;
const cookieName = "cooktipid_session";
const sessionDurationMs = 7 * 24 * 60 * 60 * 1000;

if (!process.env.MONGODB_URI) {
  throw new Error("MONGODB_URI is required. Set it in your environment or .env file.");
}

if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be set to a random value of at least 32 characters.");
}

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 48 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false }
  },
  { timestamps: true }
);

const User = mongoose.model("CookTipidUser", userSchema);

app.disable("x-powered-by");
const trustProxyHops = Number(process.env.TRUST_PROXY || 0);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
  throw new Error("TRUST_PROXY must be a non-negative integer.");
}
if (trustProxyHops > 0) app.set("trust proxy", trustProxyHops);
app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many account attempts. Please try again later." }
});

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function setSessionCookie(res, user) {
  const token = jwt.sign(
    { sub: user.id, name: user.name, email: user.email },
    jwtSecret,
    { expiresIn: "7d" }
  );
  res.cookie(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionDurationMs
  });
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function validateCredentials({ name, email, password }, registering) {
  if (registering && (typeof name !== "string" || !name.trim() || name.trim().length > 48)) {
    return "Enter a name between 1 and 48 characters.";
  }
  if (
    typeof email !== "string" ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    return "Enter a valid email address.";
  }
  if (
    typeof password !== "string" ||
    Buffer.byteLength(password, "utf8") < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return "Password must be between 8 and 72 bytes.";
  }
  return null;
}

app.post(
  "/api/auth/register",
  authLimiter,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const validationError = validateCredentials(body, true);
    if (validationError) return res.status(400).json({ error: validationError });

    const email = body.email.trim().toLowerCase();
    // Check MongoDB before attempting to create the account so the website can
    // return a clear message when this email is already registered.
    const existingUser = await User.exists({ email });
    if (existingUser) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }

    const user = new User({
      name: body.name.trim(),
      email,
      passwordHash: await bcrypt.hash(body.password, 12)
    });

    try {
      await user.save();
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ error: "An account with that email already exists." });
      }
      throw error;
    }

    setSessionCookie(res, user);
    return res.status(201).json({ user: publicUser(user) });
  })
);

app.post(
  "/api/auth/login",
  authLimiter,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const validationError = validateCredentials(body, false);
    if (validationError) return res.status(400).json({ error: validationError });

    const user = await User.findOne({ email: body.email.trim().toLowerCase() }).select("+passwordHash");
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }

    setSessionCookie(res, user);
    return res.json({ user: publicUser(user) });
  })
);

app.get("/api/auth/me", (req, res) => {
  const token = req.cookies[cookieName];
  if (!token) return res.json({ user: null });

  try {
    const claims = jwt.verify(token, jwtSecret);
    return res.json({
      user: { id: claims.sub, name: claims.name, email: claims.email }
    });
  } catch (_error) {
    res.clearCookie(cookieName, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/"
    });
    return res.json({ user: null });
  }
});

app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(cookieName, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/"
  });
  return res.json({ user: null });
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});
app.get("/styles.css", (_req, res) => {
  res.sendFile(path.join(__dirname, "styles.css"));
});
app.use("/src", express.static(path.join(__dirname, "src"), { dotfiles: "deny" }));

app.use((error, _req, res, _next) => {
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body must be valid JSON." });
  }
  console.error("Request failed:", error.name || "Error");
  return res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function start() {
  await mongoose.connect(process.env.MONGODB_URI);
  await User.init();
  app.listen(port, () => {
    console.log(`CookTipid is listening on port ${port}.`);
  });
}

start().catch((error) => {
  console.error("Could not start CookTipid:", error.name || "database connection error");
  process.exitCode = 1;
});

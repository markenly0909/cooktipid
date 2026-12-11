require("dotenv").config();

const bcrypt = require("bcryptjs");
const cookieParser = require("cookie-parser");
const express = require("express");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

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
    username: { type: String, lowercase: true, trim: true, match: /^[a-z]{3,24}$/, unique: true, sparse: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    birthday: { type: Date },
    emailVerified: { type: Boolean, default: true },
    emailVerificationCodeHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date, select: false },
    bio: { type: String, default: "", maxlength: 500 },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    banned: { type: Boolean, default: false },
    banReason: { type: String, default: "", maxlength: 300 },
    preferences: {
      ingredients: { type: [String], default: [] },
      category: { type: String, default: "all" },
      minPrice: { type: Number, default: 0 },
      maxPrice: { type: Number, default: 500 }
    },
    mealPlans: [{
      date: { type: String, required: true },
      meals: [{
        mealType: { type: String, enum: ["breakfast", "lunch", "dinner", "dessert"], required: true },
        recipe: { type: mongoose.Schema.Types.ObjectId, ref: "CookTipidCommunityRecipe", required: true },
        servings: { type: Number, min: 1, max: 20, default: 1 }
      }]
    }],
    bookmarks: [{ type: mongoose.Schema.Types.ObjectId, ref: "CookTipidCommunityRecipe" }],
    passwordHash: { type: String, required: true, select: false },
    recoveryCodeHash: { type: String, select: false }
  },
  { timestamps: true }
);

const User = mongoose.model("CookTipidUser", userSchema);

const userBackupSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  event: { type: String, enum: ["registered", "deleted"], required: true },
  snapshot: {
    username: String,
    email: String,
    birthday: Date,
    role: String,
    status: String,
    banned: Boolean,
    preferences: mongoose.Schema.Types.Mixed,
    bookmarks: [{ type: mongoose.Schema.Types.ObjectId }],
    createdAt: Date,
    updatedAt: Date
  },
  recordedAt: { type: Date, default: Date.now }
}, { versionKey: false });
userBackupSchema.index({ userId: 1, event: 1 }, { unique: true });
let UserBackup;

const communityRecipeSchema = new mongoose.Schema({
  slug: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  price: { type: Number, required: true, min: 1, max: 500 },
  priceBasis: { type: String, enum: ["per-serving", "whole-recipe"], default: "per-serving" },
  time: { type: Number, required: true, min: 1, max: 600 },
  prepTime: { type: Number, default: 0, min: 0, max: 600 },
  servings: { type: Number, default: 1, min: 1, max: 100 },
  category: { type: String, required: true, enum: ["breakfast", "lunch", "dinner", "dessert", "other", "merienda", "ulam", "gulay"] },
  ingredients: { type: [String], required: true, validate: value => value.length > 0 },
  steps: { type: [String], required: true, validate: value => value.length >= 3 },
  directionsVersion: { type: Number, default: 1 },
  desc: { type: String, default: "" },
  tips: { type: String, default: "", maxlength: 2000 },
  allergens: { type: [String], default: [] },
  difficulty: { type: String, default: "Community recipe" },
  emoji: { type: String, default: "🍽️" },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: "CookTipidUser", default: null },
  creatorSnapshot: { username: { type: String, default: "" }, email: { type: String, default: "" } },
  authorName: { type: String, default: "CookTipid kitchen" },
  isAnonymous: { type: Boolean, default: false },
  imageUrl: { type: String, default: "" },
  source: { type: String, enum: ["built-in", "community"], default: "community" },
  verified: { type: Boolean, default: false },
  rejected: { type: Boolean, default: false },
  reviewedAt: { type: Date, default: null }
}, { timestamps: true });
const CommunityRecipe = mongoose.model("CookTipidCommunityRecipe", communityRecipeSchema);
const recipeImageSchema = new mongoose.Schema({
  contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  data: { type: Buffer, required: true },
  uploadedAt: { type: Date, default: Date.now }
}, { versionKey: false });
const RecipeImage = mongoose.model("CookTipidRecipeImage", recipeImageSchema);

app.disable("x-powered-by");
const trustProxyHops = Number(process.env.TRUST_PROXY || 0);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0) {
  throw new Error("TRUST_PROXY must be a non-negative integer.");
}
if (trustProxyHops > 0) app.set("trust proxy", trustProxyHops);
app.use(express.json({ limit: "8mb" }));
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
  const displayName = user.username || String(user.email || "").split("@")[0] || "CookTipid member";
  const token = jwt.sign(
    { sub: user.id, name: displayName, username: user.username || "", email: user.email },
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
  const email = String(user.email || "").toLowerCase();
  const username = user.username || "";
  return {
    id: user.id, name: username || email.split("@")[0] || "CookTipid member", username,
    email: user.email, isAdmin: user.role === "admin"
  };
}

function hashVerificationCode(code) {
  return crypto.createHash("sha256").update(`${jwtSecret}:${code}`).digest("hex");
}

async function sendVerificationEmail(email, code) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) throw new Error("Email verification is not configured. Set RESEND_API_KEY and EMAIL_FROM in the server environment.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from, to: [email], subject: "Your CookTipid verification code",
      text: `Your CookTipid verification code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || `Email provider returned HTTP ${response.status}.`);
  }
}

function signedInUser(req, res, next) {
  const token = req.cookies[cookieName];
  if (!token) return res.status(401).json({ error: "Log in to continue." });
  try {
    req.account = jwt.verify(token, jwtSecret);
    User.findById(req.account.sub).select("banned").lean().then(account => {
      if (!account) return res.status(401).json({ error: "Account not found. Please log in again." });
      if (account.banned) return res.status(403).json({ error: "This account is suspended. Contact CookTipid support if you think this is a mistake." });
      return next();
    }).catch(next);
  } catch (_error) {
    return res.status(401).json({ error: "Your session expired. Please log in again." });
  }
}

function adminUser(req, res, next) {
  return signedInUser(req, res, () => {
    User.findById(req.account.sub).select("role").then(account => {
      if (!account || account.role !== "admin") return res.status(403).json({ error: "Admin access requires role admin in MongoDB." });
      return next();
    }).catch(next);
  });
}

function newRecoveryCode() {
  return crypto.randomBytes(6).toString("hex").toUpperCase();
}

function publicRecipe(recipe) {
  const authorName = recipe.isAnonymous ? "Anonymous" : recipe.authorName;
  const servings = Math.max(1, Number(recipe.servings) || 1);
  const totalPrice = recipe.priceBasis === "whole-recipe" ? Number(recipe.price) : Number(recipe.price) * servings;
  return {
    id: String(recipe._id || recipe.id), slug: recipe.slug, name: recipe.name, price: Math.round(totalPrice), time: recipe.time,
    category: recipe.category, ingredients: recipe.ingredients, steps: recipe.steps,
    prepTime: recipe.prepTime || 0, servings,
    tips: recipe.tips || "", allergens: recipe.allergens || [],
    authorName, authorId: !recipe.isAnonymous && recipe.submittedBy ? String(recipe.submittedBy._id || recipe.submittedBy) : null, isAnonymous: Boolean(recipe.isAnonymous), verified: recipe.verified,
    source: recipe.source || "community", imageUrl: recipe.imageUrl, difficulty: recipe.source === "built-in" ? "Easy" : "Community recipe",
    emoji: recipe.emoji || "🍽️", desc: recipe.desc || ""
  };
}

app.get("/api/recipes", asyncRoute(async (_req, res) => {
  const recipes = await CommunityRecipe.find({ verified: true }).sort({ source: 1, name: 1 }).limit(500);
  res.json({ recipes: recipes.map(publicRecipe) });
}));

app.get("/api/recipe/:id", asyncRoute(async (req, res) => {
  const query = mongoose.isValidObjectId(req.params.id)
    ? { $or: [{ _id: req.params.id }, { slug: req.params.id }], verified: true }
    : { slug: req.params.id, verified: true };
  const recipe = await CommunityRecipe.findOne(query);
  if (!recipe) return res.status(404).json({ error: "Recipe not found." });
  return res.json({ recipe: publicRecipe(recipe) });
}));

app.get("/api/recipe-images/:id", asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
  const image = await RecipeImage.findById(req.params.id).select("contentType data").lean();
  if (!image) return res.status(404).end();
  res.set("Content-Type", image.contentType).set("X-Content-Type-Options", "nosniff").set("Cache-Control", "public, max-age=31536000, immutable").send(image.data);
}));

const allowedPreferenceIngredients = new Set([
  "rice", "egg", "garlic", "onion", "tomato", "potato", "chicken", "pork", "tofu",
  "canned sardines", "canned tuna", "malunggay", "kangkong", "pechay", "cabbage",
  "carrot", "longganisa", "hotdog", "noodles", "mung beans", "eggplant", "banana",
  "bean sprouts", "ginger", "misua", "pandesal", "brown sugar", "corn", "glutinous rice",
  "coconut milk", "cornstarch", "sugar"
]);
const allowedMealCategories = new Set(["all", "breakfast", "lunch", "dinner", "dessert", "other", "merienda", "ulam", "gulay"]);

app.get("/api/profile", signedInUser, asyncRoute(async (req, res) => {
  const account = await User.findById(req.account.sub)
    .select("username email role bio createdAt preferences bookmarks")
    .populate({ path: "bookmarks", match: { verified: true } });
  if (!account) return res.status(404).json({ error: "Account not found." });
  const created = await CommunityRecipe.find({ submittedBy: account._id }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({
    user: { id: String(account._id), username: account.username || "", email: account.email, role: account.role, bio: account.bio || "", createdAt: account.createdAt },
    preferences: account.preferences || { ingredients: [], category: "all", minPrice: 0, maxPrice: 500 },
    bookmarks: (account.bookmarks || []).filter(Boolean).map(publicRecipe),
    createdRecipes: created.map(recipe => ({ ...publicRecipe(recipe), reviewStatus: recipe.rejected ? "rejected" : recipe.verified ? "verified" : "pending" }))
  });
}));

// Meal plans are account-private. These endpoints require the signed-in session and are
// intentionally omitted from member profiles and admin user detail responses.
app.get("/api/profile/meal-plan", signedInUser, asyncRoute(async (req, res) => {
  const start = typeof req.query.start === "string" ? req.query.start : "";
  const end = typeof req.query.end === "string" ? req.query.end : "";
  const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
  if (!isDate(start) || !isDate(end) || start > end || (Date.parse(end) - Date.parse(start)) / 86400000 > 41) {
    return res.status(400).json({ error: "Choose a valid calendar month range." });
  }
  const account = await User.findById(req.account.sub).select("mealPlans").lean();
  if (!account) return res.status(404).json({ error: "Account not found." });
  const plans = (account.mealPlans || []).filter(plan => plan.date >= start && plan.date <= end);
  const recipeIds = plans.flatMap(plan => (plan.meals || []).map(meal => meal.recipe));
  const recipes = await CommunityRecipe.find({ _id: { $in: recipeIds }, verified: true });
  const recipeMap = new Map(recipes.map(recipe => [String(recipe._id), publicRecipe(recipe)]));
  res.json({ plans: plans.map(plan => ({ date: plan.date, meals: plan.meals.flatMap(meal => {
    const recipe = recipeMap.get(String(meal.recipe));
    return recipe ? [{ mealType: meal.mealType, servings: meal.servings, recipe }] : [];
  }) })) });
}));

app.put("/api/profile/meal-plan/:date", signedInUser, asyncRoute(async (req, res) => {
  const date = req.params.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + "T00:00:00Z")) || new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) {
    return res.status(400).json({ error: "Enter a valid meal plan date." });
  }
  const requestedMeals = Array.isArray(req.body?.meals) ? req.body.meals : null;
  const mealTypes = new Set(["breakfast", "lunch", "dinner", "dessert"]);
  if (!requestedMeals || requestedMeals.length > 4 || requestedMeals.some(meal =>
    !mealTypes.has(meal?.mealType) || !mongoose.isValidObjectId(meal?.recipeId) || !Number.isInteger(Number(meal?.servings)) || Number(meal.servings) < 1 || Number(meal.servings) > 20
  ) || new Set(requestedMeals.map(meal => meal.mealType)).size !== requestedMeals.length) {
    return res.status(400).json({ error: "Choose at most one valid recipe per meal and 1–20 servings." });
  }
  const recipeIds = requestedMeals.map(meal => meal.recipeId);
  const available = await CommunityRecipe.find({ _id: { $in: recipeIds }, verified: true }).select("_id");
  if (available.length !== new Set(recipeIds.map(String)).size) return res.status(400).json({ error: "Meal plans can only use verified recipes." });
  const account = await User.findById(req.account.sub).select("mealPlans");
  if (!account) return res.status(404).json({ error: "Account not found." });
  let plan = account.mealPlans.find(item => item.date === date);
  if (!requestedMeals.length) {
    if (plan) { account.mealPlans.splice(account.mealPlans.indexOf(plan), 1); await account.save(); }
    return res.json({ date, savedMeals: 0 });
  }
  if (!plan) {
    if (account.mealPlans.length >= 400) return res.status(409).json({ error: "Your saved plan has reached its 400-day limit. Delete your account plans before adding more dates." });
    account.mealPlans.push({ date, meals: [] });
    plan = account.mealPlans[account.mealPlans.length - 1];
  }
  plan.meals = requestedMeals.map(meal => ({ mealType: meal.mealType, recipe: meal.recipeId, servings: Number(meal.servings) }));
  await account.save();
  res.json({ date, savedMeals: plan.meals.length });
}));

app.get("/api/members/:id", signedInUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid member id." });
  const member = await User.findById(req.params.id).select("username bio createdAt").lean();
  if (!member) return res.status(404).json({ error: "Member not found." });
  const recipes = await CommunityRecipe.find({ submittedBy: member._id, verified: true, isAnonymous: false }).sort({ reviewedAt: -1 }).limit(100);
  res.json({ member: { id: String(member._id), username: member.username, bio: member.bio || "", joinedAt: member.createdAt, recipes: recipes.map(publicRecipe) } });
}));

app.patch("/api/profile/account", signedInUser, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const currentEmail = typeof body.currentEmail === "string" ? body.currentEmail.trim().toLowerCase() : "";
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const account = await User.findById(req.account.sub).select("+passwordHash username email role");
  if (!account) return res.status(404).json({ error: "Account not found." });
  if (currentEmail !== account.email || !currentPassword || !(await bcrypt.compare(currentPassword, account.passwordHash))) {
    return res.status(401).json({ error: "Current email or password is incorrect." });
  }
  let changed = false;
  if (body.username !== undefined) {
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    if (!/^[a-z]{3,24}$/.test(username)) return res.status(400).json({ error: "Username must be 3–24 letters only." });
    if (username !== account.username && await User.exists({ _id: { $ne: account._id }, username })) return res.status(409).json({ error: "That username is already in use." });
    account.username = username; changed = true;
  }
  if (body.email !== undefined) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid new email address." });
    if (email !== account.email && await User.exists({ _id: { $ne: account._id }, email })) return res.status(409).json({ error: "That email is already registered." });
    account.email = email; changed = true;
  }
  if (body.bio !== undefined) {
    if (typeof body.bio !== "string" || body.bio.trim().length > 500) return res.status(400).json({ error: "Profile description must be 500 characters or fewer." });
    account.bio = body.bio.trim(); changed = true;
  }
  if (body.newPassword !== undefined && body.newPassword !== "") {
    if (typeof body.newPassword !== "string" || Buffer.byteLength(body.newPassword, "utf8") < 8 || Buffer.byteLength(body.newPassword, "utf8") > 72 || body.newPassword !== body.confirmPassword) {
      return res.status(400).json({ error: "New password and confirmation must match and be 8–72 bytes." });
    }
    account.passwordHash = await bcrypt.hash(body.newPassword, 12); changed = true;
  }
  if (!changed) return res.status(400).json({ error: "Enter a new username, email, or password." });
  try { await account.save(); }
  catch (error) { if (error.code === 11000) return res.status(409).json({ error: "That username or email is already in use." }); throw error; }
  setSessionCookie(res, account);
  res.json({ user: publicUser(account) });
}));

app.patch("/api/profile/preferences", signedInUser, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const ingredients = Array.isArray(body.ingredients)
    ? [...new Set(body.ingredients.map(item => String(item).toLowerCase().trim()).filter(item => allowedPreferenceIngredients.has(item)))].slice(0, 32)
    : [];
  const category = allowedMealCategories.has(body.category) ? body.category : "all";
  const minPrice = Math.max(0, Math.min(500, Math.floor(Number(body.minPrice) || 0)));
  const requestedMax = Number(body.maxPrice);
  const maxPrice = Math.max(minPrice, Math.min(500, Math.floor(Number.isFinite(requestedMax) ? requestedMax : 500)));
  const preferences = { ingredients, category, minPrice, maxPrice };
  const account = await User.findByIdAndUpdate(req.account.sub, { $set: { preferences } }, { new: true })
    .select("preferences").lean();
  if (!account) return res.status(404).json({ error: "Account not found." });
  res.json({ preferences: account.preferences });
}));

app.post("/api/profile/bookmarks/:id", signedInUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipeExists = await CommunityRecipe.exists({ _id: req.params.id, verified: true });
  if (!recipeExists) return res.status(404).json({ error: "Verified recipe not found." });
  const account = await User.findById(req.account.sub).select("bookmarks");
  if (!account) return res.status(404).json({ error: "Account not found." });
  const alreadySaved = (account.bookmarks || []).some(id => String(id) === req.params.id);
  await User.updateOne({ _id: account._id }, alreadySaved
    ? { $pull: { bookmarks: req.params.id } }
    : { $addToSet: { bookmarks: req.params.id } });
  res.json({ bookmarked: !alreadySaved });
}));

app.delete("/api/profile/account", signedInUser, asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (typeof body.password !== "string" || !body.password) return res.status(400).json({ error: "Enter your password to delete your account." });
  const account = await User.findById(req.account.sub).select("+passwordHash username email role preferences bookmarks createdAt updatedAt");
  if (!account || !(await bcrypt.compare(body.password, account.passwordHash))) {
    return res.status(401).json({ error: "Password is incorrect." });
  }
  if (account.role === "admin" && await User.countDocuments({ role: "admin" }) <= 1) {
    return res.status(409).json({ error: "Assign another admin before deleting the only admin account." });
  }
  const backup = {
    userId: account._id,
    event: "deleted",
    snapshot: { username: account.username || "", email: account.email, role: account.role, status: "deleted", preferences: account.preferences, bookmarks: account.bookmarks || [], createdAt: account.createdAt, updatedAt: account.updatedAt },
    recordedAt: new Date()
  };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await UserBackup.create([backup], { session });
      await CommunityRecipe.updateMany({ submittedBy: account._id }, {
        $set: {
          creatorSnapshot: { username: account.username || "", email: account.email },
          isAnonymous: true,
          authorName: "Anonymous"
        }
      }, { session });
      await User.deleteOne({ _id: account._id }, { session });
    });
  } finally {
    await session.endSession();
  }
  res.clearCookie(cookieName, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  res.json({ message: "Account deleted. A password-free account status backup was saved." });
}));

app.post("/api/recipes", signedInUser, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const ingredients = Array.isArray(body.ingredients) ? body.ingredients.map(item => String(item).trim()).filter(Boolean) : [];
  const steps = Array.isArray(body.steps) ? body.steps.map(item => String(item).trim()).filter(Boolean) : [];
  const allergens = Array.isArray(body.allergens) ? body.allergens.map(item => String(item).trim()).filter(Boolean).slice(0, 20) : [];
  const price = Number(body.price), time = Number(body.time), category = body.category;
  const prepTime = Number(body.prepTime || 0), servings = Number(body.servings || 1);
  const slug = name.toLocaleLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const author = await User.findById(req.account.sub).select("username email").lean();
  if (!author) return res.status(401).json({ error: "Your account is no longer available. Please log in again." });
  if (name.length < 2 || name.length > 80 || !/^[A-Za-z ]+$/.test(name) || !Number.isFinite(price) || price < 1 || price > 500 ||
      !Number.isInteger(time) || time < 1 || time > 600 ||
      !Number.isInteger(prepTime) || prepTime < 0 || prepTime > 600 || !Number.isInteger(servings) || servings < 1 || servings > 100 ||
      !["breakfast", "lunch", "dinner", "dessert", "other"].includes(category) ||
      !ingredients.length || ingredients.length > 40 || ingredients.some(item => item.length > 80) ||
      steps.length < 3 || steps.length > 20 || steps.some(step => step.length < 35 || step.length > 700) ||
      typeof body.desc !== "string" || body.desc.trim().length < 20 || body.desc.length > 500 ||
      (body.tips && (typeof body.tips !== "string" || body.tips.length > 2000))) {
    return res.status(400).json({ error: "Add a description, recipe details, ingredients, and at least three detailed cooking steps." });
  }
  let imageUrl = "";
  let uploadedImageId = null;
  if (body.imageData) {
    const match = typeof body.imageData === "string" && body.imageData.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Use a JPG, PNG, or WebP image." });
    const imageBuffer = Buffer.from(match[2], "base64");
    if (imageBuffer.length > 5 * 1024 * 1024) return res.status(413).json({ error: "Recipe images must be 5 MB or smaller." });
    const signatures = { jpeg: imageBuffer[0] === 0xff && imageBuffer[1] === 0xd8, png: imageBuffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), webp: imageBuffer.toString("ascii", 0, 4) === "RIFF" && imageBuffer.toString("ascii", 8, 12) === "WEBP" };
    if (!signatures[match[1]]) return res.status(400).json({ error: "The selected file does not match its image type." });
    const contentType = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[match[1]];
    const savedImage = await RecipeImage.create({ contentType, data: imageBuffer });
    uploadedImageId = savedImage._id;
    imageUrl = "/api/recipe-images/" + savedImage.id;
  }
  let recipe;
  try {
    recipe = await CommunityRecipe.create({
      slug: slug + "-" + Date.now().toString(36), name, price, priceBasis: "whole-recipe", time, prepTime, servings, category, ingredients, steps,
      desc: body.desc.trim(), tips: String(body.tips || "").trim(), allergens, imageUrl,
      source: "community",
      submittedBy: req.account.sub,
      creatorSnapshot: { username: author.username || "", email: author.email },
      isAnonymous: body.anonymous === true,
      authorName: body.anonymous === true ? "Anonymous" : String(author.username || "CookTipid member").slice(0, 48)
    });
  } catch (error) {
    if (uploadedImageId) await RecipeImage.deleteOne({ _id: uploadedImageId });
    throw error;
  }
  return res.status(201).json({ recipe: { ...publicRecipe(recipe), verified: false }, message: "Recipe submitted for review." });
}));

app.get("/api/recipes/review", asyncRoute(async (req, res) => {
  if (!process.env.RECIPE_REVIEW_TOKEN || req.get("authorization") !== "Bearer " + process.env.RECIPE_REVIEW_TOKEN) {
    return res.status(403).json({ error: "Recipe reviewer access is not configured or the token is invalid." });
  }
  const recipes = await CommunityRecipe.find({ verified: false, rejected: { $ne: true } }).sort({ createdAt: 1 }).limit(100);
  return res.json({ recipes: recipes.map(publicRecipe) });
}));

app.patch("/api/recipes/:id/verify", asyncRoute(async (req, res) => {
  if (!process.env.RECIPE_REVIEW_TOKEN || req.get("authorization") !== "Bearer " + process.env.RECIPE_REVIEW_TOKEN) {
    return res.status(403).json({ error: "Recipe reviewer access is not configured or the token is invalid." });
  }
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipe = await CommunityRecipe.findByIdAndUpdate(req.params.id,
    { $set: { verified: true, reviewedAt: new Date() } }, { new: true });
  if (!recipe) return res.status(404).json({ error: "Recipe not found." });
  return res.json({ recipe: publicRecipe(recipe) });
}));

app.get("/api/admin/recipes/pending", adminUser, asyncRoute(async (_req, res) => {
  const pending = await CommunityRecipe.find({ source: "community", verified: false, rejected: { $ne: true } })
    .sort({ createdAt: 1 }).limit(100).populate("submittedBy", "username email");
  res.json({ recipes: pending.map(recipe => ({ ...publicRecipe(recipe), _id: String(recipe._id), submittedBy: recipe.submittedBy, creatorSnapshot: recipe.creatorSnapshot })) });
}));

app.get("/api/admin/recipes/:id", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipe = await CommunityRecipe.findOne({ _id: req.params.id, source: "community" }).populate("submittedBy", "username email");
  if (!recipe) return res.status(404).json({ error: "Community recipe not found." });
  res.json({ recipe: { ...publicRecipe(recipe), submittedBy: recipe.submittedBy, creatorSnapshot: recipe.creatorSnapshot } });
}));

app.patch("/api/admin/recipes/:id", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const ingredients = Array.isArray(body.ingredients) ? body.ingredients.map(item => String(item).trim()).filter(Boolean) : [];
  const steps = Array.isArray(body.steps) ? body.steps.map(item => String(item).trim()).filter(Boolean) : [];
  const allergens = Array.isArray(body.allergens) ? body.allergens.map(item => String(item).trim()).filter(Boolean).slice(0, 20) : [];
  const price = Number(body.price), time = Number(body.time), prepTime = Number(body.prepTime || 0), servings = Number(body.servings || 1);
  if (name.length < 2 || name.length > 80 || !/^[A-Za-z ]+$/.test(name) || !Number.isFinite(price) || price < 1 || price > 500 ||
      !Number.isInteger(time) || time < 1 || time > 600 || !Number.isInteger(prepTime) || prepTime < 0 || prepTime > 600 ||
      !Number.isInteger(servings) || servings < 1 || servings > 100 || !["breakfast", "lunch", "dinner", "dessert", "other"].includes(body.category) ||
      !ingredients.length || ingredients.length > 40 || ingredients.some(item => item.length > 80) || steps.length < 3 || steps.length > 20 || steps.some(step => step.length < 35 || step.length > 700) ||
      typeof body.desc !== "string" || body.desc.trim().length < 20 || body.desc.length > 500 || (body.tips && (typeof body.tips !== "string" || body.tips.length > 2000))) {
    return res.status(400).json({ error: "Check the recipe name, meal type, times, description, ingredients, and detailed steps." });
  }
  const existing = await CommunityRecipe.findOne({ _id: req.params.id, source: "community" });
  if (!existing) return res.status(404).json({ error: "Community recipe not found." });
  const update = { name, slug: name.toLowerCase().trim().replace(/\s+/g, "-") + "-" + Date.now().toString(36), price, priceBasis: "whole-recipe", time, prepTime, servings, category: body.category,
    desc: body.desc.trim(), ingredients, steps, allergens, tips: String(body.tips || "").trim(), verified: false, rejected: false, reviewedAt: null };
  let newImageId = null;
  if (body.imageData) {
    const match = typeof body.imageData === "string" && body.imageData.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: "Use a JPG, PNG, or WebP image." });
    const data = Buffer.from(match[2], "base64");
    const signatures = { jpeg: data[0] === 0xff && data[1] === 0xd8, png: data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), webp: data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP" };
    if (data.length > 5 * 1024 * 1024 || !signatures[match[1]]) return res.status(400).json({ error: "Choose a valid JPG, PNG, or WebP image up to 5 MB." });
    const image = await RecipeImage.create({ contentType: { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[match[1]], data });
    newImageId = image._id; update.imageUrl = "/api/recipe-images/" + image.id;
  }
  try {
    const recipe = await CommunityRecipe.findOneAndUpdate({ _id: existing._id, source: "community" }, { $set: update }, { new: true });
    if (newImageId && existing.imageUrl.startsWith("/api/recipe-images/")) await RecipeImage.deleteOne({ _id: existing.imageUrl.split("/").pop() });
    return res.json({ recipe, message: "Recipe updated and returned to admin review." });
  } catch (error) {
    if (newImageId) await RecipeImage.deleteOne({ _id: newImageId });
    throw error;
  }
}));

app.delete("/api/admin/recipes/:id", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipe = await CommunityRecipe.findOneAndDelete({ _id: req.params.id, source: "community" });
  if (!recipe) return res.status(404).json({ error: "Community recipe not found." });
  if (recipe.imageUrl.startsWith("/api/recipe-images/")) await RecipeImage.deleteOne({ _id: recipe.imageUrl.split("/").pop() });
  await User.updateMany({ bookmarks: recipe._id }, { $pull: { bookmarks: recipe._id } });
  res.json({ message: "Community recipe removed." });
}));

app.post("/api/admin/recipes/:id/approve", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipe = await CommunityRecipe.findOneAndUpdate(
    { _id: req.params.id, source: "community", verified: false },
    { $set: { verified: true, rejected: false, reviewedAt: new Date() } }, { new: true }
  );
  if (!recipe) return res.status(404).json({ error: "Pending recipe not found." });
  res.json({ recipe: publicRecipe(recipe) });
}));

app.post("/api/admin/recipes/:id/reject", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid recipe id." });
  const recipe = await CommunityRecipe.findOneAndUpdate(
    { _id: req.params.id, source: "community", verified: false },
    { $set: { rejected: true, reviewedAt: new Date() } }, { new: true }
  );
  if (!recipe) return res.status(404).json({ error: "Pending recipe not found." });
  res.json({ message: "Recipe rejected." });
}));

app.get("/api/admin/users", adminUser, asyncRoute(async (_req, res) => {
  const users = await User.find().select("_id username email bio role banned banReason createdAt").sort({ createdAt: -1 }).limit(500).lean();
  res.json({ users });
}));

app.get("/api/admin/users/:id", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid account id." });
  const account = await User.findById(req.params.id).select("_id username email bio role banned banReason preferences bookmarks createdAt updatedAt").populate({ path: "bookmarks", match: { verified: true } }).lean();
  if (!account) return res.status(404).json({ error: "Account not found." });
  const recipes = await CommunityRecipe.find({ submittedBy: account._id }).sort({ createdAt: -1 }).select("name category price priceBasis servings verified rejected createdAt").lean();
  res.json({ user: { ...account, bookmarks: (account.bookmarks || []).filter(Boolean).map(publicRecipe), recipes: recipes.map(recipe => ({ ...recipe, price: Math.round(recipe.priceBasis === "whole-recipe" ? recipe.price : recipe.price * (recipe.servings || 1)) })) } });
}));

app.patch("/api/admin/users/:id/status", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid account id." });
  if (String(req.account.sub) === req.params.id) return res.status(400).json({ error: "You cannot suspend your own account." });
  const banned = req.body?.banned;
  const adminPassword = typeof req.body?.password === "string" ? req.body.password : "";
  const actingAdmin = await User.findById(req.account.sub).select("+passwordHash");
  if (!adminPassword || !actingAdmin || !(await bcrypt.compare(adminPassword, actingAdmin.passwordHash))) {
    return res.status(401).json({ error: "Enter your admin password to change this account's status." });
  }
  const banReason = typeof req.body?.banReason === "string" ? req.body.banReason.trim().slice(0, 300) : "";
  if (typeof banned !== "boolean") return res.status(400).json({ error: "Choose an account status." });
  const account = await User.findByIdAndUpdate(req.params.id, { $set: { banned, banReason: banned ? banReason : "" } }, { new: true })
    .select("_id username email role banned banReason createdAt").lean();
  if (!account) return res.status(404).json({ error: "Account not found." });
  res.json({ user: account });
}));

app.delete("/api/admin/users/:id", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid account id." });
  if (String(req.account.sub) === req.params.id) return res.status(400).json({ error: "Use the account deletion option in your own profile." });
  const adminPassword = typeof req.body?.password === "string" ? req.body.password : "";
  const actingAdmin = await User.findById(req.account.sub).select("+passwordHash");
  if (!adminPassword || !actingAdmin || !(await bcrypt.compare(adminPassword, actingAdmin.passwordHash))) {
    return res.status(401).json({ error: "Enter your admin password to delete this account." });
  }
  const account = await User.findById(req.params.id).select("username email role banned preferences bookmarks createdAt updatedAt");
  if (!account) return res.status(404).json({ error: "Account not found." });
  if (account.role === "admin" && await User.countDocuments({ role: "admin" }) <= 1) return res.status(409).json({ error: "Assign another admin before deleting the only admin account." });
  const backup = { userId: account._id, event: "deleted", snapshot: { username: account.username || "", email: account.email, role: account.role, status: "deleted by admin", banned: account.banned, preferences: account.preferences, bookmarks: account.bookmarks || [], createdAt: account.createdAt, updatedAt: account.updatedAt }, recordedAt: new Date() };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await UserBackup.create([backup], { session });
      await CommunityRecipe.updateMany({ submittedBy: account._id }, { $set: { creatorSnapshot: { username: account.username || "", email: account.email }, isAnonymous: true, authorName: "Anonymous" }, $unset: { submittedBy: 1 } }, { session });
      await User.deleteOne({ _id: account._id }, { session });
    });
  } finally { await session.endSession(); }
  res.json({ message: "Account removed and password-free status backup saved." });
}));

app.patch("/api/admin/users/:id/role", adminUser, asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid account id." });
  const role = req.body?.role;
  if (!["user", "admin"].includes(role)) return res.status(400).json({ error: "Role must be user or admin." });
  if (String(req.account.sub) === req.params.id) return res.status(400).json({ error: "You cannot change your own role." });
  const account = await User.findByIdAndUpdate(req.params.id, { $set: { role } }, { new: true, runValidators: true })
    .select("_id username email role createdAt").lean();
  if (!account) return res.status(404).json({ error: "Account not found." });
  res.json({ user: account });
}));

function validateCredentials(body, registering) {
  const { email, password, username, confirmPassword } = body;
  if (registering) {
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return "Enter a valid email address.";
    }
    if (typeof username !== "string" || !/^[a-z]{3,24}$/i.test(username.trim())) {
      return "Username must contain 3–24 letters only.";
    }
    if (password !== confirmPassword) return "Password and confirmation do not match.";
    const birthday = new Date(body.birthday);
    if (typeof body.birthday !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.birthday) || Number.isNaN(birthday.getTime()) || birthday >= new Date() || birthday.toISOString().slice(0, 10) !== body.birthday) {
      return "Enter a valid birthday in the past.";
    }
  } else {
    const identifier = typeof body.identifier === "string" ? body.identifier.trim() : (typeof email === "string" ? email.trim() : "");
    if (!identifier || identifier.length > 254 ||
        (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier) && !/^[a-z]{3,24}$/i.test(identifier))) {
      return "Enter your email or username.";
    }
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
    const username = body.username.trim().toLowerCase();
    // Check MongoDB before attempting to create the account so the website can
    // return a clear message when this email is already registered.
    const existingUser = await User.exists({ email });
    if (existingUser) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }
    if (await User.exists({ username })) {
      return res.status(409).json({ error: "That username is already in use." });
    }

    const user = new User({
      username,
      email,
      birthday: new Date(`${body.birthday}T00:00:00.000Z`),
      emailVerified: false,
      emailVerificationCodeHash: "pending",
      emailVerificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      passwordHash: await bcrypt.hash(body.password, 12),
    });

    const verificationCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    user.emailVerificationCodeHash = hashVerificationCode(verificationCode);

    try {
      await user.save();
      await UserBackup.create({
        userId: user._id,
        event: "registered",
        snapshot: { username: user.username, email: user.email, birthday: user.birthday, role: user.role, status: "pending email verification", preferences: user.preferences, bookmarks: user.bookmarks || [], createdAt: user.createdAt, updatedAt: user.updatedAt }
      });
      await sendVerificationEmail(email, verificationCode);
    } catch (error) {
      await User.deleteOne({ _id: user._id });
      await UserBackup.deleteOne({ userId: user._id, event: "registered" });
      if (error.code === 11000) {
        return res.status(409).json({ error: "That email or username is already in use." });
      }
      throw error;
    }

    return res.status(201).json({ verificationRequired: true, email });
  })
);

app.post("/api/auth/verify-email", authLimiter, asyncRoute(async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the email address and six-digit code." });
  const user = await User.findOne({ email }).select("+emailVerificationCodeHash +emailVerificationExpiresAt +recoveryCodeHash");
  if (!user || user.emailVerified || !user.emailVerificationCodeHash || user.emailVerificationExpiresAt < new Date() || hashVerificationCode(code) !== user.emailVerificationCodeHash) {
    return res.status(400).json({ error: "That verification code is invalid or expired. Register again or request a new code." });
  }
  user.emailVerified = true;
  user.emailVerificationCodeHash = undefined;
  user.emailVerificationExpiresAt = undefined;
  const recoveryCode = newRecoveryCode();
  user.recoveryCodeHash = await bcrypt.hash(recoveryCode, 10);
  await user.save();
  await UserBackup.updateOne({ userId: user._id, event: "registered" }, { $set: { "snapshot.status": "active" } });
  setSessionCookie(res, user);
  return res.json({ user: publicUser(user), recoveryCode });
}));

app.post("/api/auth/resend-verification", authLimiter, asyncRoute(async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  const user = await User.findOne({ email, emailVerified: false }).select("+emailVerificationCodeHash +emailVerificationExpiresAt");
  if (user) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    user.emailVerificationCodeHash = hashVerificationCode(code);
    user.emailVerificationExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();
    try { await sendVerificationEmail(email, code); }
    catch (error) {
      user.emailVerificationCodeHash = undefined; user.emailVerificationExpiresAt = undefined; await user.save();
      throw error;
    }
  }
  res.json({ message: "If that address has an unverified account, a new code was sent." });
}));

app.post(
  "/api/auth/login",
  authLimiter,
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const validationError = validateCredentials(body, false);
    if (validationError) return res.status(400).json({ error: validationError });

    const identifier = String(body.identifier || body.email || "").trim().toLowerCase();
    const user = await User.findOne({ $or: [{ email: identifier }, { username: identifier }] })
      .select("+passwordHash +recoveryCodeHash banned");
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    if (user.emailVerified === false) return res.status(403).json({ error: "Verify your email before logging in." });
    if (user.banned) return res.status(403).json({ error: "This account is suspended. Contact CookTipid support if you think this is a mistake." });

    let recoveryCode = null;
    if (!user.recoveryCodeHash) {
      recoveryCode = newRecoveryCode();
      user.recoveryCodeHash = await bcrypt.hash(recoveryCode, 10);
      await user.save();
    }
    setSessionCookie(res, user);
    return res.json({ user: publicUser(user), recoveryCode });
  })
);

app.post("/api/auth/forgot-password", authLimiter, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const identifier = typeof body.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
  const newPassword = body.newPassword;
  const confirmPassword = body.confirmPassword;
  if (!identifier || identifier.length > 254 || typeof body.recoveryCode !== "string" ||
      typeof newPassword !== "string" || Buffer.byteLength(newPassword, "utf8") < 8 ||
      Buffer.byteLength(newPassword, "utf8") > 72 || newPassword !== confirmPassword) {
    return res.status(400).json({ error: "Enter your account email or username, recovery code, and matching new passwords (8–72 bytes)." });
  }
  const user = await User.findOne({ $or: [{ email: identifier }, { username: identifier }] }).select("+recoveryCodeHash");
  if (!user || !user.recoveryCodeHash || !(await bcrypt.compare(body.recoveryCode.trim().toUpperCase(), user.recoveryCodeHash))) {
    return res.status(400).json({ error: "Account details or recovery code are incorrect." });
  }
  const replacementCode = newRecoveryCode();
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.recoveryCodeHash = await bcrypt.hash(replacementCode, 10);
  await user.save();
  return res.json({ message: "Password changed. Save your new recovery code.", recoveryCode: replacementCode });
}));

app.get("/api/auth/me", asyncRoute(async (req, res) => {
  const token = req.cookies[cookieName];
  if (!token) return res.json({ user: null });

  let claims;
  try {
    claims = jwt.verify(token, jwtSecret);
  } catch (_error) {
    res.clearCookie(cookieName, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/"
    });
    return res.json({ user: null });
  }
  const user = await User.findById(claims.sub).select("username email role banned");
  if (!user || user.banned) {
    res.clearCookie(cookieName, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
    return res.json({ user: null });
  }
  return res.json({ user: publicUser(user) });
}));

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
app.get("/favicon.svg", (_req, res) => {
  res.set("Cache-Control", "no-cache, no-store, must-revalidate");
  res.type("image/svg+xml").sendFile(path.join(__dirname, "public", "favicon.svg"));
});
app.get("/recipe.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "recipe.html"));
});
app.get("/profile.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "profile.html"));
});
app.get("/member.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "member.html"));
});
app.get("/create-recipe.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "create-recipe.html"));
});
app.use("/images", express.static(path.join(__dirname, "public", "images"), { dotfiles: "deny", maxAge: "1d" }));
app.use("/src", express.static(path.join(__dirname, "src"), { dotfiles: "deny" }));

app.use((error, _req, res, _next) => {
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body must be valid JSON." });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "The submitted data is too large. Recipe photos must be 5 MB or smaller." });
  }
  console.error("Request failed:", error.name || "Error");
  return res.status(500).json({ error: "Something went wrong. Please try again." });
});

async function start() {
  await mongoose.connect(process.env.MONGODB_URI);
  const backupDbName = (process.env.MONGODB_BACKUP_DB || "cooktipid_backups").trim();
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(backupDbName)) throw new Error("MONGODB_BACKUP_DB must be a simple database name.");
  UserBackup = mongoose.connection.useDb(backupDbName, { useCache: true })
    .model("CookTipidUserBackup", userBackupSchema, "userbackups");
  await UserBackup.init();
  await User.init();
  // Older registrations saved the same identity in both fields. Keep username as the sole stored name.
  await User.collection.updateMany(
    { username: { $exists: true }, name: { $exists: true } },
    { $unset: { name: "" } }
  );
  await User.updateMany({ role: { $exists: false } }, { $set: { role: "user" } });
  const oldAccounts = await User.find().select("username email role preferences bookmarks createdAt updatedAt").lean();
  if (oldAccounts.length) await UserBackup.bulkWrite(oldAccounts.map(account => ({
    updateOne: {
      filter: { userId: account._id, event: "registered" },
      update: { $setOnInsert: { userId: account._id, event: "registered", snapshot: {
        username: account.username || "", email: account.email, role: account.role || "user", status: "active",
        preferences: account.preferences || { ingredients: [], category: "all", minPrice: 0, maxPrice: 500 }, bookmarks: account.bookmarks || [],
        createdAt: account.createdAt, updatedAt: account.updatedAt
      } } },
      upsert: true
    }
  })), { ordered: false });
  await CommunityRecipe.updateMany({ source: { $exists: false } }, { $set: { source: "community" } });
  await seedBuiltInRecipes();
  app.listen(port, () => {
    console.log(`CookTipid is listening on port ${port}.`);
  });
}

async function seedBuiltInRecipes() {
  // Add any missing initial recipes without overwriting database edits to existing recipes.
  const recipes = JSON.parse(fs.readFileSync(path.join(__dirname, "recipe-seed.json"), "utf8"));
  // If the earlier student-dessert draft was already seeded, reuse its record so
  // existing bookmarks and private meal plans continue to point to the recipe.
  const bananaCue = recipes.find(recipe => recipe.name === "Banana Cue");
  if (bananaCue && !(await CommunityRecipe.exists({ slug: "banana-cue", source: "built-in" }))) {
    const draftDessert = await CommunityRecipe.findOne({ slug: "minatamis-na-saging", source: "built-in" }).select("_id").lean();
    if (draftDessert) {
      await CommunityRecipe.updateOne({ _id: draftDessert._id }, { $set: {
        slug: "banana-cue", name: bananaCue.name, price: bananaCue.price, priceBasis: "whole-recipe",
        time: bananaCue.time, prepTime: bananaCue.prepTime || 0, servings: bananaCue.servings,
        category: bananaCue.category, ingredients: bananaCue.ingredients, steps: bananaCue.steps,
        directionsVersion: bananaCue.directionsVersion || 1, desc: bananaCue.desc,
        tips: bananaCue.tips || "", emoji: bananaCue.emoji,
        imageUrl: fs.existsSync(path.join(__dirname, "public", "images", "banana-cue.jpg")) ? "/images/banana-cue.jpg" : ""
      } });
    }
  }
  const operations = recipes.map(recipe => {
    const slug = recipe.name.toLocaleLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return {
      updateOne: {
        filter: { slug, source: "built-in" },
        update: { $setOnInsert: {
        slug, name: recipe.name, price: recipe.price, time: recipe.time,
        category: recipe.category, ingredients: recipe.ingredients, steps: recipe.steps,
        directionsVersion: recipe.directionsVersion || 2,
        desc: recipe.desc, difficulty: recipe.difficulty, emoji: recipe.emoji,
        prepTime: recipe.prepTime || 0, servings: recipe.servings || 1, priceBasis: "whole-recipe", tips: recipe.tips || "",
        imageUrl: fs.existsSync(path.join(__dirname, "public", "images", slug + ".jpg")) ? "/images/" + slug + ".jpg" : "", source: "built-in",
        authorName: "CookTipid kitchen", verified: true, reviewedAt: new Date()
        } },
        upsert: true
      }
    };
  });
  const result = await CommunityRecipe.bulkWrite(operations);
  if (result.upsertedCount) {
    console.log(`Added ${result.upsertedCount} built-in recipes to MongoDB; ${recipes.length} are in the seed catalog.`);
  } else {
    console.log(`Built-in MongoDB recipe catalog is ready (${recipes.length} recipes).`);
  }
  // Apply reviewed direction updates once per recipe version without replacing newer edits.
  for (const recipe of recipes) {
    const slug = recipe.name.toLocaleLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const directionsVersion = recipe.directionsVersion || 2;
    const legacyPrice = await CommunityRecipe.findOne({ slug, source: "built-in", priceBasis: { $ne: "whole-recipe" } }).select("_id price").lean();
    if (legacyPrice) {
      const servings = Math.max(1, Number(recipe.servings) || 1);
      await CommunityRecipe.updateOne(
        { _id: legacyPrice._id, priceBasis: { $ne: "whole-recipe" } },
        { $set: { price: Math.round(Number(legacyPrice.price) * servings), priceBasis: "whole-recipe", servings } }
      );
    }
    if (fs.existsSync(path.join(__dirname, "public", "images", slug + ".jpg"))) {
      await CommunityRecipe.updateOne(
        { slug, source: "built-in", $or: [{ imageUrl: "" }, { imageUrl: { $exists: false } }] },
        { $set: { imageUrl: "/images/" + slug + ".jpg" } }
      );
    }
    await CommunityRecipe.updateOne(
      { slug, source: "built-in", directionsVersion: { $ne: directionsVersion } },
      { $set: { steps: recipe.steps, directionsVersion } }
    );
  }
}

start().catch((error) => {
  const sanitize = value => String(value || "")
    .replace(/(mongodb(?:\+srv)?:\/\/)[^@\s/]+@/gi, "$1<redacted>@")
    .replace(/(password|passwd|pwd)=([^&\s]+)/gi, "$1=<redacted>");
  const safeMessage = sanitize(error.message);
  console.error("Could not start CookTipid:", error.name || "database connection error");
  if (safeMessage) console.error(safeMessage);
  if (error.name === "MongooseServerSelectionError") {
    const servers = error.reason && error.reason.servers;
    if (servers && typeof servers[Symbol.iterator] === "function") {
      for (const [address, server] of servers) {
        const cause = server && server.error;
        const detail = cause
          ? `${cause.name || cause.codeName || "connection error"}${cause.code ? ` (${cause.code})` : ""}${cause.message ? `: ${sanitize(cause.message)}` : ""}`
          : (server && server.type) || "unavailable";
        console.error(`MongoDB node ${address}: ${detail}`);
      }
    }
    console.error("If nodes show authentication failed, check the database username/password in .env. If they show timeout or TLS errors, check Atlas Network Access, VPN/firewall, and cluster status.");
  }
  process.exitCode = 1;
});

const { useEffect, useMemo, useRef, useState } = React;

// Standardize ingredient names for matching, regardless of capitalization or spaces.
function normalize(value) {
  return value.toLocaleLowerCase().trim();
}

const PANTRY_ITEMS = [
  "Rice", "Egg", "Garlic", "Onion", "Tomato", "Potato", "Chicken", "Pork",
  "Tofu", "Canned sardines", "Canned tuna", "Malunggay", "Kangkong", "Pechay",
  "Cabbage", "Carrot", "Longganisa", "Hotdog", "Noodles", "Mung beans",
  "Eggplant", "Banana", "Bean sprouts", "Ginger", "Misua", "Pandesal",
  "Brown sugar", "Corn", "Glutinous rice", "Coconut milk", "Cornstarch", "Sugar"
];

function PasswordInput({ id, label, name, ...props }) {
  const [visible, setVisible] = useState(false);
  return <div className="field"><label htmlFor={id}>{label}</label><div className="password-field-control">
    <input id={id} name={name} type={visible ? "text" : "password"} {...props} />
    <button type="button" className="password-reveal" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(value => !value)}>{visible ? "Hide" : "Show"}</button>
  </div></div>;
}

const MAIN_MEAL_TYPES = ["breakfast", "lunch", "dinner", "dessert"];
function mealTypeLabel(category) {
  if (MAIN_MEAL_TYPES.includes(category)) return category[0].toUpperCase() + category.slice(1);
  return "Others";
}

function App() {
  // Store the current filters, selections, dialog state, and authenticated account in React state.
  const [selectedIngredients, setSelectedIngredients] = useState(
    new Set(["rice", "egg", "garlic", "onion"])
  );
  const [search, setSearch] = useState("");
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState(500);
  const [category, setCategory] = useState("all");
  const [catalogRecipes, setCatalogRecipes] = useState([]);
  const [activeRecipe, setActiveRecipe] = useState(null);
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [recoveryCodeNotice, setRecoveryCodeNotice] = useState("");
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState("");
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);

  const allRecipes = catalogRecipes;

  // Apply the exact pantry match and the other selected filters.
  const filteredRecipes = useMemo(() => {
    const query = normalize(search);
    return allRecipes.filter((recipe) => {
      const matchesQuery =
        !query ||
        [recipe.name, recipe.desc, ...recipe.ingredients].some((item) =>
          normalize(item).includes(query)
        );
      const matchesBudget = recipe.price >= minPrice && recipe.price <= maxPrice;
      const matchesCategory = category === "all" ||
        (category === "other" ? !MAIN_MEAL_TYPES.includes(recipe.category) : recipe.category === category);
      const matchesPantry =
        selectedIngredients.size === 0 ||
        [...selectedIngredients].every((ingredient) =>
          recipe.ingredients.some((item) => normalize(item) === ingredient)
        );
      return matchesQuery && matchesBudget && matchesCategory && matchesPantry;
    });
  }, [allRecipes, search, minPrice, maxPrice, category, selectedIngredients]);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not check your account.");
        if (active) setUser(result.user);
      })
      .catch((error) => {
        if (active) setAuthError(error.message || "Could not connect to the account service.");
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!user) { setProfile(null); return () => { active = false; }; }
    fetch("/api/profile").then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load your cookbook.");
      if (!active) return;
      setProfile(result);
      const prefs = result.preferences || {};
      setSelectedIngredients(new Set(prefs.ingredients || []));
      setCategory(!prefs.category || prefs.category === "all" ? "all" : MAIN_MEAL_TYPES.includes(prefs.category) ? prefs.category : "other");
      setMinPrice(prefs.minPrice ?? 0);
      setMaxPrice(prefs.maxPrice ?? 500);
    }).catch(error => { if (active) setProfileError(error.message || "Could not load your cookbook."); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    fetch("/api/recipes")
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load shared recipes.");
        if (active) setCatalogRecipes(result.recipes || []);
      })
      .catch(error => { if (active) showToast(error.message); });
    return () => { active = false; };
  }, []);

  // Ingredient and interface helpers.
  function toggleIngredient(key) {
    setSelectedIngredients((current) => {
      const next = new Set(current);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }

  function showToast(message) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2800);
  }

  useEffect(() => {
    if (window.sessionStorage.getItem("cooktipidRecipeSubmitted") === "1") {
      window.sessionStorage.removeItem("cooktipidRecipeSubmitted");
      showToast("Recipe sent to admins for review. It will appear in Recipes if approved.");
    }
  }, []);

  function closeDialog() {
    setActiveRecipe(null);
  }

  async function submitAuth(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setAuthError("");
    setAuthNotice("");
    setAuthSubmitting(true);
    try {
      const requestBody = authMode === "register"
        ? {
            username: String(data.get("username") || "").trim(),
            email: String(data.get("email") || "").trim(),
            password: String(data.get("password") || ""),
            confirmPassword: String(data.get("confirmPassword") || ""),
            birthday: String(data.get("birthday") || "")
          }
        : authMode === "verify"
          ? { email: pendingVerificationEmail, code: String(data.get("verificationCode") || "").trim() }
        : authMode === "forgot"
          ? {
              identifier: String(data.get("identifier") || "").trim(),
              recoveryCode: String(data.get("recoveryCode") || "").trim(),
              newPassword: String(data.get("newPassword") || ""),
              confirmPassword: String(data.get("confirmPassword") || "")
            }
          : {
              identifier: String(data.get("identifier") || "").trim(),
              password: String(data.get("password") || "")
            };
      const endpoint = authMode === "register" ? "/api/auth/register"
        : authMode === "verify" ? "/api/auth/verify-email"
        : authMode === "forgot" ? "/api/auth/forgot-password" : "/api/auth/login";
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed.");
      form.reset();
      if (authMode === "forgot") {
        setRecoveryCodeNotice(result.recoveryCode || "");
        setAuthMode("login");
        setAuthError("");
        return;
      }
      if (authMode === "register") {
        setPendingVerificationEmail(result.email);
        setAuthMode("verify");
        setAuthError("");
        return;
      }
      setPendingVerificationEmail("");
      setUser(result.user);
      setRecoveryCodeNotice(result.recoveryCode || "");
      showToast(authMode === "verify" ? "Email verified. Your account is ready." : "Welcome back!");
    } catch (error) {
      setAuthError(error.message || "Could not connect to the account service.");
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function resendVerificationCode() {
    setAuthError(""); setAuthNotice(""); setAuthSubmitting(true);
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: pendingVerificationEmail })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not send a new code.");
      setAuthNotice(result.message || "A new code was sent.");
    } catch (error) { setAuthError(error.message || "Could not send a new code."); }
    finally { setAuthSubmitting(false); }
  }

  async function logout() {
    if (!window.confirm("Are you sure you want to log out?")) return;
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not log out.");
      setAuthMode("login");
      setAuthError("");
      setUser(null);
    } catch (error) {
      showToast(error.message || "Could not connect to the account service.");
    }
  }

  function switchAuthMode(nextMode) {
    document.querySelector(".auth-form")?.reset();
    setAuthError("");
    setAuthNotice("");
    setRecoveryCodeNotice("");
    setAuthMode(nextMode);
  }

  async function savePreferences() {
    setProfileBusy(true); setProfileError("");
    try {
      const response = await fetch("/api/profile/preferences", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ingredients: [...selectedIngredients], category, minPrice, maxPrice })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save your preferences.");
      setProfile(current => current ? { ...current, preferences: result.preferences } : current);
      showToast("Your meal preferences are saved.");
    } catch (error) { setProfileError(error.message || "Could not save your preferences."); }
    finally { setProfileBusy(false); }
  }

  async function toggleBookmark(recipe) {
    setProfileBusy(true); setProfileError("");
    try {
      const response = await fetch("/api/profile/bookmarks/" + encodeURIComponent(recipe.id), { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update bookmark.");
      const refreshed = await fetch("/api/profile");
      const profileResult = await refreshed.json();
      if (!refreshed.ok) throw new Error(profileResult.error || "Could not refresh your cookbook.");
      setProfile(profileResult);
      showToast(result.bookmarked ? "Saved to your bookmarks." : "Removed from your bookmarks.");
    } catch (error) { setProfileError(error.message || "Could not update bookmark."); }
    finally { setProfileBusy(false); }
  }

  if (authLoading) {
    return (
      <main className="auth-page auth-loading">
        <div className="auth-loading-card" role="status" aria-live="polite">
          <p>Checking your account…</p>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="auth-page">
        <section className="auth-panel" aria-labelledby="auth-title">
          <a className="brand auth-brand" href="/" aria-label="CookTipid home">
            <span>COOK<span>TIPID</span></span>
          </a>
          <h1 id="auth-title">
            {authMode === "register" ? "Create an account" : authMode === "forgot" ? "Reset your password" : authMode === "verify" ? "Verify your email" : "Welcome back"}
          </h1>
          <p className="auth-description">
            {authMode === "register"
              ? "Create your account to continue to CookTipid."
              : authMode === "forgot"
                ? "Use your email or username and saved recovery code. No email service is needed."
                : authMode === "verify" ? `Enter the six-digit code sent to ${pendingVerificationEmail}.`
                : "Log in to continue to CookTipid."}
          </p>
          {recoveryCodeNotice && <div className="recovery-notice" role="status">
            <strong>Save your new recovery code now:</strong><code>{recoveryCodeNotice}</code>
            <span>It is shown once and is needed to reset your password.</span>
          </div>}
          <form key={authMode} className="auth-form" onSubmit={submitAuth}>
            {authMode === "verify" && <div className="field"><label htmlFor="verification-code">Email verification code</label><input id="verification-code" name="verificationCode" inputMode="numeric" pattern="[0-9]{6}" maxLength="6" required autoComplete="one-time-code" placeholder="6-digit code" /></div>}
            {authMode === "register" && <div className="field">
              <label htmlFor="auth-username">Username</label>
              <input id="auth-username" name="username" autoComplete="username" autoFocus required minLength="3" maxLength="24" pattern="[A-Za-z]+" title="Use letters only." placeholder="3–24 letters only" />
            </div>}
            {authMode === "register" && <div className="field"><label htmlFor="auth-birthday">Birthday</label><input id="auth-birthday" name="birthday" type="date" required max={new Date().toISOString().slice(0, 10)} autoComplete="bday" /></div>}
            {authMode !== "verify" && <>
            <div className="field">
              <label htmlFor="auth-identifier">{authMode === "register" ? "Email" : "Email or username"}</label>
              <input
                id="auth-identifier"
                name={authMode === "register" ? "email" : "identifier"}
                type={authMode === "register" ? "email" : "text"}
                autoComplete={authMode === "register" ? "email" : "username"}
                autoFocus={authMode !== "register"}
                required
                placeholder={authMode === "register" ? "you@example.com" : "Email or username"}
              />
            </div>
            {authMode === "forgot" && <>
              <div className="field">
                <label htmlFor="recovery-code">Recovery code</label>
                <input id="recovery-code" name="recoveryCode" required autoComplete="off" placeholder="Your saved recovery code" />
              </div>
              <PasswordInput id="new-password" label="New password" name="newPassword" required minLength="8" maxLength="72" autoComplete="new-password" placeholder="At least 8 characters" />
              <PasswordInput id="confirm-new-password" label="Confirm new password" name="confirmPassword" required minLength="8" maxLength="72" autoComplete="new-password" placeholder="Type the new password again" />
            </>}
            {authMode !== "forgot" && <>
            <PasswordInput id="auth-password" name="password" label="Password" autoComplete={authMode === "register" ? "new-password" : "current-password"} required minLength="8" maxLength="72" placeholder="At least 8 characters" />
            {authMode === "register" && <PasswordInput id="auth-confirm-password" name="confirmPassword" label="Confirm password" required minLength="8" maxLength="72" autoComplete="new-password" placeholder="Type your password again" />}
            </>}
            </>}
            {authError && <p className="auth-error" role="alert">{authError}</p>}
            {authNotice && <p className="auth-success" role="status">{authNotice}</p>}
            <button className="primary-btn auth-submit" type="submit" disabled={authSubmitting}>
              {authSubmitting
                ? "Please wait…"
                : authMode === "register"
                  ? "Create account"
                  : authMode === "verify" ? "Verify email and continue"
                  : authMode === "forgot" ? "Change password" : "Log in"}
            </button>
          </form>
          {authMode === "verify" && <p className="auth-switch"><button type="button" disabled={authSubmitting} onClick={resendVerificationCode}>Resend code</button></p>}
          {authMode === "login" && <p className="auth-switch">
            <button type="button" onClick={() => switchAuthMode("forgot")}>Forgot password?</button>
          </p>}
          <p className="auth-switch">
            {authMode === "register" ? "Already have an account?" : authMode === "forgot" ? "Remembered it?" : authMode === "verify" ? "Need to start over?" : "New to CookTipid?"}
            {" "}
            <button
              type="button"
              onClick={() => switchAuthMode(authMode === "register" || authMode === "forgot" || authMode === "verify" ? "login" : "register")}
            >
              {authMode === "register" || authMode === "forgot" || authMode === "verify" ? "Log in" : "Register"}
            </button>
          </p>
        </section>
      </main>
    );
  }

  return (
    <>
      {/* Sticky navigation and account actions. */}
      <header className="topbar">
        <div className="wrap nav">
          <a className="brand" href="#" aria-label="CookTipid home">
            <span>COOK<span>TIPID</span></span>
          </a>
          <nav className="nav-links" aria-label="Main navigation">
            <a href="#recipes">Recipes</a>
            <a href="#ingredients">My ingredients</a>
            <a className="nav-cta" href="/create-recipe.html">＋ Share your recipe</a>
            <a className="auth-button" href="/profile.html">My Cookbook</a>
            <span className="auth-user" title={user.email}>Hi, {user.name}</span>
            <button type="button" className="auth-button" onClick={logout}>Log out</button>
          </nav>
        </div>
      </header>
      {recoveryCodeNotice && <div className="wrap recovery-notice recovery-main" role="status">
        <strong>Save your recovery code now:</strong><code>{recoveryCodeNotice}</code>
        <span>You’ll need it if you forget your password.</span>
        <button type="button" className="clear-btn" onClick={() => setRecoveryCodeNotice("")}>I saved it</button>
      </div>}

      {/* Main page content. */}
      <main className="main-page">
        {/* Introductory hero and primary navigation links. */}
        <section className="hero">
          <div className="wrap hero-grid">
            <div>
              <span className="eyebrow">🇵🇭 Lutong bahay, pasok sa budget</span>
              <h1>What's in your kitchen? <em>Let's cook.</em></h1>
              <p className="hero-copy">Discover easy Filipino meals from the ingredients you already have. Masarap, simple, at hindi magastos.</p>
              <div className="hero-actions">
                <a className="primary-btn" href="#ingredients">Find my next ulam <span aria-hidden="true">→</span></a>
                <a className="text-link" href="#recipes">Browse recipes</a>
              </div>
            </div>
            <div className="hero-art" aria-hidden="true">
              <div className="hero-orbit">🍲</div>
              <div className="float-note note-one">💸 Set your budget<small>Choose ₱0–₱500</small></div>
              <div className="float-note note-two">🥬 Cook what you have<small>Less waste, more sarap</small></div>
            </div>
          </div>
        </section>

        {/* Ingredient picker used to match recipes to the user's pantry. */}
        <section className="wrap" id="ingredients" aria-labelledby="ingredient-title">
          <div className="finder-card">
            <div className="finder-heading">
              <div>
                <h2 id="ingredient-title">What's in your pantry?</h2>
                <p>Tap ingredients you have, set your budget and meal type, then save them for personalized meal matches next time.</p>
              </div>
              <span className="step-badge">STEP 1 · PICK INGREDIENTS</span>
            </div>
            <div className="ingredient-list" aria-label="Available ingredients">
              {PANTRY_ITEMS.map((ingredient) => {
                const key = normalize(ingredient);
                const active = selectedIngredients.has(key);
                return (
                  <button
                    type="button"
                    key={key}
                    className={"ingredient-chip" + (active ? " active" : "")}
                    aria-pressed={active}
                    onClick={() => toggleIngredient(key)}
                  >
                    {ingredient}
                  </button>
                );
              })}
            </div>
            <div className="finder-bottom">
              <div className="selection-note" aria-live="polite">
                {selectedIngredients.size ? (
                  <><strong>{selectedIngredients.size} ingredients selected</strong> · Showing recipes that match your pantry.</>
                ) : (
                  "No ingredients selected · Showing the full recipe catalog."
                )}
              </div>
              <button
                type="button"
                className="clear-btn"
                onClick={() => setSelectedIngredients(new Set())}
              >
                Clear selection
              </button>
              <button type="button" className="auth-button" disabled={profileBusy || !profile} onClick={savePreferences}>
                {profileBusy ? "Saving…" : "Save my preferences"}
              </button>
            </div>
            {profileError && <p className="auth-error" role="alert">{profileError}</p>}
          </div>
        </section>

        {/* Recipe search, filters, and matching recipe cards. */}
        <section className="catalog wrap" id="recipes" aria-labelledby="recipes-title">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Made for your kitchen</span>
              <h2 id="recipes-title">Find your next favorite</h2>
              <p>Compare the estimated ingredient cost for a complete recipe batch and its listed servings.</p>
            </div>
            <span className="result-count" aria-live="polite">
              {filteredRecipes.length} {filteredRecipes.length === 1 ? "recipe" : "recipes"}
            </span>
          </div>
          <div className="filters">
            <label className="search-box">
              <span aria-hidden="true">⌕</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search a recipe or ingredient…"
                aria-label="Search recipes or ingredients"
              />
            </label>
            <fieldset className="budget-range">
              <legend>Estimated cost for whole recipe (₱0–₱500)</legend>
              <label>Min
                <input type="number" min="0" max={maxPrice} step="1" value={minPrice}
                  onChange={event => setMinPrice(Math.min(maxPrice, Math.max(0, Number(event.target.value) || 0)))}
                  aria-label="Minimum recipe price in pesos" />
              </label>
              <span aria-hidden="true">to</span>
              <label>Max
                <input type="number" min={minPrice} max="500" step="1" value={maxPrice}
                  onChange={event => setMaxPrice(Math.max(minPrice, Math.min(500, Number(event.target.value) || 0)))}
                  aria-label="Maximum recipe price in pesos" />
              </label>
            </fieldset>
            <select
              className="filter-select"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              aria-label="Filter by meal type"
            >
              <option value="all">All meals</option>
              <option value="breakfast">Breakfast</option>
              <option value="lunch">Lunch</option>
              <option value="dinner">Dinner</option>
              <option value="dessert">Dessert</option>
              <option value="other">Others</option>
            </select>
          </div>
          <div className="recipe-grid">
            {filteredRecipes.length ? filteredRecipes.map((recipe) => {
              return (
                <article className="recipe-card" key={recipe.id}>
                  <div className="recipe-visual">
                    <span aria-hidden="true">{recipe.emoji}</span>
                    {recipe.imageUrl && <img src={recipe.imageUrl} alt={recipe.name} onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                    <span className="price-tag">~₱{recipe.price} total · serves {recipe.servings || 1}</span>
                  </div>
                  <div className="recipe-content">
                    <div className="recipe-topline">
                      <span className="recipe-category">{mealTypeLabel(recipe.category)}</span>
                      {recipe.verified && <span className="verified-badge">✓ Verified</span>}
                      <span className="time">◷ {recipe.time} min</span>
                    </div>
                    <h3>{recipe.name}</h3>
                    <p>{recipe.desc}</p>
                    <small className="recipe-author">Shared by {recipe.authorId ? <a href={"/member.html?id=" + encodeURIComponent(recipe.authorId)}>@{recipe.authorName}</a> : (recipe.authorName || "CookTipid kitchen")}</small>
                    <div className="match-note">
                      {selectedIngredients.size
                        ? `✓ All ${selectedIngredients.size} selected ingredients match`
                        : "\u00a0"}
                    </div>
                    <div className="card-bottom">
                      <span className="difficulty">{recipe.difficulty}</span>
                      <button
                        type="button"
                        className="view-recipe"
                        onClick={() => setActiveRecipe(recipe)}
                      >
                        View recipe →
                      </button>
                      <button type="button" className="bookmark-button"
                        aria-label={(profile?.bookmarks || []).some(item => item.id === recipe.id) ? "Remove bookmark" : "Bookmark recipe"}
                        aria-pressed={(profile?.bookmarks || []).some(item => item.id === recipe.id)}
                        disabled={profileBusy} onClick={() => toggleBookmark(recipe)}>
                        {(profile?.bookmarks || []).some(item => item.id === recipe.id) ? "♥ Saved" : "♡ Save"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            }) : (
              <div className="empty-state">
                <div>🧺</div>
                <h3>No recipes found just yet</h3>
                <p>{selectedIngredients.size
                  ? `No recipe contains all ${selectedIngredients.size} selected ingredients. Clear some pantry selections to see more meals.`
                  : "Try a different search or clear some filters to see more meals."}</p>
              </div>
            )}
          </div>
        </section>

        {/* Dedicated page contains the detailed community recipe submission form. */}
        <section className="custom-section" id="custom">
          <div className="wrap custom-grid">
            <div className="custom-copy">
              <span className="eyebrow">Your custom cookbook</span>
              <h2>Share your sariling recipe.</h2>
              <p>Submit a detailed recipe with ingredient amounts, cooking directions, helpful tips, and an optional food photo. An admin reviews each community recipe before it appears.</p>
            </div>
            <div className="custom-form"><p>We ask for serving size, prep and cooking time, ingredient amounts, detailed steps, allergen notes, and a photo if you have one.</p><a className="primary-btn" href="/create-recipe.html">Open recipe submission form →</a></div>
          </div>
        </section>
      </main>

      {/* Site footer and recipe information note. */}
      <footer>
        <div className="wrap footer-row">
          <span className="footer-brand">COOKTIPID</span>
          <span>Sarap na, tipid pa. Made for Filipino home cooks.</span>
          <span>Recipe costs estimate the full batch; local prices and store pack sizes can change what you pay.</span>
        </div>
      </footer>

      {activeRecipe && <div className="recipe-panel-backdrop" onClick={closeDialog}>
        <aside className="recipe-panel" aria-labelledby="panel-recipe-title" onClick={event => event.stopPropagation()}>
          <button type="button" className="dialog-close panel-close" aria-label="Close recipe panel" onClick={closeDialog}>×</button>
          {activeRecipe.imageUrl && <img className="panel-image" src={activeRecipe.imageUrl} alt={activeRecipe.name} onError={event => { event.currentTarget.style.display = "none"; }} />}
          <span className="recipe-category">{mealTypeLabel(activeRecipe.category)}</span>
          {activeRecipe.verified && <span className="verified-badge">✓ Verified recipe</span>}
          <h2 id="panel-recipe-title">{activeRecipe.name}</h2>
          <p>{activeRecipe.desc}{activeRecipe.authorName ? " · Shared by " + activeRecipe.authorName : ""}</p>
          <div className="dialog-meta"><span>~₱{activeRecipe.price} total · serves {activeRecipe.servings || 1}</span><span>◷ {activeRecipe.time} min</span></div>
          <h3>Ingredients</h3>
          <ul>{activeRecipe.ingredients.slice(0, 5).map((item, index) => <li key={index}>{item}</li>)}</ul>
          <a className="primary-btn full-recipe-link" href={"/recipe.html?id=" + encodeURIComponent(activeRecipe.slug || activeRecipe.id)}>View Full Recipe →</a>
        </aside>
      </div>}

      {/* Temporary status message for completed actions. */}
      <div className={"toast" + (toast ? " show" : "")} role="status" aria-live="polite">
        {toast}
      </div>
    </>
  );
}

// Mount the React app in the root element from index.html.
ReactDOM.createRoot(document.getElementById("root")).render(<App />);

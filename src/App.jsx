const { useEffect, useMemo, useRef, useState } = React;

// Standardize ingredient names for matching, regardless of capitalization or spaces.
function normalize(value) {
  return value.toLocaleLowerCase().trim();
}

function App() {
  // Store the current filters, selections, dialog state, and authenticated account in React state.
  const [selectedIngredients, setSelectedIngredients] = useState(
    new Set(["rice", "egg", "garlic", "onion"])
  );
  const [search, setSearch] = useState("");
  const [budget, setBudget] = useState("all");
  const [category, setCategory] = useState("all");
  const [customMeals, setCustomMeals] = useState([]);
  const [activeRecipe, setActiveRecipe] = useState(null);
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState(null);
  const [authError, setAuthError] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [toast, setToast] = useState("");
  const dialogRef = useRef(null);
  const authDialogRef = useRef(null);
  const toastTimer = useRef(null);

  // Combine built-in recipes with meals added through the custom recipe form.
  const allRecipes = useMemo(
    () => [...window.RECIPES, ...customMeals],
    [customMeals]
  );

  // Apply search, budget, category, and pantry filters, then rank by pantry matches.
  const filteredRecipes = useMemo(() => {
    const query = normalize(search);
    return allRecipes.filter((recipe) => {
      const matchesQuery =
        !query ||
        [recipe.name, recipe.desc, ...recipe.ingredients].some((item) =>
          normalize(item).includes(query)
        );
      const matchesBudget =
        budget === "all" ||
        (budget === "student"
          ? recipe.price >= 50 && recipe.price <= 100
          : recipe.price < 100);
      const matchesCategory =
        category === "all" || recipe.category === category;
      const matchesPantry =
        selectedIngredients.size === 0 ||
        recipe.ingredients.some((item) =>
          selectedIngredients.has(normalize(item))
        );
      return matchesQuery && matchesBudget && matchesCategory && matchesPantry;
    }).sort((a, b) => {
      const aMatches = a.ingredients.filter((item) =>
        selectedIngredients.has(normalize(item))
      ).length;
      const bMatches = b.ingredients.filter((item) =>
        selectedIngredients.has(normalize(item))
      ).length;
      return bMatches - aMatches;
    });
  }, [allRecipes, search, budget, category, selectedIngredients]);

  // Open each native dialog when its corresponding state becomes active.
  useEffect(() => {
    if (activeRecipe && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
    }
  }, [activeRecipe]);

  useEffect(() => {
    if (authMode && authDialogRef.current && !authDialogRef.current.open) {
      authDialogRef.current.showModal();
    }
  }, [authMode]);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not check your account.");
        if (active) setUser(result.user);
      })
      .catch((error) => {
        if (active) showToast(error.message || "Could not connect to the account service.");
      });
    return () => {
      active = false;
    };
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

  function closeDialog() {
    dialogRef.current?.close();
    setActiveRecipe(null);
  }

  function closeAuthDialog() {
    authDialogRef.current?.close();
    setAuthMode(null);
    setAuthError("");
  }

  async function submitAuth(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setAuthError("");
    setAuthSubmitting(true);
    try {
      const response = await fetch(
        authMode === "register" ? "/api/auth/register" : "/api/auth/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: String(data.get("name") || "").trim(),
            email: String(data.get("email") || "").trim(),
            password: String(data.get("password") || "")
          })
        }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Authentication failed.");
      setUser(result.user);
      form.reset();
      closeAuthDialog();
      showToast(authMode === "register" ? "Your account is ready." : "Welcome back!");
    } catch (error) {
      setAuthError(error.message || "Could not connect to the account service.");
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not log out.");
      setUser(null);
      showToast("You have logged out.");
    } catch (error) {
      showToast(error.message || "Could not connect to the account service.");
    }
  }

  // Add a user-submitted meal to the catalog and switch the view to custom meals.
  function submitCustomMeal(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const ingredients = String(data.get("ingredients"))
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    setCustomMeals((current) => [{
      name: String(data.get("name")).trim(),
      price: Number(data.get("price")),
      time: 30,
      category: "custom",
      difficulty: "Your recipe",
      emoji: "🍽️",
      desc:
        "A CookTipid community recipe made with " +
        ingredients.slice(0, 3).join(", ") +
        (ingredients.length > 3 ? " and more." : "."),
      ingredients,
      steps: String(data.get("steps"))
        .split(/\n+/)
        .map((step) => step.trim())
        .filter(Boolean)
    }, ...current]);
    form.reset();
    setSelectedIngredients(new Set());
    setCategory("custom");
    setBudget("all");
    document.getElementById("recipes").scrollIntoView({ behavior: "smooth" });
    showToast("Your meal was added to the recipe list!");
  }

  return (
    <>
      {/* Sticky navigation and account actions. */}
      <header className="topbar">
        <div className="wrap nav">
          <a className="brand" href="#" aria-label="CookTipid home">
            <span className="brand-mark">🍳</span>
            <span>COOK<span>TIPID</span></span>
          </a>
          <nav className="nav-links" aria-label="Main navigation">
            <a href="#recipes">Recipes</a>
            <a href="#ingredients">My ingredients</a>
            <a className="nav-cta" href="#custom">＋ Share a meal</a>
            {user ? (
              <>
                <span className="auth-user" title={user.email}>Hi, {user.name}</span>
                <button type="button" className="auth-button" onClick={logout}>Log out</button>
              </>
            ) : (
                <>
                  <button
                    type="button"
                    className="auth-button"
                    onClick={() => {
                      setAuthError("");
                      setAuthMode("login");
                    }}
                  >
                    Log in
                  </button>
                  <button
                    type="button"
                    className="auth-button auth-button-secondary"
                    onClick={() => {
                      setAuthError("");
                      setAuthMode("register");
                    }}
                  >
                    Register
                  </button>
                </>
            )}
          </nav>
        </div>
      </header>

      {/* Main page content. */}
      <main>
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
              <div className="float-note note-one">💸 Student-friendly<small>Meals from ₱50</small></div>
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
                <p>Tap the ingredients you have and we'll find recipes that use them.</p>
              </div>
              <span className="step-badge">STEP 1 · PICK INGREDIENTS</span>
            </div>
            <div className="ingredient-list" aria-label="Available ingredients">
              {window.PANTRY.map((ingredient) => {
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
            </div>
          </div>
        </section>

        {/* Recipe search, filters, and matching recipe cards. */}
        <section className="catalog wrap" id="recipes" aria-labelledby="recipes-title">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Made for your kitchen</span>
              <h2 id="recipes-title">Find your next favorite</h2>
              <p>Everyday Filipino recipes, with an estimated budget per serving.</p>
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
            <select
              className="filter-select"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              aria-label="Filter by budget"
            >
              <option value="all">Any budget</option>
              <option value="student">Student · ₱50–₱100</option>
              <option value="under100">Under ₱100</option>
            </select>
            <select
              className="filter-select"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              aria-label="Filter by meal type"
            >
              <option value="all">All meals</option>
              <option value="ulam">Ulam</option>
              <option value="gulay">Gulay</option>
              <option value="merienda">Merienda</option>
              <option value="custom">Custom meals</option>
            </select>
          </div>
          <div className="recipe-grid">
            {filteredRecipes.length ? filteredRecipes.map((recipe) => {
              const matchCount = recipe.ingredients.filter((item) =>
                selectedIngredients.has(normalize(item))
              ).length;
              return (
                <article className="recipe-card" key={recipe.name}>
                  <div className="recipe-visual" aria-hidden="true">
                    {recipe.emoji}
                    <span className="price-tag">~₱{recipe.price} / serving</span>
                  </div>
                  <div className="recipe-content">
                    <div className="recipe-topline">
                      <span className="recipe-category">
                        {recipe.category === "custom" ? "Custom meal" : recipe.category}
                      </span>
                      <span className="time">◷ {recipe.time} min</span>
                    </div>
                    <h3>{recipe.name}</h3>
                    <p>{recipe.desc}</p>
                    <div className="match-note">
                      {selectedIngredients.size
                        ? `✓ ${matchCount} pantry ingredient${matchCount === 1 ? "" : "s"} match`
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
                    </div>
                  </div>
                </article>
              );
            }) : (
              <div className="empty-state">
                <div>🧺</div>
                <h3>No recipes found just yet</h3>
                <p>Try a different search or clear some filters to see more meals.</p>
              </div>
            )}
          </div>
        </section>

        {/* Form for contributing a custom community meal. */}
        <section className="custom-section" id="custom">
          <div className="wrap custom-grid">
            <div className="custom-copy">
              <span className="eyebrow">Your custom cookbook</span>
              <h2>Make room for your sariling recipe.</h2>
              <p>Add your own tipid meal to the recipe list. Give it a name, budget, ingredients, and a few simple cooking steps.</p>
            </div>
            <form className="custom-form" onSubmit={submitCustomMeal}>
              <div className="field">
                <label htmlFor="meal-name">Meal name</label>
                <input id="meal-name" name="name" required maxLength="48" placeholder="e.g. Sardinas with misua" />
              </div>
              <div className="field">
                <label htmlFor="meal-price">Budget per serving (₱)</label>
                <input id="meal-price" name="price" type="number" min="1" max="5000" required placeholder="75" />
              </div>
              <div className="field full">
                <label htmlFor="meal-ingredients">Ingredients (separate with commas)</label>
                <input id="meal-ingredients" name="ingredients" required placeholder="sardinas, misua, garlic, onion" />
              </div>
              <div className="field full">
                <label htmlFor="meal-steps">How do you make it?</label>
                <textarea id="meal-steps" name="steps" required maxLength="500" placeholder="Share a few simple cooking steps…" />
              </div>
              <button className="primary-btn" type="submit">Add to community meals&nbsp; →</button>
            </form>
          </div>
        </section>
      </main>

      {/* Site footer and recipe information note. */}
      <footer>
        <div className="wrap footer-row">
          <span className="footer-brand">🍳 COOKTIPID</span>
          <span>Sarap na, tipid pa. Made for Filipino home cooks.</span>
          <span>Recipe prices are estimates and may vary by location.</span>
        </div>
      </footer>

      {/* Recipe details dialog. */}
      <dialog
        ref={dialogRef}
        aria-labelledby="dialog-title"
        onClose={() => setActiveRecipe(null)}
        onClick={(event) => {
          if (event.target === dialogRef.current) closeDialog();
        }}
      >
        {activeRecipe && (
          <>
            <div className="dialog-visual" aria-hidden="true">
              {activeRecipe.emoji}
              <button type="button" className="dialog-close" aria-label="Close recipe" onClick={closeDialog}>×</button>
            </div>
            <div className="dialog-content">
              <span className="recipe-category">
                {activeRecipe.category === "custom" ? "Custom meal" : activeRecipe.category}
              </span>
              <h2 id="dialog-title">{activeRecipe.name}</h2>
              <p>{activeRecipe.desc}</p>
              <div className="dialog-meta">
                <span>~₱{activeRecipe.price} / serving</span>
                <span>◷ {activeRecipe.time} min</span>
              </div>
              <h3>Ingredients</h3>
              <ul>{activeRecipe.ingredients.map((item) => <li key={item}>{item}</li>)}</ul>
              <h3>Cooking steps</h3>
              <ol>{activeRecipe.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
            </div>
          </>
        )}
      </dialog>

      {/* Registration and login dialog. */}
      <dialog
        ref={authDialogRef}
        className="auth-dialog"
        aria-labelledby="auth-title"
        onClose={() => setAuthMode(null)}
        onClick={(event) => {
          if (event.target === authDialogRef.current) closeAuthDialog();
        }}
      >
        {authMode && (
          <div className="auth-content">
            <button
              type="button"
              className="dialog-close auth-close"
              aria-label="Close"
              onClick={closeAuthDialog}
            >
              ×
            </button>
            <span className="eyebrow">CookTipid account</span>
            <h2 id="auth-title">
              {authMode === "register" ? "Create an account" : "Welcome back"}
            </h2>
            <p className="auth-description">
              {authMode === "register"
                ? "Create your account to get started with CookTipid."
                : "Log in to your CookTipid account."}
            </p>
            <form
              className="auth-form"
              onSubmit={submitAuth}
            >
              {authMode === "register" && (
                <div className="field">
                  <label htmlFor="auth-name">Name</label>
                  <input
                    id="auth-name"
                    name="name"
                    autoComplete="name"
                    required
                    minLength="1"
                    maxLength="48"
                    placeholder="Your name"
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                />
              </div>
              <div className="field">
                <label htmlFor="auth-password">Password</label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={authMode === "register" ? "new-password" : "current-password"}
                  required
                  minLength="8"
                  maxLength="72"
                  placeholder="At least 8 characters"
                />
              </div>
              {authError && <p className="auth-error" role="alert">{authError}</p>}
              <button className="primary-btn auth-submit" type="submit" disabled={authSubmitting}>
                {authSubmitting
                  ? "Please wait…"
                  : authMode === "register"
                    ? "Create account"
                    : "Log in"}
              </button>
            </form>
            <p className="auth-switch">
              {authMode === "register" ? "Already have an account?" : "New to CookTipid?"}
              {" "}
              <button
                type="button"
                onClick={() => {
                  setAuthError("");
                  setAuthMode(authMode === "register" ? "login" : "register");
                }}
              >
                {authMode === "register" ? "Log in" : "Register"}
              </button>
            </p>
          </div>
        )}
      </dialog>

      {/* Temporary status message for completed actions. */}
      <div className={"toast" + (toast ? " show" : "")} role="status" aria-live="polite">
        {toast}
      </div>
    </>
  );
}

// Mount the React app in the root element from index.html.
ReactDOM.createRoot(document.getElementById("root")).render(<App />);

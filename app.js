(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const config = window.PUBSTOOL_CONFIG || {};
  const apiBase = String(config.apiBase || "").replace(/\/$/, "");
  const categoriesFallback = [
    ["420", "420"], ["arab_history", "Arab history"], ["chinese_history", "Chinese history"],
    ["combat_sports", "Combat sports"], ["earth_science", "Earth science"], ["eu_soccer", "European soccer"],
    ["film_tv", "Film & television"], ["gaming", "Gaming"], ["geopolitics", "Geopolitics"],
    ["global_sports", "Global sports"], ["japanese_history", "Japanese history"], ["mathematics", "Mathematics"],
    ["music", "Music"], ["sa_soccer", "South American soccer"], ["soviet_history", "Soviet history"],
    ["spoken_language", "Spoken languages"], ["us_football", "U.S. football"], ["us_pop_culture", "U.S. pop culture"],
    ["wine_liquor", "Wine & liquor"]
  ];
  const icons = ["◈", "◉", "↗", "◷", "▧", "⊕", "▣", "⌘", "◌", "◇", "⌁", "∑", "♫", "⚽", "▤", "Aa", "◍", "✦", "◒"];
  const sampleQuestions = [
    { prompt: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Saturn"], answer: "Mars" },
    { prompt: "Which instrument typically has 88 keys?", options: ["Violin", "Piano", "Trumpet", "Flute"], answer: "Piano" },
    { prompt: "A sommelier specializes in which drink?", options: ["Coffee", "Tea", "Wine", "Beer"], answer: "Wine" }
  ];
  let user = null;
  let business = null;
  let authReady = false;
  let sessionPromise = null;
  let authMode = "signin";
  let currentGameId = null;
  let gameTimer = null;
  let lastGameQuestion = null;
  let answerPending = false;
  let pendingHostedJoinCode = null;
  let parsedQuestionImport = null;
  let nextQuestionChoiceId = 4;
  let sampleQuestionIndex = 0;
  let sampleScore = 0;
  let sampleAnswered = false;

  function toast(message, kind = "info") {
    const node = $("#toast");
    if (!node) return;
    node.textContent = String(message || "Something went wrong.");
    node.classList.toggle("cp-error", kind === "error");
    node.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { node.hidden = true; }, 4800);
  }

  function requestId() {
    return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  async function api(path, options = {}) {
    if (!apiBase) throw new Error("The API address is missing from config.js.");
    const headers = new Headers(options.headers || {});
    headers.set("Accept", "application/json");
    headers.set("X-Request-ID", requestId());
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    let response;
    try {
      response = await fetch(`${apiBase}${path}`, {
        method: options.method || (options.body === undefined ? "GET" : "POST"),
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: "include",
        headers,
        cache: "no-store"
      });
    } catch (error) {
      throw new Error("Pubstool Trivia could not be reached. Check the API domain and Cloudflare Worker deployment.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = data?.error?.message || data?.message || `The request failed (${response.status}).`;
      const error = new Error(detail);
      error.code = data?.error?.code || data?.code || "REQUEST_FAILED";
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setBusy(button, busy, label = "Working…") {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalLabel) button.dataset.originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = label;
    } else {
      button.disabled = false;
      if (button.dataset.originalLabel) button.textContent = button.dataset.originalLabel;
      delete button.dataset.originalLabel;
    }
  }

  function openDialog(id) {
    const dialog = document.getElementById(id);
    if (dialog && !dialog.open) dialog.showModal();
  }

  function labelFor(value) {
    const item = categoriesFallback.find(([id]) => id === value);
    if (item) return item[1];
    return String(value || "Mixed categories").replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  }

  function renderCategories(items) {
    const grid = $("#category-grid");
    if (!grid) return;
    const list = Array.isArray(items) && items.length ? items : categoriesFallback.map(([id, label]) => ({ id, label }));
    grid.replaceChildren();
    list.slice(0, 40).forEach((item, index) => {
      const id = item.id || item.category || item.key || categoriesFallback[index]?.[0] || `category-${index + 1}`;
      const label = item.label || item.name || item.title || labelFor(id);
      const card = document.createElement("article");
      card.className = "cp-category-card";
      const mark = document.createElement("span");
      mark.textContent = icons[index % icons.length];
      const title = document.createElement("strong");
      title.textContent = label;
      card.append(mark, title);
      grid.append(card);
    });
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderSampleDemo() {
    const progress = $("#sample-demo-progress");
    const score = $("#sample-demo-score");
    const question = $("#sample-demo-question");
    const options = $("#sample-demo-options");
    const feedback = $("#sample-demo-feedback");
    const next = $("#sample-demo-next");
    const reset = $("#sample-demo-reset");
    score.textContent = `SCORE ${sampleScore}`;
    options.replaceChildren();
    sampleAnswered = false;

    if (sampleQuestionIndex >= sampleQuestions.length) {
      progress.textContent = "SAMPLE ROUND COMPLETE";
      question.textContent = `You got ${sampleScore} of ${sampleQuestions.length}.`;
      feedback.textContent = "That’s the guest flow: answer from a phone, then follow the host and leaderboard through the round.";
      next.textContent = "Create a bar account →";
      next.disabled = false;
      reset.hidden = false;
      return;
    }

    const item = sampleQuestions[sampleQuestionIndex];
    progress.textContent = `QUESTION ${sampleQuestionIndex + 1} OF ${sampleQuestions.length}`;
    question.textContent = item.prompt;
    feedback.textContent = "Choose an answer to see the guest experience.";
    next.textContent = sampleQuestionIndex === sampleQuestions.length - 1 ? "See your result" : "Next question →";
    next.disabled = true;
    reset.hidden = true;
    item.options.forEach(option => {
      const button = element("button", "cp-demo-option", option);
      button.type = "button";
      button.addEventListener("click", () => answerSampleQuestion(button, option, item.answer));
      options.append(button);
    });
  }

  function answerSampleQuestion(button, answer, correctAnswer) {
    if (sampleAnswered) return;
    sampleAnswered = true;
    const correct = answer === correctAnswer;
    if (correct) sampleScore += 1;
    $$(".cp-demo-option", $("#sample-demo-options")).forEach(option => {
      option.disabled = true;
      if (option.textContent === correctAnswer) option.classList.add("is-correct");
    });
    if (!correct) button.classList.add("is-incorrect");
    $("#sample-demo-score").textContent = `SCORE ${sampleScore}`;
    $("#sample-demo-feedback").textContent = correct
      ? "That’s right. Your host controls when the round moves on."
      : `The answer is ${correctAnswer}. Your host controls the pace of the round.`;
    $("#sample-demo-next").disabled = false;
  }

  function openSampleDemo() {
    sampleQuestionIndex = 0;
    sampleScore = 0;
    renderSampleDemo();
    openDialog("sample-demo-modal");
  }

  function advanceSampleDemo() {
    if (sampleQuestionIndex >= sampleQuestions.length) {
      $("#sample-demo-modal").close();
      authOpen("signup", "business");
      return;
    }
    sampleQuestionIndex += 1;
    renderSampleDemo();
  }

  async function loadCategories() {
    renderCategories();
    try {
      const result = await api("/api/categories?locale=en");
      renderCategories(result.categories || result.data || []);
    } catch (_) {
      // The local category catalog keeps the marketing page useful before deployment.
    }
  }

  function setAuthMode(mode, accountTypeOverride = null) {
    authMode = mode === "signup" ? "signup" : "signin";
    const signup = authMode === "signup";
    const guestJoin = Boolean(pendingHostedJoinCode);
    if (signup) $("#account-type").value = accountTypeOverride || (guestJoin ? "individual" : "business");
    $("#auth-title").textContent = signup
      ? guestJoin && $("#account-type").value === "individual" ? "Create your guest account." : "Create your bar account."
      : guestJoin ? "Sign in to join." : "Sign in to host.";
    $("#auth-submit").innerHTML = signup ? "Create account <span>→</span>" : "Sign in <span>→</span>";
    $("#auth-mode-label").textContent = signup ? "BUSINESS SIGN UP" : guestJoin ? "HOSTED GAME ACCESS" : "BUSINESS ACCOUNT";
    $("#signup-fields").hidden = !signup;
    $("#auth-password").autocomplete = signup ? "new-password" : "current-password";
    $("#guest-player-option").hidden = !guestJoin;
    $("#account-type-wrap").hidden = !signup || !guestJoin;
    $$("[data-auth-mode]").forEach(button => {
      const active = button.dataset.authMode === authMode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    if (!signup) {
      $("#business-name-wrap").hidden = true;
      $("#business-name").required = false;
    } else updateBusinessField();
    $("#auth-note").textContent = signup
      ? guestJoin && $("#account-type").value === "individual"
        ? "Create a guest account to join this hosted session."
        : "Create a bar account with your email and password. Your bar handles payments directly."
      : guestJoin ? "Sign in to join the session shared by your host."
        : "Sign in to manage your bar quizzes and hosted trivia nights.";
    $("#auth-note").classList.remove("cp-error");
  }

  function authOpen(mode = "signin", accountType = null) {
    $("#auth-tabs").hidden = false;
    $("#auth-form").hidden = false;
    $("#account-panel").hidden = true;
    setAuthMode(mode, accountType);
    if (mode === "signup") {
      updateBusinessField();
    }
    openDialog("auth-modal");
    setTimeout(() => $("#auth-email").focus(), 40);
  }

  function openAccountDialog() {
    if (!user) {
      authOpen("signin");
      return;
    }
    $("#auth-mode-label").textContent = "YOUR ACCOUNT";
    $("#auth-title").textContent = "You’re signed in.";
    $("#auth-tabs").hidden = true;
    $("#auth-form").hidden = true;
    $("#account-panel").hidden = false;
    $("#account-summary").textContent = user.email || user.display_name || "Your Pubstool Trivia account is active.";
    openDialog("auth-modal");
    $("#auth-signout").focus();
  }

  async function handleSignOut() {
    const button = $("#auth-signout");
    setBusy(button, true, "Signing out…");
    try {
      await api("/api/auth/logout", { method: "POST" });
      user = null;
      business = null;
      applyUser();
      $("#auth-modal").close();
      toast("You’re signed out.");
    } catch (error) {
      toast(error.message, "error");
    } finally {
      setBusy(button, false);
    }
  }

  function updateBusinessField() {
    const visible = $("#account-type").value === "business";
    $("#business-name-wrap").hidden = !visible;
    $("#business-name").required = visible;
  }

  function applyUser() {
    $$("[data-auth-open]").forEach(button => {
      const accountLabel = user?.account_type === "business" ? "My bar" : "My account";
      button.replaceChildren(document.createTextNode(!authReady ? "Checking account…" : user ? accountLabel : "Bar owner sign in"));
      button.disabled = !authReady;
      if (authReady && !user && button.classList.contains("header-cta")) {
        const arrow = document.createElement("span");
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "↗";
        button.append(" ", arrow);
      }
      if (!authReady) button.setAttribute("aria-label", "Checking your sign-in status");
      else if (user) button.setAttribute("aria-label", `Account for ${user.email || user.display_name || "current user"}`);
      else button.removeAttribute("aria-label");
    });
    const app = $("#business-workspace");
    const isBusiness = user && (user.account_type === "business" || business);
    app.hidden = !isBusiness;
    if (isBusiness) void loadBusiness();
  }

  async function loadSession() {
    authReady = false;
    applyUser();
    try {
      const result = await api("/api/auth/session");
      user = result.user || result.account || null;
      business = result.business || null;
    } catch (_) {
      user = null;
      business = null;
    }
    authReady = true;
    applyUser();
  }

  async function loadBusiness() {
    if (!user || user.account_type !== "business") return;
    try {
      const result = await api("/api/business/me");
      business = result.business || result.data || null;
      const title = $("#business-status-title");
      const copy = $("#business-status-copy");
      if (!business) {
        title.textContent = "Set up your bar account";
        copy.textContent = "Create a bar account to build quiz sets and host trivia.";
      } else {
        title.textContent = business.name || "Your bar workspace";
        copy.textContent = "Your account is ready. Build a quiz set or open a live room.";
        await loadQuizSets();
      }
    } catch (error) {
      $("#business-status-copy").textContent = error.message;
    }
  }

  async function loadQuizSets() {
    try {
      const result = await api("/api/quizzes");
      const quizzes = result.quizzes || result.data || [];
      const list = $("#quiz-set-list");
      list.replaceChildren();
      if (!quizzes.length) list.append(element("p", "", "No quiz sets yet. Create your first set to start building a session."));
      const selects = [$("#question-set-select"), $("#question-import-set-select"), $("#business-quiz-select")];
      selects.forEach(select => {
        const selected = select.value;
        select.replaceChildren(new Option("Choose a quiz set", ""));
        quizzes.forEach(quiz => select.add(new Option(quiz.title, quiz.id)));
        if (quizzes.some(quiz => quiz.id === selected)) select.value = selected;
      });
      quizzes.forEach(quiz => {
        const line = element("div", "cp-quiz-set-row");
        line.append(element("strong", "", quiz.title));
        line.append(element("span", "", `${Number(quiz.question_count || 0)} questions`));
        list.append(line);
      });
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("#auth-submit");
    const values = Object.fromEntries(new FormData(form));
    setBusy(button, true, authMode === "signup" ? "Creating…" : "Signing in…");
    try {
      if (authMode === "signup") {
        const result = await api("/api/auth/signup", { body: {
          email: values.email,
          password: values.password,
          accountType: values.accountType,
          businessName: values.businessName || ""
        } });
        if (result.confirmation_required) {
          $("#auth-note").textContent = "Check your email to verify your account, then sign in to continue.";
          return;
        }
        toast("Your Pubstool Trivia bar account is ready.");
      } else {
        await api("/api/auth/login", { body: { email: values.email, password: values.password } });
        toast("Welcome back.");
      }
      $("#auth-modal").close();
      form.reset();
      sessionPromise = loadSession();
      await sessionPromise;
      if (pendingHostedJoinCode && user) await joinHostedSession(pendingHostedJoinCode);
    } catch (error) {
      $("#auth-note").textContent = error.message;
      $("#auth-note").classList.add("cp-error");
    } finally {
      setBusy(button, false);
    }
  }

  async function requireLogin() {
    if (!authReady && sessionPromise) await sessionPromise;
    if (user) return true;
    authOpen("signin");
    return false;
  }

  async function joinHostedSession(code = pendingHostedJoinCode) {
    const joinCode = String(code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(joinCode)) {
      toast("Enter the six-character code from your host.", "error");
      return false;
    }
    pendingHostedJoinCode = joinCode;
    try { sessionStorage.setItem("chestplayer.pendingHostedJoinCode", joinCode); } catch (_) {}
    if (!authReady && sessionPromise) await sessionPromise;
    if (!user) {
      authOpen("signin");
      return false;
    }
    try {
      const result = await api("/api/sessions/join", { body: { joinCode } });
      const session = result.session || result;
      pendingHostedJoinCode = null;
      try { sessionStorage.removeItem("chestplayer.pendingHostedJoinCode"); } catch (_) {}
      await openGame(session.id);
      return true;
    } catch (error) {
      toast(error.message, "error");
      return false;
    }
  }

  async function handleGuestJoin(event) {
    event.preventDefault();
    const code = $("#guest-join-code").value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      toast("Enter the six-character code from your host.", "error");
      return;
    }
    pendingHostedJoinCode = code;
    try { sessionStorage.setItem("chestplayer.pendingHostedJoinCode", code); } catch (_) {}
    if (!authReady && sessionPromise) await sessionPromise;
    if (!user) {
      authOpen("signin");
      return;
    }
    await joinHostedSession(code);
  }

  function renderGameState(state) {
    const title = $("#game-title");
    const content = $("#game-content");
    const question = state.current_question || null;
    const players = Array.isArray(state.players) ? state.players : [];
    $("#game-kicker").textContent = "HOSTED SESSION";
    $("#game-category").textContent = question?.category_label ? labelFor(question.category_label) : "ALL CATEGORIES";
    $("#game-question-index").textContent = question ? `QUESTION ${question.question_no} / ${state.question_count || 20}` : `${players.length} PLAYER${players.length === 1 ? "" : "S"} JOINED`;
    title.textContent = state.status === "completed" ? "Session complete." : state.status === "cancelled" ? "Room closed." : question ? "Answer the question." : "Waiting for guests.";
    const scoreboard = $("#game-scoreboard");
    scoreboard.replaceChildren();
    players.slice().sort((a, b) => Number(b.score || 0) - Number(a.score || 0)).forEach((player, index) => {
      const row = element("div", "cp-score-row");
      row.append(element("span", "", `${index + 1}. ${player.display_name || player.username || "Player"}`));
      row.append(element("strong", "", `${Number(player.score || 0).toLocaleString()} pts`));
      scoreboard.append(row);
    });
    content.replaceChildren();
    if (state.status === "completed") {
      const winner = state.winner?.display_name || players.find(player => player.final_rank === 1)?.display_name;
      content.append(element("div", "cp-game-complete", winner ? `${winner} leads the final scores.` : "The session is complete. Final scores are shown below."));
      stopGamePolling();
      return;
    }
    if (state.status === "cancelled") {
      content.append(element("div", "cp-game-complete", "This room did not meet its player minimum. Any reserved entry was returned."));
      stopGamePolling();
      return;
    }
    if (!question) {
      content.append(element("p", "cp-game-waiting", state.mode === "business" && state.host_can_start
        ? "Your quiz is ready. Start the session when your players are in the room."
        : state.mode === "business" ? "Your host will start the hosted session when everyone is ready."
          : "This hosted game is waiting for its participants."));
      if (state.host_can_start && state.mode === "business") {
        const start = element("button", "button button-lime cp-submit", "Start hosted session →");
        start.type = "button";
        start.addEventListener("click", async () => {
          try { await api(`/api/sessions/${encodeURIComponent(state.id)}/start`, { body: {} }); await pollGame(); }
          catch (error) { toast(error.message, "error"); }
        });
        content.append(start);
      }
      if (state.join_code) {
        const code = element("p", "cp-game-waiting", `Room code: ${state.join_code}`);
        content.append(code);
      }
      return;
    }
    const remaining = question.deadline_at ? Math.max(0, Math.ceil((Date.parse(question.deadline_at) - Date.now()) / 1000)) : "—";
    $("#game-clock").textContent = `${remaining}s`;
    const prompt = element("h3", "cp-live-question", question.question_text || "Question");
    const choicesList = Array.isArray(question.choices) ? question.choices : [];
    content.append(prompt);
    if (choicesList.length) {
      const choices = element("div", "cp-answer-grid");
      choicesList.forEach((choice, index) => {
        const button = element("button", "cp-answer-option");
        button.type = "button";
        button.disabled = answerPending || Boolean(state.user_answered) || remaining <= 0;
        button.append(element("i", "", String.fromCharCode(65 + index)));
        button.append(document.createTextNode(String(choice)));
        button.addEventListener("click", () => submitAnswer(state.id, question.id, String(choice), button));
        choices.append(button);
      });
      content.append(choices);
    } else {
      const answerForm = element("form", "cp-free-answer-form");
      const input = element("input", "");
      input.type = "text";
      input.name = "answer";
      input.maxLength = 500;
      input.autocomplete = "off";
      input.placeholder = "Type your answer";
      input.setAttribute("aria-label", "Type your answer");
      input.required = true;
      input.disabled = answerPending || Boolean(state.user_answered) || remaining <= 0;
      const submit = element("button", "button button-lime cp-submit", "Submit answer");
      submit.type = "submit";
      submit.disabled = input.disabled;
      answerForm.append(input, submit);
      answerForm.addEventListener("submit", event => {
        event.preventDefault();
        const answer = input.value.trim();
        if (answer) void submitAnswer(state.id, question.id, answer, submit);
      });
      content.append(answerForm);
    }
    if (state.user_answered) content.append(element("p", "cp-game-waiting", "Answer recorded. Waiting for the other players."));
  }

  async function submitAnswer(sessionId, questionId, answer, button) {
    if (answerPending) return;
    answerPending = true;
    if (button) button.disabled = true;
    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}/answer`, { body: { questionId, answer, clientNonce: requestId() } });
      await pollGame();
    } catch (error) {
      toast(error.message, "error");
      if (button) button.disabled = false;
    } finally {
      answerPending = false;
    }
  }

  async function pollGame() {
    if (!currentGameId) return;
    try {
      const response = await api(`/api/sessions/${encodeURIComponent(currentGameId)}`);
      const state = response.session || response;
      renderGameState(state);
      if (lastGameQuestion && state.current_question?.id !== lastGameQuestion) answerPending = false;
      lastGameQuestion = state.current_question?.id || null;
    } catch (error) {
      if (error.status !== 401) toast(error.message, "error");
    }
  }

  function stopGamePolling() {
    if (gameTimer) clearInterval(gameTimer);
    gameTimer = null;
  }

  async function openGame(sessionId) {
    if (!sessionId) throw new Error("The server did not return a game id.");
    currentGameId = sessionId;
    lastGameQuestion = null;
    answerPending = false;
    openDialog("game-modal");
    stopGamePolling();
    await pollGame();
    gameTimer = setInterval(() => void pollGame(), 2200);
  }

  async function handleCreateQuiz(event) {
    event.preventDefault();
    if (!(await requireLogin())) return;
    const form = event.currentTarget;
    const button = $("button[type=submit]", form);
    setBusy(button, true, "Creating…");
    try {
      await api("/api/quizzes", { body: { title: new FormData(form).get("title") } });
      form.reset();
      await loadQuizSets();
      toast("Quiz set created.");
    } catch (error) { toast(error.message, "error"); }
    finally { setBusy(button, false); }
  }

  async function handleAddQuestion(event) {
    event.preventDefault();
    if (!(await requireLogin())) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const answer = String(values.answer || "").trim();
    const alternatives = $$("[data-question-distractor]", form).map(input => input.value.trim()).filter(Boolean);
    const question = {
      prompt: String(values.prompt || "").trim(),
      answer,
      choices: values.answerMode === "multiple" ? [answer, ...alternatives] : [],
      acceptedAnswers: values.answerMode === "multiple" ? [] : String(values.acceptedAnswers || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean),
      secondsPerAttempt: Number(values.secondsPerAttempt || 15)
    };
    const { validateQuestionBatch } = await import("./question-import.js");
    const parsed = validateQuestionBatch([question]);
    if (parsed.errors.length) {
      toast(parsed.errors[0].replace(/^Question 1: /, ""), "error");
      return;
    }
    const button = $("button[type=submit]", form);
    setBusy(button, true, "Saving…");
    try {
      const response = await api(`/api/quizzes/${encodeURIComponent(values.quizSetId)}/questions/import`, {
        body: { questions: parsed.questions }
      });
      form.reset();
      syncQuestionAnswerMode();
      await loadQuizSets();
      const count = Number(response.result?.question_count || 0);
      toast(count ? `Question added. Your quiz now has ${count} questions.` : "Question added to your quiz set.");
    } catch (error) { toast(error.message, "error"); }
    finally { setBusy(button, false); }
  }

  function syncQuestionAnswerMode() {
    const multipleChoice = $("#question-answer-mode").value === "multiple";
    $("#question-choice-builder").hidden = !multipleChoice;
    $("#question-alias-wrap").hidden = multipleChoice;
    $("#question-answer-hint").textContent = multipleChoice
      ? "This answer will be included as one of the choices."
      : "Guests will type this answer on their phones.";
  }

  function syncQuestionChoiceControls() {
    const rows = $$("[data-question-distractor]");
    $("#add-question-choice").disabled = rows.length >= 5;
    rows.forEach((input, index) => {
      const label = $(`label[for="${input.id}"]`);
      const remove = input.parentElement.querySelector("[data-remove-choice]");
      const text = `Alternative answer ${index + 1}`;
      label.textContent = text;
      remove.setAttribute("aria-label", `Remove ${text.toLowerCase()}`);
      remove.disabled = rows.length <= 1;
    });
  }

  function addQuestionChoice() {
    const rows = $$("[data-question-distractor]");
    if (rows.length >= 5) return;
    const number = nextQuestionChoiceId++;
    const id = `question-distractor-${number}`;
    const row = element("div", "cp-choice-row");
    const label = element("label", "", `Alternative answer ${rows.length + 1}`);
    label.htmlFor = id;
    const input = element("input");
    input.id = id;
    input.maxLength = 160;
    input.placeholder = "Enter a wrong answer";
    input.setAttribute("data-question-distractor", "");
    const remove = element("button", "", "Remove");
    remove.type = "button";
    remove.setAttribute("data-remove-choice", "");
    remove.setAttribute("aria-label", `Remove alternative answer ${rows.length + 1}`);
    remove.addEventListener("click", () => {
      row.remove();
      syncQuestionChoiceControls();
    });
    row.append(label, input, remove);
    $("#question-distractor-list").append(row);
    syncQuestionChoiceControls();
    input.focus();
  }

  function showImportPreview(parsed) {
    const status = $("#question-import-status");
    const preview = $("#question-import-preview");
    preview.replaceChildren();
    preview.hidden = false;
    status.classList.toggle("cp-error", parsed.errors.length > 0);
    status.textContent = parsed.errors.length
      ? `${parsed.questions.length} valid question${parsed.questions.length === 1 ? "" : "s"}; ${parsed.errors.length} issue${parsed.errors.length === 1 ? "" : "s"}. Fix the listed issues before importing.`
      : `${parsed.questions.length} question${parsed.questions.length === 1 ? "" : "s"} ready to import.`;
    $("#question-import-submit").disabled = parsed.errors.length > 0 || parsed.questions.length === 0;

    const questionPreview = parsed.questions.slice(0, 5).map(question =>
      `Ready: ${question.prompt} · ${question.choices.length ? "multiple choice" : "typed answer"}`
    );
    const rows = parsed.errors.length ? [...parsed.errors, ...questionPreview] : questionPreview;
    const list = element("ul", "");
    rows.slice(0, 8).forEach(text => list.append(element("li", "", text)));
    if (rows.length > 8) {
      list.append(element("li", "", `and ${rows.length - 8} more item${rows.length - 8 === 1 ? "" : "s"}…`));
    } else if (!parsed.errors.length && parsed.questions.length > 5) {
      list.append(element("li", "", `and ${parsed.questions.length - 5} more…`));
    }
    preview.append(list);
  }

  async function handleQuestionImportFile(event) {
    parsedQuestionImport = null;
    const file = event.currentTarget.files?.[0];
    const status = $("#question-import-status");
    const preview = $("#question-import-preview");
    preview.replaceChildren();
    preview.hidden = true;
    $("#question-import-submit").disabled = true;
    status.classList.remove("cp-error");
    if (!file) {
      status.textContent = "Your file will be checked before anything is added.";
      return;
    }
    if (file.size > 1_000_000) {
      status.textContent = "Files must be 1 MB or smaller.";
      status.classList.add("cp-error");
      return;
    }
    const fileName = file.name.toLowerCase();
    const mimeType = String(file.type || "").toLowerCase();
    const format = fileName.endsWith(".csv") || mimeType.includes("csv")
      ? "csv"
      : fileName.endsWith(".json") || mimeType.includes("json")
        ? "json"
        : null;
    if (!format) {
      status.textContent = "Choose a CSV or JSON file.";
      status.classList.add("cp-error");
      return;
    }
    status.textContent = "Checking questions…";
    try {
      const importer = await import("./question-import.js");
      parsedQuestionImport = format === "csv"
        ? importer.parseQuestionCsv(await file.text())
        : importer.parseQuestionJson(await file.text());
      showImportPreview(parsedQuestionImport);
    } catch (error) {
      status.textContent = error.message || "The file could not be read.";
      status.classList.add("cp-error");
    }
  }

  async function downloadQuestionCsvTemplate() {
    try {
      const { questionCsvTemplate } = await import("./question-import.js");
      const blob = new Blob([questionCsvTemplate()], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pubstool-trivia-question-template.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (_) {
      toast("The CSV template could not be downloaded.", "error");
    }
  }

  async function downloadQuestionJsonTemplate() {
    try {
      const { questionJsonTemplate } = await import("./question-import.js");
      const blob = new Blob([questionJsonTemplate()], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pubstool-trivia-question-template.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (_) {
      toast("The JSON template could not be downloaded.", "error");
    }
  }

  async function handleImportQuestions(event) {
    event.preventDefault();
    if (!(await requireLogin())) return;
    const form = event.currentTarget;
    const quizSetId = new FormData(form).get("quizSetId");
    const status = $("#question-import-status");
    if (!parsedQuestionImport || parsedQuestionImport.errors.length || !parsedQuestionImport.questions.length) {
      toast("Choose a valid CSV or JSON file and review its preview before importing.", "error");
      return;
    }
    const button = $("button[type=submit]", form);
    setBusy(button, true, "Importing…");
    try {
      const response = await api(`/api/quizzes/${encodeURIComponent(quizSetId)}/questions/import`, {
        body: { questions: parsedQuestionImport.questions }
      });
      const importedCount = Number(response.result?.imported_count || parsedQuestionImport.questions.length);
      form.reset();
      parsedQuestionImport = null;
      $("#question-import-preview").replaceChildren();
      $("#question-import-preview").hidden = true;
      status.classList.remove("cp-error");
      status.textContent = `${importedCount} question${importedCount === 1 ? "" : "s"} imported. They’re ready for your next hosted game.`;
      await loadQuizSets();
      toast(`${importedCount} custom question${importedCount === 1 ? "" : "s"} imported.`);
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("cp-error");
      toast(error.message, "error");
    } finally {
      setBusy(button, false);
      button.disabled = !parsedQuestionImport || parsedQuestionImport.errors.length > 0 || !parsedQuestionImport.questions.length;
    }
  }

  async function handleBusinessSession(event) {
    event.preventDefault();
    if (!(await requireLogin())) return;
    const form = event.currentTarget;
    const quizSetId = new FormData(form).get("quizSetId");
    const button = $("button[type=submit]", form);
    setBusy(button, true, "Opening room…");
    try {
      const result = await api("/api/business/sessions", { body: { quizSetId } });
      const session = result.session || result;
      toast(`Hosted session created. Join code: ${session.join_code}`);
      await openGame(session.id);
    } catch (error) { toast(error.message, "error"); }
    finally { setBusy(button, false); }
  }

  function wire() {
    document.documentElement.classList.add("js-ready");
    $("#current-year").textContent = String(new Date().getFullYear());
    $("#business-signup").addEventListener("click", async () => {
      if (!authReady && sessionPromise) await sessionPromise;
      if (user?.account_type === "business") $("#business-workspace").scrollIntoView({ behavior: "smooth" });
      else if (user) toast("Sign out of the guest account before creating a bar account.", "error");
      else authOpen("signup", "business");
    });
    $("#bar-how-it-works-cta").addEventListener("click", () => $("#how-it-works").scrollIntoView({ behavior: "smooth" }));
    $$('[data-sample-demo-open]').forEach(button => button.addEventListener("click", openSampleDemo));
    $("#sample-demo-next").addEventListener("click", advanceSampleDemo);
    $("#sample-demo-reset").addEventListener("click", openSampleDemo);
    $("#quiz-set-form").addEventListener("submit", event => void handleCreateQuiz(event));
    $("#quiz-question-form").addEventListener("submit", event => void handleAddQuestion(event));
    $("#question-answer-mode").addEventListener("change", syncQuestionAnswerMode);
    $("#add-question-choice").addEventListener("click", addQuestionChoice);
    $$("[data-remove-choice]").forEach(button => button.addEventListener("click", () => {
      button.closest(".cp-choice-row").remove();
      syncQuestionChoiceControls();
    }));
    syncQuestionAnswerMode();
    syncQuestionChoiceControls();
    $("#quiz-import-form").addEventListener("submit", event => void handleImportQuestions(event));
    $("#question-import-file").addEventListener("change", event => void handleQuestionImportFile(event));
    $("#question-csv-template").addEventListener("click", () => void downloadQuestionCsvTemplate());
    $("#question-json-template").addEventListener("click", () => void downloadQuestionJsonTemplate());
    $("#business-session-form").addEventListener("submit", event => void handleBusinessSession(event));
    $("#guest-join-form").addEventListener("submit", event => void handleGuestJoin(event));
    $("#auth-form").addEventListener("submit", event => void handleAuthSubmit(event));
    $("#auth-signout").addEventListener("click", () => void handleSignOut());
    $("#account-type").addEventListener("change", () => {
      updateBusinessField();
      if (authMode === "signup") setAuthMode("signup", $("#account-type").value);
    });
    $$("[data-auth-open]").forEach(button => button.addEventListener("click", async () => {
      if (!authReady && sessionPromise) await sessionPromise;
      if (user) openAccountDialog();
      else authOpen("signin");
    }));
    $$("[data-auth-mode]").forEach(button => button.addEventListener("click", () => setAuthMode(button.dataset.authMode)));
    $$("[data-close-dialog]").forEach(button => button.addEventListener("click", () => button.closest("dialog")?.close()));
    $("#game-modal").addEventListener("close", stopGamePolling);
    $("#game-modal").addEventListener("click", event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
    $("#auth-modal").addEventListener("click", event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
    $("#sample-demo-modal").addEventListener("click", event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
    const menu = $("#menu-toggle");
    menu.addEventListener("click", () => {
      const nav = $("#mobile-nav");
      const open = menu.getAttribute("aria-expanded") !== "true";
      menu.setAttribute("aria-expanded", String(open));
      nav.hidden = !open;
    });
    $$("#mobile-nav a").forEach(link => link.addEventListener("click", () => { $("#mobile-nav").hidden = true; menu.setAttribute("aria-expanded", "false"); }));
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add("in-view"); observer.unobserve(entry.target); }
    }), { threshold: .08 });
    $$(".reveal").forEach(node => observer.observe(node));
    const boundary = new URLSearchParams(location.search).get("join");
    try {
      pendingHostedJoinCode = String(boundary || sessionStorage.getItem("chestplayer.pendingHostedJoinCode") || "").trim().toUpperCase() || null;
    } catch (_) {
      pendingHostedJoinCode = String(boundary || "").trim().toUpperCase() || null;
    }
    if (pendingHostedJoinCode) $("#guest-join-code").value = pendingHostedJoinCode;
    void loadCategories();
    sessionPromise = loadSession();
    if (pendingHostedJoinCode) {
      setTimeout(async () => {
        await sessionPromise;
        if (user) await joinHostedSession(pendingHostedJoinCode);
        else authOpen("signin");
      }, 0);
    }
  }

  wire();
})();

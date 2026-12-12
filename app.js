/**
 * MI Kvíz Mester — Interactive Study & Quiz Engine
 * Supports single-choice, multi-choice (including normalized multi-answer items),
 * and interactive pair-matching / ordering questions across all 160 questions.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "mi_quiz_master_v1";

  // 1. Normalize source questions without mutating window.questions
  const rawQuestions = Array.isArray(window.questions) ? window.questions : [];
  const allQuestions = rawQuestions.map((q) => {
    let effectiveType = "single";
    if (q.type === "pair") {
      effectiveType = "pair";
    } else if (q.type === "multi" || (Array.isArray(q.correct) && q.correct.length > 1)) {
      effectiveType = "multi";
    }
    return {
      id: q.id,
      category: q.category || "Egyéb",
      question: q.question || "",
      rawType: q.type,
      effectiveType,
      options: Array.isArray(q.options) ? q.options.slice() : [],
      correct: Array.isArray(q.correct) ? q.correct.slice() : [],
      pairs: Array.isArray(q.pairs) ? q.pairs.map((p) => ({ left: p.left, right: p.right })) : [],
    };
  });

  const totalCount = allQuestions.length;
  const questionById = new Map(allQuestions.map((q) => [q.id, q]));
  const categories = Array.from(new Set(allQuestions.map((q) => q.category)));

  // 2. Persistent & Runtime State
  const defaultPersisted = {
    results: {}, // { [id]: "correct" | "wrong" }
    starred: {}, // { [id]: true }
    currentId: 1,
    settings: {
      theme: "dark",
      instantCheck: true,
      shuffleOptions: false,
      shuffleQuestions: false,
      blindMode: false,
      mapView: "grid",
    },
  };

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneFallback(defaultPersisted);
      const parsed = JSON.parse(raw);
      return {
        results: parsed.results && typeof parsed.results === "object" ? parsed.results : {},
        starred: parsed.starred && typeof parsed.starred === "object" ? parsed.starred : {},
        currentId: Number.isInteger(parsed.currentId) && questionById.has(parsed.currentId) ? parsed.currentId : 1,
        settings: {
          ...defaultPersisted.settings,
          ...(parsed.settings || {}),
        },
      };
    } catch (_) {
      return structuredCloneFallback(defaultPersisted);
    }
  }

  function structuredCloneFallback(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  const persisted = loadPersisted();

  // Check URL hash (#q=20) on initial load
  const initialHashId = parseHashQuestionId();
  if (initialHashId && questionById.has(initialHashId)) {
    persisted.currentId = initialHashId;
  }

  const filters = {
    category: "all",
    mode: "all", // "all" | "unanswered" | "wrong" | "starred" | "pair"
    rangeStart: 1,
    rangeEnd: totalCount || 160,
  };

  // Active sequence of question IDs matching current filter
  let activeSequence = [];
  // Per-question working state during this session: Map<id, AttemptState>
  const sessionAttempts = new Map();
  let dragPayload = null;
  let toastTimer = null;

  function savePersisted() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch (_) {
      // Ignore storage quota errors in private browsing
    }
  }

  function parseHashQuestionId() {
    const match = (window.location.hash || "").match(/^#(?:q=)?(\d+)$/i);
    if (!match) return null;
    const num = parseInt(match[1], 10);
    return Number.isFinite(num) ? num : null;
  }

  function syncUrlHash(id) {
    try {
      history.replaceState(null, "", `#q=${id}`);
    } catch (_) {}
  }

  // 3. DOM References
  const dom = {
    headerJumpForm: document.getElementById("headerJumpForm"),
    headerJumpInput: document.getElementById("headerJumpInput"),
    sidebarJumpForm: document.getElementById("sidebarJumpForm"),
    sidebarJumpInput: document.getElementById("sidebarJumpInput"),

    statCorrectCount: document.getElementById("statCorrectCount"),
    statWrongCount: document.getElementById("statWrongCount"),
    statStarredCount: document.getElementById("statStarredCount"),
    statAccuracy: document.getElementById("statAccuracy"),
    overallProgressCorrect: document.getElementById("overallProgressCorrect"),
    overallProgressWrong: document.getElementById("overallProgressWrong"),

    themeToggleBtn: document.getElementById("themeToggleBtn"),
    resetProgressBtn: document.getElementById("resetProgressBtn"),
    mobileMapBtn: document.getElementById("mobileMapBtn"),
    closeMobileMapBtn: document.getElementById("closeMobileMapBtn"),
    navigatorDrawer: document.getElementById("navigatorDrawer"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),

    categorySelect: document.getElementById("categorySelect"),
    filterChips: Array.from(document.querySelectorAll(".chip[data-filter]")),
    rangeStartInput: document.getElementById("rangeStartInput"),
    rangeEndInput: document.getElementById("rangeEndInput"),
    applyRangeBtn: document.getElementById("applyRangeBtn"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),

    instantCheckToggle: document.getElementById("instantCheckToggle"),
    shuffleOptionsToggle: document.getElementById("shuffleOptionsToggle"),
    shuffleQuestionsToggle: document.getElementById("shuffleQuestionsToggle"),
    blindModeToggle: document.getElementById("blindModeToggle"),

    emptyStateCard: document.getElementById("emptyStateCard"),
    emptyStateTitle: document.getElementById("emptyStateTitle"),
    emptyStateDesc: document.getElementById("emptyStateDesc"),
    emptyResetBtn: document.getElementById("emptyResetBtn"),

    questionCard: document.getElementById("questionCard"),
    questionNumberBadge: document.getElementById("questionNumberBadge"),
    questionPositionText: document.getElementById("questionPositionText"),
    questionCategoryBadge: document.getElementById("questionCategoryBadge"),
    questionTypeBadge: document.getElementById("questionTypeBadge"),
    retryQuestionBtn: document.getElementById("retryQuestionBtn"),
    starQuestionBtn: document.getElementById("starQuestionBtn"),
    starIcon: document.getElementById("starIcon"),
    starLabel: document.getElementById("starLabel"),
    questionText: document.getElementById("questionText"),
    answerContainer: document.getElementById("answerContainer"),

    feedbackBanner: document.getElementById("feedbackBanner"),
    feedbackIcon: document.getElementById("feedbackIcon"),
    feedbackTitle: document.getElementById("feedbackTitle"),
    feedbackSubtitle: document.getElementById("feedbackSubtitle"),

    prevQuestionBtn: document.getElementById("prevQuestionBtn"),
    checkAnswerBtn: document.getElementById("checkAnswerBtn"),
    nextQuestionBtn: document.getElementById("nextQuestionBtn"),

    navigatorSummaryText: document.getElementById("navigatorSummaryText"),
    mapTabs: Array.from(document.querySelectorAll(".map-tab[data-mapview]")),
    questionGridContainer: document.getElementById("questionGridContainer"),

    confirmModal: document.getElementById("confirmModal"),
    keepStarredCheckbox: document.getElementById("keepStarredCheckbox"),
    cancelResetBtn: document.getElementById("cancelResetBtn"),
    confirmResetBtn: document.getElementById("confirmResetBtn"),
    toast: document.getElementById("toast"),
  };

  // 4. Utility Helpers
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatQuestionTitle(text) {
    const escaped = escapeHtml(text);
    // Highlight standalone uppercase "NEM" so students never miss negations
    return escaped.replace(/(^|\s)(NEM)(?=[\s,.?!:;)]|$)/g, '$1<span class="negation-highlight">$2</span>');
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function shuffledNonIdenticalOrder(length, referenceOrder) {
    const indices = Array.from({ length }, (_, i) => i);
    if (length <= 1) return indices;
    for (let tries = 0; tries < 12; tries++) {
      const candidate = shuffleArray(indices);
      const identical = candidate.every((val, idx) => val === referenceOrder[idx]);
      if (!identical) return candidate;
    }
    // Guaranteed fallback rotation
    return referenceOrder.slice(1).concat(referenceOrder[0]);
  }

  function showToast(message) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toast.classList.add("hidden");
    }, 2400);
  }

  // 5. Filtering & Sequence Building
  function isDefaultFilter() {
    return (
      filters.category === "all" &&
      filters.mode === "all" &&
      filters.rangeStart === 1 &&
      filters.rangeEnd === totalCount
    );
  }

  function questionMatchesFilters(q) {
    if (q.id < filters.rangeStart || q.id > filters.rangeEnd) return false;
    if (filters.category !== "all" && q.category !== filters.category) return false;

    if (filters.mode === "unanswered") {
      return !persisted.results[q.id];
    }
    if (filters.mode === "wrong") {
      return persisted.results[q.id] === "wrong";
    }
    if (filters.mode === "starred") {
      return Boolean(persisted.starred[q.id]);
    }
    if (filters.mode === "pair") {
      return q.effectiveType === "pair";
    }
    return true;
  }

  function rebuildActiveSequence(keepCurrentIfPresent = true) {
    let matching = allQuestions.filter(questionMatchesFilters).map((q) => q.id);
    if (persisted.settings.shuffleQuestions && matching.length > 1) {
      matching = shuffleArray(matching);
    }
    activeSequence = matching;

    dom.resetFiltersBtn.classList.toggle("hidden", isDefaultFilter());

    if (activeSequence.length === 0) {
      return;
    }

    if (!keepCurrentIfPresent || !activeSequence.includes(persisted.currentId)) {
      persisted.currentId = activeSequence[0];
      savePersisted();
      syncUrlHash(persisted.currentId);
    }
  }

  function resetAllFilters(silent = false) {
    filters.category = "all";
    filters.mode = "all";
    filters.rangeStart = 1;
    filters.rangeEnd = totalCount;

    dom.categorySelect.value = "all";
    dom.rangeStartInput.value = "1";
    dom.rangeEndInput.value = String(totalCount);
    dom.filterChips.forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.filter === "all");
    });

    rebuildActiveSequence(true);
    if (!silent) {
      renderAll();
    }
  }

  // 6. Attempt State Creation & Management
  function createFreshAttempt(q) {
    if (q.effectiveType === "pair") {
      const n = q.pairs.length;
      const baseIndices = Array.from({ length: n }, (_, i) => i);
      const leftOrder = persisted.settings.shuffleOptions ? shuffleArray(baseIndices) : baseIndices;
      const poolOrder = shuffledNonIdenticalOrder(n, leftOrder);
      return {
        type: "pair",
        leftOrder,
        poolOrder,
        slots: Array(n).fill(null), // slots[rowIdx] = pairIndex | null
        activeRow: 0,
        swapRow: null,
        checked: false,
        isCorrect: null,
        correctCount: 0,
      };
    }

    const n = q.options.length;
    const baseIndices = Array.from({ length: n }, (_, i) => i);
    const optionOrder = persisted.settings.shuffleOptions ? shuffleArray(baseIndices) : baseIndices;
    return {
      type: q.effectiveType,
      optionOrder,
      selected: new Set(),
      checked: false,
      isCorrect: null,
    };
  }

  function getOrCreateAttempt(q) {
    if (!sessionAttempts.has(q.id)) {
      sessionAttempts.set(q.id, createFreshAttempt(q));
    }
    return sessionAttempts.get(q.id);
  }

  function resetAttemptForQuestion(id) {
    const q = questionById.get(id);
    if (!q) return;
    sessionAttempts.set(id, createFreshAttempt(q));
    renderCurrentQuestion();
  }

  // 7. Navigation & Direct Question Jumping
  function jumpToQuestionId(targetId, options = {}) {
    const num = parseInt(targetId, 10);
    if (!Number.isFinite(num) || num < 1 || num > totalCount || !questionById.has(num)) {
      showToast(`Adj meg egy érvényes kérdésszámot 1 és ${totalCount} között!`);
      return false;
    }

    let filterWasReset = false;
    if (!activeSequence.includes(num)) {
      resetAllFilters(true);
      filterWasReset = true;
    }

    persisted.currentId = num;
    savePersisted();
    syncUrlHash(num);

    renderAll({ scrollMapToCurrent: true });

    if (options.closeDrawer) {
      closeMobileDrawer();
    }
    if (filterWasReset && options.announceFilterReset !== false) {
      showToast(`Ugrás a #${num}. kérdésre (szűrő visszaállítva)`);
    } else if (options.showJumpToast) {
      showToast(`#${num}. kérdés`);
    }
    return true;
  }

  function goRelative(delta) {
    if (activeSequence.length === 0) return;
    const idx = activeSequence.indexOf(persisted.currentId);
    if (idx === -1) {
      persisted.currentId = activeSequence[0];
    } else {
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= activeSequence.length) {
        // If we finished all items in "wrong" or "unanswered", refresh filter to check completion
        if (delta > 0 && (filters.mode === "wrong" || filters.mode === "unanswered")) {
          rebuildActiveSequence(false);
          renderAll({ scrollMapToCurrent: true });
          if (activeSequence.length === 0) {
            showToast("Szép munka! Végigértél a szűrt kérdéseken!");
          }
          return;
        }
        showToast(delta > 0 ? "Az utolsó kérdésnél jársz." : "Az első kérdésnél jársz.");
        return;
      }
      persisted.currentId = activeSequence[nextIdx];
    }
    savePersisted();
    syncUrlHash(persisted.currentId);
    renderAll({ scrollMapToCurrent: true });
  }

  // 8. Grading / Checking Answers
  function evaluateCurrentQuestion() {
    const q = questionById.get(persisted.currentId);
    if (!q) return;
    const attempt = getOrCreateAttempt(q);
    if (attempt.checked) return;

    if (q.effectiveType === "pair") {
      const emptyIdx = attempt.slots.indexOf(null);
      if (emptyIdx !== -1) {
        attempt.activeRow = emptyIdx;
        showToast("Párosítsd mind a 4 fogalmat az ellenőrzéshez!");
        renderPairWorkspace(q, attempt);
        return;
      }

      let correctPairs = 0;
      attempt.leftOrder.forEach((leftPairIdx, rowIdx) => {
        const placedPairIdx = attempt.slots[rowIdx];
        const expectedRight = q.pairs[leftPairIdx].right;
        const actualRight = placedPairIdx !== null ? q.pairs[placedPairIdx].right : "";
        if (actualRight === expectedRight) {
          correctPairs++;
        }
      });

      attempt.checked = true;
      attempt.swapRow = null;
      attempt.correctCount = correctPairs;
      attempt.isCorrect = correctPairs === q.pairs.length;
    } else {
      if (attempt.selected.size === 0) {
        showToast("Jelölj meg legalább egy választ az ellenőrzéshez!");
        return;
      }

      const correctSet = new Set(q.correct);
      const isExactMatch =
        attempt.selected.size === correctSet.size &&
        Array.from(attempt.selected).every((idx) => correctSet.has(idx));

      attempt.checked = true;
      attempt.isCorrect = isExactMatch;
    }

    persisted.results[q.id] = attempt.isCorrect ? "correct" : "wrong";
    savePersisted();
    renderAll({ scrollMapToCurrent: false });
  }

  // 9. Rendering Functions
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", persisted.settings.theme);
  }

  function populateCategoryOptions() {
    const currentVal = filters.category;
    dom.categorySelect.innerHTML = "";

    const allOpt = document.createElement("option");
    allOpt.value = "all";
    const totalDone = Object.keys(persisted.results).length;
    allOpt.textContent = `Összes témakör (${totalCount} kérdés • ${totalDone} kész)`;
    dom.categorySelect.appendChild(allOpt);

    categories.forEach((cat) => {
      const catQuestions = allQuestions.filter((q) => q.category === cat);
      const doneInCat = catQuestions.filter((q) => persisted.results[q.id] === "correct").length;
      const opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = `${cat} (${doneInCat}/${catQuestions.length})`;
      dom.categorySelect.appendChild(opt);
    });

    dom.categorySelect.value = categories.includes(currentVal) ? currentVal : "all";
  }

  function renderStats() {
    let correct = 0;
    let wrong = 0;
    Object.values(persisted.results).forEach((res) => {
      if (res === "correct") correct++;
      else if (res === "wrong") wrong++;
    });
    const answered = correct + wrong;
    const starredCount = Object.keys(persisted.starred).filter((k) => persisted.starred[k]).length;
    const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;

    dom.statCorrectCount.textContent = String(correct);
    dom.statWrongCount.textContent = String(wrong);
    dom.statStarredCount.textContent = String(starredCount);
    dom.statAccuracy.textContent = `${accuracy}%`;

    const correctPct = totalCount > 0 ? (correct / totalCount) * 100 : 0;
    const wrongPct = totalCount > 0 ? (wrong / totalCount) * 100 : 0;
    dom.overallProgressCorrect.style.width = `${correctPct}%`;
    dom.overallProgressWrong.style.width = `${wrongPct}%`;

    // Update filter chip counts dynamically
    dom.filterChips.forEach((chip) => {
      const f = chip.dataset.filter;
      if (f === "all") chip.textContent = `Összes (${totalCount})`;
      else if (f === "unanswered") chip.textContent = `Megválaszolatlan (${totalCount - answered})`;
      else if (f === "wrong") chip.textContent = `Javítandó (${wrong})`;
      else if (f === "starred") chip.textContent = `★ Jelölt (${starredCount})`;
      else if (f === "pair") {
        const pairTotal = allQuestions.filter((q) => q.effectiveType === "pair").length;
        chip.textContent = `🔗 Párosítós (${pairTotal})`;
      }
    });
  }

  function renderCurrentQuestion() {
    if (activeSequence.length === 0) {
      dom.questionCard.classList.add("hidden");
      dom.emptyStateCard.classList.remove("hidden");

      if (filters.mode === "wrong") {
        dom.emptyStateTitle.textContent = "Nincs javítandó (elrontott) kérdésed!";
        dom.emptyStateDesc.textContent = "Szuperül haladsz — nincs egyetlen hibás válaszod sem ebben a tartományban.";
      } else if (filters.mode === "starred") {
        dom.emptyStateTitle.textContent = "Még nem jelöltél meg kérdést csillaggal";
        dom.emptyStateDesc.textContent = "Gyakorlás közben a jobb felső ☆ Megjelölés gombbal (vagy az S billentyűvel) gyűjtheted ide a nehezebb kérdéseket.";
      } else if (filters.mode === "unanswered") {
        dom.emptyStateTitle.textContent = "Minden kérdést megválaszoltál ebben a szűrőben!";
        dom.emptyStateDesc.textContent = "Válts az Összes nézetre, vagy gyakorold újra a javítandó kérdéseket.";
      } else {
        dom.emptyStateTitle.textContent = "Nincs találat a megadott szűrőkre";
        dom.emptyStateDesc.textContent = "Állítsd vissza a szűrőket, vagy írj be fent egy kérdésszámot az ugráshoz.";
      }
      return;
    }

    dom.emptyStateCard.classList.add("hidden");
    dom.questionCard.classList.remove("hidden");

    const q = questionById.get(persisted.currentId) || allQuestions[0];
    const attempt = getOrCreateAttempt(q);
    const posIdx = activeSequence.indexOf(q.id);

    // Header badges
    dom.questionNumberBadge.textContent = `#${q.id}`;
    dom.questionPositionText.textContent =
      activeSequence.length === totalCount
        ? `${q.id} / ${totalCount}`
        : `${posIdx + 1} / ${activeSequence.length} (Össz: #${q.id})`;
    dom.questionCategoryBadge.textContent = q.category;

    // Type badge
    dom.questionTypeBadge.classList.remove("type-multi", "type-pair");
    if (q.effectiveType === "pair") {
      dom.questionTypeBadge.textContent = "Párosító feladat (4 pár)";
      dom.questionTypeBadge.classList.add("type-pair");
    } else if (persisted.settings.blindMode) {
      dom.questionTypeBadge.textContent = "Vizsga mód (1 vagy több helyes)";
      dom.questionTypeBadge.classList.add("type-multi");
    } else if (q.effectiveType === "multi") {
      dom.questionTypeBadge.textContent = `Több helyes válasz (${q.correct.length} db)`;
      dom.questionTypeBadge.classList.add("type-multi");
    } else {
      dom.questionTypeBadge.textContent = "Egy helyes válasz";
    }

    // Star & Retry buttons
    const isStarred = Boolean(persisted.starred[q.id]);
    dom.starQuestionBtn.classList.toggle("starred", isStarred);
    dom.starIcon.textContent = isStarred ? "★" : "☆";
    dom.starLabel.textContent = isStarred ? "Megjelölve" : "Megjelölés";
    dom.retryQuestionBtn.classList.toggle("hidden", !attempt.checked);

    // Question prompt
    dom.questionText.innerHTML = formatQuestionTitle(q.question);

    // Render interactive body
    if (q.effectiveType === "pair") {
      renderPairWorkspace(q, attempt);
    } else {
      renderChoiceOptions(q, attempt);
    }

    // Feedback banner
    renderFeedbackBanner(q, attempt);

    // Footer buttons
    dom.prevQuestionBtn.disabled = posIdx <= 0;
    const isLastInFilter = posIdx >= activeSequence.length - 1;
    const canFinishDynamicFilter =
      isLastInFilter && attempt.checked && (filters.mode === "wrong" || filters.mode === "unanswered");
    dom.nextQuestionBtn.disabled = isLastInFilter && !canFinishDynamicFilter;

    if (attempt.checked) {
      dom.checkAnswerBtn.innerHTML = isLastInFilter && !canFinishDynamicFilter
        ? `<span>Újrapróbálás</span><kbd class="kbd-inline">R</kbd>`
        : `<span>Következő kérdés →</span><kbd class="kbd-inline">↵</kbd>`;
    } else {
      dom.checkAnswerBtn.innerHTML = `<span>Ellenőrzés</span><kbd class="kbd-inline">↵</kbd>`;
    }
  }

  function renderChoiceOptions(q, attempt) {
    const isMultiUI = q.effectiveType === "multi" || persisted.settings.blindMode;
    const correctSet = new Set(q.correct);

    const listEl = document.createElement("div");
    listEl.className = "options-list";

    attempt.optionOrder.forEach((origIdx, displayPos) => {
      const optionText = q.options[origIdx];
      const isSelected = attempt.selected.has(origIdx);
      const isCorrectOpt = correctSet.has(origIdx);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-card";
      if (isSelected) btn.classList.add("selected");

      let indicatorSymbol = "";
      let statusTagHtml = "";

      if (attempt.checked) {
        btn.classList.add("checked", "locked");
        if (isCorrectOpt && isSelected) {
          btn.classList.add("is-correct-selected");
          indicatorSymbol = "✓";
          statusTagHtml = `<span class="option-status-tag tag-correct">✓ Helyes választás</span>`;
        } else if (isCorrectOpt && !isSelected) {
          btn.classList.add("is-correct-missed");
          indicatorSymbol = "✓";
          statusTagHtml = `<span class="option-status-tag tag-missed">! Helyes válasz (kimaradt)</span>`;
        } else if (!isCorrectOpt && isSelected) {
          btn.classList.add("is-wrong-selected");
          indicatorSymbol = "✕";
          statusTagHtml = `<span class="option-status-tag tag-wrong">✕ Hibás választás</span>`;
        } else {
          btn.classList.add("is-neutral");
        }
      } else if (isSelected) {
        indicatorSymbol = isMultiUI ? "✓" : "•";
      }

      btn.innerHTML = `
        <span class="option-indicator ${isMultiUI ? "checkbox" : "radio"}">${indicatorSymbol}</span>
        <span class="option-body">
          <span class="option-text">${escapeHtml(optionText)}</span>
          ${statusTagHtml}
        </span>
        <span class="option-key">${displayPos + 1}</span>
      `;

      btn.addEventListener("click", () => {
        handleChoiceSelection(q, attempt, origIdx);
      });

      listEl.appendChild(btn);
    });

    dom.answerContainer.innerHTML = "";
    dom.answerContainer.appendChild(listEl);
  }

  function handleChoiceSelection(q, attempt, origIdx) {
    if (attempt.checked) return;
    const isMultiUI = q.effectiveType === "multi" || persisted.settings.blindMode;

    if (isMultiUI) {
      if (attempt.selected.has(origIdx)) {
        attempt.selected.delete(origIdx);
      } else {
        attempt.selected.add(origIdx);
      }
      renderChoiceOptions(q, attempt);
    } else {
      attempt.selected.clear();
      attempt.selected.add(origIdx);
      if (persisted.settings.instantCheck) {
        evaluateCurrentQuestion();
      } else {
        renderChoiceOptions(q, attempt);
      }
    }
  }

  // 10. Interactive Pair Matching & Ordering Workspace
  function renderPairWorkspace(q, attempt) {
    const wrapper = document.createElement("div");
    wrapper.className = "pair-workspace";

    // Top helper toolbar
    if (!attempt.checked) {
      const toolbar = document.createElement("div");
      toolbar.className = "pair-toolbar";

      const hintText =
        attempt.swapRow !== null
          ? "Csere mód: kattints egy másik sorra a két elem felcseréléséhez!"
          : "Kattints a lenti fogalmakra sorban, húzd a helyükre, vagy cseréld fel a sorokat!";

      toolbar.innerHTML = `
        <div class="pair-hint">
          <span>🔗</span>
          <span>${escapeHtml(hintText)}</span>
        </div>
        <div class="pair-toolbar-actions">
          <button type="button" class="btn-subtle" data-pair-action="prefill" title="Minden elem betöltése a jobb oszlopba sorba rendezéshez">
            Sorba állítás mód
          </button>
          <button type="button" class="btn-subtle" data-pair-action="clear" title="Párosítások ürítése">
            Ürítés
          </button>
        </div>
      `;

      toolbar.querySelector('[data-pair-action="prefill"]').addEventListener("click", () => {
        const order = shuffledNonIdenticalOrder(q.pairs.length, attempt.leftOrder);
        attempt.slots = order.slice();
        attempt.activeRow = -1;
        attempt.swapRow = null;
        renderPairWorkspace(q, attempt);
      });

      toolbar.querySelector('[data-pair-action="clear"]').addEventListener("click", () => {
        attempt.slots = Array(q.pairs.length).fill(null);
        attempt.activeRow = 0;
        attempt.swapRow = null;
        renderPairWorkspace(q, attempt);
      });

      wrapper.appendChild(toolbar);
    }

    // Ensure activeRow points to a valid empty slot if needed
    if (!attempt.checked) {
      if (attempt.activeRow < 0 || attempt.slots[attempt.activeRow] !== null) {
        attempt.activeRow = attempt.slots.indexOf(null);
      }
    }

    // Rows (Left Fixed Concept <---> Right Interactive Slot)
    const rowsEl = document.createElement("div");
    rowsEl.className = "pair-rows";

    attempt.leftOrder.forEach((leftPairIdx, rowIdx) => {
      const leftItem = q.pairs[leftPairIdx];
      const placedPairIdx = attempt.slots[rowIdx];
      const isFilled = placedPairIdx !== null;
      const placedText = isFilled ? q.pairs[placedPairIdx].right : "";
      const isRowCorrect =
        attempt.checked && isFilled && q.pairs[placedPairIdx].right === leftItem.right;

      const rowEl = document.createElement("div");
      rowEl.className = "pair-row";
      if (attempt.checked) {
        rowEl.classList.add(isRowCorrect ? "checked-correct" : "checked-wrong");
      }

      const leftCard = document.createElement("div");
      leftCard.className = "pair-left-card";
      leftCard.innerHTML = `
        <span class="pair-row-num">${rowIdx + 1}</span>
        <span>${escapeHtml(leftItem.left)}</span>
      `;

      const connector = document.createElement("div");
      connector.className = "pair-connector";
      connector.textContent = attempt.checked ? (isRowCorrect ? "✓" : "✕") : "⇄";

      const slotEl = document.createElement("div");
      slotEl.className = "pair-slot";
      if (attempt.checked) slotEl.classList.add("locked");
      if (isFilled) slotEl.classList.add("filled");
      if (!attempt.checked && !isFilled && attempt.activeRow === rowIdx) {
        slotEl.classList.add("active-target");
      }
      if (!attempt.checked && attempt.swapRow === rowIdx) {
        slotEl.classList.add("swap-selected");
      }

      if (!isFilled) {
        const placeholderText =
          attempt.activeRow === rowIdx
            ? "Válassz a lenti elemek közül vagy húzd ide..."
            : "Kattints ide a kijelöléshez...";
        slotEl.innerHTML = `<span class="pair-slot-placeholder">${escapeHtml(placeholderText)}</span>`;
      } else {
        let expectedHtml = "";
        if (attempt.checked && !isRowCorrect) {
          expectedHtml = `<span class="pair-expected-note">✓ Helyes pár: ${escapeHtml(leftItem.right)}</span>`;
        }

        const controlsHtml = attempt.checked
          ? ""
          : `
            <div class="pair-slot-controls">
              <button type="button" class="pair-ctrl-btn move-up" ${rowIdx === 0 ? "disabled" : ""} title="Mozgatás fel">↑</button>
              <button type="button" class="pair-ctrl-btn move-down" ${rowIdx === attempt.leftOrder.length - 1 ? "disabled" : ""} title="Mozgatás le">↓</button>
              <button type="button" class="pair-ctrl-btn remove-btn" title="Visszarakás a választhatók közé">✕</button>
            </div>
          `;

        slotEl.innerHTML = `
          <div class="pair-placed-content">
            <span class="pair-placed-text">${escapeHtml(placedText)}</span>
            ${expectedHtml}
          </div>
          ${controlsHtml}
        `;

        if (!attempt.checked) {
          slotEl.draggable = true;
          slotEl.addEventListener("dragstart", (e) => {
            dragPayload = { source: "slot", fromRow: rowIdx, pairIdx: placedPairIdx };
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(placedPairIdx));
            }
          });
          slotEl.addEventListener("dragend", () => {
            dragPayload = null;
          });

          const upBtn = slotEl.querySelector(".move-up");
          const downBtn = slotEl.querySelector(".move-down");
          const removeBtn = slotEl.querySelector(".remove-btn");

          upBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            swapPairRows(q, attempt, rowIdx, rowIdx - 1);
          });
          downBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            swapPairRows(q, attempt, rowIdx, rowIdx + 1);
          });
          removeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            attempt.slots[rowIdx] = null;
            attempt.activeRow = rowIdx;
            attempt.swapRow = null;
            renderPairWorkspace(q, attempt);
          });
        }
      }

      if (!attempt.checked) {
        // Click on slot: either target empty row, select filled row for swap, or perform swap
        slotEl.addEventListener("click", () => {
          if (attempt.swapRow !== null) {
            if (attempt.swapRow === rowIdx) {
              attempt.swapRow = null;
            } else {
              swapPairRows(q, attempt, attempt.swapRow, rowIdx);
              return;
            }
          } else if (isFilled) {
            attempt.swapRow = rowIdx;
          } else {
            attempt.activeRow = rowIdx;
          }
          renderPairWorkspace(q, attempt);
        });

        // Drop target handlers
        slotEl.addEventListener("dragover", (e) => {
          e.preventDefault();
          slotEl.classList.add("drag-over");
        });
        slotEl.addEventListener("dragleave", () => {
          slotEl.classList.remove("drag-over");
        });
        slotEl.addEventListener("drop", (e) => {
          e.preventDefault();
          slotEl.classList.remove("drag-over");
          if (!dragPayload) return;

          if (dragPayload.source === "pool") {
            attempt.slots[rowIdx] = dragPayload.pairIdx;
            attempt.swapRow = null;
            attempt.activeRow = attempt.slots.indexOf(null);
          } else if (dragPayload.source === "slot" && dragPayload.fromRow !== rowIdx) {
            const tmp = attempt.slots[rowIdx];
            attempt.slots[rowIdx] = attempt.slots[dragPayload.fromRow];
            attempt.slots[dragPayload.fromRow] = tmp;
            attempt.swapRow = null;
          }
          dragPayload = null;
          renderPairWorkspace(q, attempt);
        });
      }

      rowEl.appendChild(leftCard);
      rowEl.appendChild(connector);
      rowEl.appendChild(slotEl);
      rowsEl.appendChild(rowEl);
    });

    wrapper.appendChild(rowsEl);

    // Unassigned Pool Tray
    if (!attempt.checked) {
      const placedSet = new Set(attempt.slots.filter((v) => v !== null));
      const availableIndices = attempt.poolOrder.filter((pIdx) => !placedSet.has(pIdx));

      const poolWrap = document.createElement("div");
      poolWrap.className = "pair-pool-wrapper";
      poolWrap.innerHTML = `<div class="pair-pool-label">Választható párok (${availableIndices.length} maradt)</div>`;

      const poolEl = document.createElement("div");
      poolEl.className = "pair-pool";

      if (availableIndices.length === 0) {
        poolEl.innerHTML = `<span class="pair-pool-empty">✓ Minden elemet párosítottál! Ellenőrizheted a megoldást, vagy még átrendezheted a sorokat.</span>`;
      } else {
        availableIndices.forEach((pIdx, chipPos) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "pair-chip";
          chip.draggable = true;
          chip.innerHTML = `
            <span class="pair-chip-key">${chipPos + 1}</span>
            <span>${escapeHtml(q.pairs[pIdx].right)}</span>
          `;

          chip.addEventListener("click", () => {
            placePoolItemIntoActiveSlot(q, attempt, pIdx);
          });

          chip.addEventListener("dragstart", (e) => {
            dragPayload = { source: "pool", pairIdx: pIdx };
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(pIdx));
            }
          });
          chip.addEventListener("dragend", () => {
            dragPayload = null;
          });

          poolEl.appendChild(chip);
        });
      }

      // Allow dragging a placed slot item back into the pool tray
      poolWrap.addEventListener("dragover", (e) => {
        if (dragPayload && dragPayload.source === "slot") {
          e.preventDefault();
        }
      });
      poolWrap.addEventListener("drop", (e) => {
        if (dragPayload && dragPayload.source === "slot") {
          e.preventDefault();
          attempt.slots[dragPayload.fromRow] = null;
          attempt.activeRow = dragPayload.fromRow;
          attempt.swapRow = null;
          dragPayload = null;
          renderPairWorkspace(q, attempt);
        }
      });

      poolWrap.appendChild(poolEl);
      wrapper.appendChild(poolWrap);
    }

    dom.answerContainer.innerHTML = "";
    dom.answerContainer.appendChild(wrapper);
  }

  function swapPairRows(q, attempt, rowA, rowB) {
    if (rowA < 0 || rowB < 0 || rowA >= attempt.slots.length || rowB >= attempt.slots.length) return;
    const temp = attempt.slots[rowA];
    attempt.slots[rowA] = attempt.slots[rowB];
    attempt.slots[rowB] = temp;
    attempt.swapRow = null;
    attempt.activeRow = attempt.slots.indexOf(null);
    renderPairWorkspace(q, attempt);
  }

  function placePoolItemIntoActiveSlot(q, attempt, pairIdx) {
    let targetRow = attempt.activeRow;
    if (targetRow < 0 || targetRow >= attempt.slots.length || attempt.slots[targetRow] !== null) {
      targetRow = attempt.slots.indexOf(null);
    }
    if (targetRow === -1) return;
    attempt.slots[targetRow] = pairIdx;
    attempt.swapRow = null;
    attempt.activeRow = attempt.slots.indexOf(null);
    renderPairWorkspace(q, attempt);
  }

  // 11. Feedback Banner
  function renderFeedbackBanner(q, attempt) {
    if (!attempt.checked) {
      dom.feedbackBanner.classList.add("hidden");
      dom.feedbackBanner.classList.remove("is-correct", "is-wrong");
      return;
    }

    dom.feedbackBanner.classList.remove("hidden", "is-correct", "is-wrong");
    if (attempt.isCorrect) {
      dom.feedbackBanner.classList.add("is-correct");
      dom.feedbackIcon.textContent = "✓";
      dom.feedbackTitle.textContent =
        q.effectiveType === "pair"
          ? `Tökéletes párosítás! (${q.pairs.length} / ${q.pairs.length} helyes)`
          : "Helyes válasz!";
      dom.feedbackSubtitle.textContent = "Nyomj Entert vagy a Következő gombot a továbblépéshez.";
    } else {
      dom.feedbackBanner.classList.add("is-wrong");
      dom.feedbackIcon.textContent = "✕";
      if (q.effectiveType === "pair") {
        dom.feedbackTitle.textContent = `${attempt.correctCount} / ${q.pairs.length} pár lett helyes`;
        dom.feedbackSubtitle.textContent =
          "A hibás soroknál zölddel látod a helyes párt. Az Újra (R) gombbal azonnal begyakorolhatod!";
      } else {
        dom.feedbackTitle.textContent = "Nem egészen pontos";
        dom.feedbackSubtitle.textContent =
          q.correct.length > 1
            ? `Ennél a kérdésnél pontosan ${q.correct.length} helyes választ kellett megjelölni.`
            : "Nézd meg a zölddel kiemelt helyes megoldást, vagy próbáld újra az R gombbal!";
      }
    }
  }

  // 12. Right Sidebar: Interactive 1–160 Question Map
  function createQuestionTile(q, activeSet) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "q-tile";
    btn.dataset.qid = String(q.id);
    btn.textContent = String(q.id);

    const status = persisted.results[q.id];
    if (q.effectiveType === "pair") btn.classList.add("is-pair");
    if (status === "correct") btn.classList.add("is-correct");
    else if (status === "wrong") btn.classList.add("is-wrong");

    if (!activeSet.has(q.id)) {
      btn.classList.add("is-dimmed");
    }
    if (q.id === persisted.currentId) {
      btn.classList.add("is-current");
    }

    const typeLabel = q.effectiveType === "pair" ? " [Párosítós]" : "";
    btn.title = `#${q.id} • ${q.category}${typeLabel}`;

    if (persisted.starred[q.id]) {
      const dot = document.createElement("span");
      dot.className = "q-tile-star";
      btn.appendChild(dot);
    }

    btn.addEventListener("click", () => {
      jumpToQuestionId(q.id, { closeDrawer: true, announceFilterReset: true });
    });

    return btn;
  }

  function renderNavigatorMap(scrollMapToCurrent = false) {
    const activeSet = new Set(activeSequence);
    const doneCount = Object.values(persisted.results).filter((r) => r === "correct").length;
    dom.navigatorSummaryText.textContent = `${doneCount} / ${totalCount} kérdés kész • Kattints a számra az ugráshoz`;

    dom.mapTabs.forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.mapview === persisted.settings.mapView);
    });

    const container = dom.questionGridContainer;
    container.innerHTML = "";

    if (persisted.settings.mapView === "topics") {
      categories.forEach((cat) => {
        const catQs = allQuestions.filter((q) => q.category === cat);
        const catCorrect = catQs.filter((q) => persisted.results[q.id] === "correct").length;

        const groupEl = document.createElement("div");
        groupEl.className = "topic-group";

        const headerEl = document.createElement("div");
        headerEl.className = "topic-group-header";
        headerEl.innerHTML = `
          <span>${escapeHtml(cat)}</span>
          <span class="topic-group-progress">${catCorrect}/${catQs.length}</span>
        `;

        const gridEl = document.createElement("div");
        gridEl.className = "num-grid";
        catQs.forEach((q) => {
          gridEl.appendChild(createQuestionTile(q, activeSet));
        });

        groupEl.appendChild(headerEl);
        groupEl.appendChild(gridEl);
        container.appendChild(groupEl);
      });
    } else {
      const gridEl = document.createElement("div");
      gridEl.className = "num-grid";
      allQuestions.forEach((q) => {
        gridEl.appendChild(createQuestionTile(q, activeSet));
      });
      container.appendChild(gridEl);
    }

    if (scrollMapToCurrent) {
      const currentTile = container.querySelector(`.q-tile[data-qid="${persisted.currentId}"]`);
      if (currentTile) {
        currentTile.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }

  function renderAll(opts = {}) {
    populateCategoryOptions();
    renderStats();
    renderCurrentQuestion();
    renderNavigatorMap(Boolean(opts.scrollMapToCurrent));
  }

  // 13. Mobile Drawer Controls
  function openMobileDrawer() {
    dom.navigatorDrawer.classList.add("open");
    dom.drawerBackdrop.classList.remove("hidden");
  }

  function closeMobileDrawer() {
    dom.navigatorDrawer.classList.remove("open");
    dom.drawerBackdrop.classList.add("hidden");
  }

  // 14. Event Listeners & Keyboard Shortcuts
  function bindEvents() {
    // Header & Sidebar Exact Number Jump Forms
    dom.headerJumpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = dom.headerJumpInput.value.trim();
      if (jumpToQuestionId(val, { showJumpToast: true })) {
        dom.headerJumpInput.value = "";
        dom.headerJumpInput.blur();
      }
    });

    dom.sidebarJumpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = dom.sidebarJumpInput.value.trim();
      if (jumpToQuestionId(val, { closeDrawer: true, showJumpToast: true })) {
        dom.sidebarJumpInput.value = "";
        dom.sidebarJumpInput.blur();
      }
    });

    // Category filter
    dom.categorySelect.addEventListener("change", () => {
      filters.category = dom.categorySelect.value;
      rebuildActiveSequence(false);
      renderAll({ scrollMapToCurrent: true });
    });

    // Filter mode chips
    dom.filterChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        filters.mode = chip.dataset.filter;
        dom.filterChips.forEach((c) => c.classList.toggle("active", c === chip));
        rebuildActiveSequence(false);
        renderAll({ scrollMapToCurrent: true });
      });
    });

    // Range filter (e.g. 20 - 160)
    function applyRangeFromInputs() {
      let start = parseInt(dom.rangeStartInput.value, 10);
      let end = parseInt(dom.rangeEndInput.value, 10);
      if (!Number.isFinite(start)) start = 1;
      if (!Number.isFinite(end)) end = totalCount;
      start = Math.max(1, Math.min(totalCount, start));
      end = Math.max(1, Math.min(totalCount, end));
      if (start > end) {
        [start, end] = [end, start];
      }
      dom.rangeStartInput.value = String(start);
      dom.rangeEndInput.value = String(end);

      filters.rangeStart = start;
      filters.rangeEnd = end;
      rebuildActiveSequence(false);
      renderAll({ scrollMapToCurrent: true });
      showToast(`Tartomány beállítva: #${start} – #${end}`);
    }

    dom.applyRangeBtn.addEventListener("click", applyRangeFromInputs);
    [dom.rangeStartInput, dom.rangeEndInput].forEach((inp) => {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyRangeFromInputs();
        }
      });
    });

    dom.resetFiltersBtn.addEventListener("click", () => {
      resetAllFilters(false);
      showToast("Minden szűrő alaphelyzetbe állítva (1–160)");
    });
    dom.emptyResetBtn.addEventListener("click", () => {
      resetAllFilters(false);
    });

    // Study Toggles
    dom.instantCheckToggle.checked = Boolean(persisted.settings.instantCheck);
    dom.shuffleOptionsToggle.checked = Boolean(persisted.settings.shuffleOptions);
    dom.shuffleQuestionsToggle.checked = Boolean(persisted.settings.shuffleQuestions);
    dom.blindModeToggle.checked = Boolean(persisted.settings.blindMode);

    dom.instantCheckToggle.addEventListener("change", () => {
      persisted.settings.instantCheck = dom.instantCheckToggle.checked;
      savePersisted();
    });

    dom.shuffleOptionsToggle.addEventListener("change", () => {
      persisted.settings.shuffleOptions = dom.shuffleOptionsToggle.checked;
      savePersisted();
      // Reset only unchecked attempts so active question reflects new shuffle setting immediately
      for (const [qid, att] of sessionAttempts.entries()) {
        if (!att.checked) {
          const q = questionById.get(qid);
          if (q) sessionAttempts.set(qid, createFreshAttempt(q));
        }
      }
      renderCurrentQuestion();
    });

    dom.shuffleQuestionsToggle.addEventListener("change", () => {
      persisted.settings.shuffleQuestions = dom.shuffleQuestionsToggle.checked;
      savePersisted();
      rebuildActiveSequence(true);
      renderAll({ scrollMapToCurrent: false });
      showToast(
        persisted.settings.shuffleQuestions
          ? "Kérdések véletlenszerű sorrendje bekapcsolva"
          : "Kérdések eredeti számozott sorrendben"
      );
    });

    dom.blindModeToggle.addEventListener("change", () => {
      persisted.settings.blindMode = dom.blindModeToggle.checked;
      savePersisted();
      renderCurrentQuestion();
      showToast(
        persisted.settings.blindMode
          ? "Vizsga mód: nem látszik előre a helyes válaszok száma"
          : "Gyakorló mód: látszik a kérdések típusa"
      );
    });

    // Question Card Actions
    dom.starQuestionBtn.addEventListener("click", () => {
      toggleStarCurrent();
    });

    dom.retryQuestionBtn.addEventListener("click", () => {
      resetAttemptForQuestion(persisted.currentId);
    });

    dom.prevQuestionBtn.addEventListener("click", () => goRelative(-1));
    dom.nextQuestionBtn.addEventListener("click", () => goRelative(1));

    dom.checkAnswerBtn.addEventListener("click", () => {
      const q = questionById.get(persisted.currentId);
      if (!q) return;
      const attempt = getOrCreateAttempt(q);
      if (attempt.checked) {
        const posIdx = activeSequence.indexOf(q.id);
        const isLast = posIdx >= activeSequence.length - 1;
        const canFinishDynamic =
          isLast && (filters.mode === "wrong" || filters.mode === "unanswered");
        if (isLast && !canFinishDynamic) {
          resetAttemptForQuestion(q.id);
        } else {
          goRelative(1);
        }
      } else {
        evaluateCurrentQuestion();
      }
    });

    // Navigator Map View Tabs (1-160 Grid vs 13 Topics)
    dom.mapTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        persisted.settings.mapView = tab.dataset.mapview;
        savePersisted();
        renderNavigatorMap(true);
      });
    });

    // Theme Toggle
    dom.themeToggleBtn.addEventListener("click", () => {
      persisted.settings.theme = persisted.settings.theme === "dark" ? "light" : "dark";
      savePersisted();
      applyTheme();
    });

    // Mobile Drawer
    dom.mobileMapBtn.addEventListener("click", openMobileDrawer);
    dom.closeMobileMapBtn.addEventListener("click", closeMobileDrawer);
    dom.drawerBackdrop.addEventListener("click", closeMobileDrawer);

    // Reset Progress Modal
    dom.resetProgressBtn.addEventListener("click", () => {
      dom.confirmModal.classList.remove("hidden");
    });
    dom.cancelResetBtn.addEventListener("click", () => {
      dom.confirmModal.classList.add("hidden");
    });
    dom.confirmModal.addEventListener("click", (e) => {
      if (e.target === dom.confirmModal) dom.confirmModal.classList.add("hidden");
    });
    dom.confirmResetBtn.addEventListener("click", () => {
      persisted.results = {};
      if (!dom.keepStarredCheckbox.checked) {
        persisted.starred = {};
      }
      sessionAttempts.clear();
      savePersisted();
      dom.confirmModal.classList.add("hidden");
      if (filters.mode === "wrong") {
        resetAllFilters(true);
      } else {
        rebuildActiveSequence(true);
      }
      renderAll({ scrollMapToCurrent: true });
      showToast("Haladás törölve");
    });

    // Browser URL Hash Support (#q=20)
    window.addEventListener("hashchange", () => {
      const hid = parseHashQuestionId();
      if (hid && hid !== persisted.currentId && questionById.has(hid)) {
        jumpToQuestionId(hid, { announceFilterReset: false });
      }
    });

    // Global Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        if (!dom.confirmModal.classList.contains("hidden")) {
          dom.confirmModal.classList.add("hidden");
          return;
        }
        closeMobileDrawer();
        if (isTyping) e.target.blur();
        return;
      }

      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!dom.confirmModal.classList.contains("hidden")) return;

      const key = e.key;

      // Focus Quick Jump (#)
      if (key === "g" || key === "G" || key === "/") {
        e.preventDefault();
        dom.headerJumpInput.focus();
        dom.headerJumpInput.select();
        return;
      }

      if (activeSequence.length === 0) return;
      const q = questionById.get(persisted.currentId);
      if (!q) return;
      const attempt = getOrCreateAttempt(q);

      // Left / Right navigation
      if (key === "ArrowLeft") {
        e.preventDefault();
        goRelative(-1);
        return;
      }
      if (key === "ArrowRight") {
        e.preventDefault();
        goRelative(1);
        return;
      }

      // Star / Bookmark
      if (key === "s" || key === "S") {
        e.preventDefault();
        toggleStarCurrent();
        return;
      }

      // Retry current question
      if (key === "r" || key === "R") {
        e.preventDefault();
        resetAttemptForQuestion(q.id);
        return;
      }

      // Enter -> Check or Advance
      if (key === "Enter") {
        e.preventDefault();
        dom.checkAnswerBtn.click();
        return;
      }

      // Number keys 1-4 -> Select choice option OR place unassigned pair item
      if (["1", "2", "3", "4"].includes(key) && !attempt.checked) {
        const idx = parseInt(key, 10) - 1;
        if (q.effectiveType === "pair") {
          const placedSet = new Set(attempt.slots.filter((v) => v !== null));
          const available = attempt.poolOrder.filter((pIdx) => !placedSet.has(pIdx));
          if (idx < available.length) {
            e.preventDefault();
            placePoolItemIntoActiveSlot(q, attempt, available[idx]);
          }
        } else if (idx < attempt.optionOrder.length) {
          e.preventDefault();
          handleChoiceSelection(q, attempt, attempt.optionOrder[idx]);
        }
      }
    });
  }

  function toggleStarCurrent() {
    const id = persisted.currentId;
    if (persisted.starred[id]) {
      delete persisted.starred[id];
      showToast(`#${id}. kérdés jelölése törölve`);
    } else {
      persisted.starred[id] = true;
      showToast(`★ #${id}. kérdés megjelölve gyakorlásra`);
    }
    savePersisted();
    renderStats();
    renderCurrentQuestion();
    renderNavigatorMap(false);
  }

  // 15. Boot
  function init() {
    applyTheme();
    dom.headerJumpInput.max = String(totalCount);
    dom.sidebarJumpInput.max = String(totalCount);
    dom.rangeEndInput.max = String(totalCount);
    dom.rangeEndInput.value = String(totalCount);

    rebuildActiveSequence(true);
    bindEvents();
    renderAll({ scrollMapToCurrent: true });
  }

  init();
})();

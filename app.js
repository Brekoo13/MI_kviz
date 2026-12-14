/**
 * MI Kvíz Mester — Interactive Study & Mock Exam Engine
 * Modes:
 *  - "practice": Full 160-question practice with instant jump, filters, pairing, & progress saving
 *  - "exam":     25 random questions ("Próbavizsga") with deferred evaluation & full summary at the end
 */
(function () {
  "use strict";

  const STORAGE_KEY = "mi_quiz_master_v1";
  const EXAM_SIZE = 25;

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

  function structuredCloneFallback(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneFallback(defaultPersisted);
      const parsed = JSON.parse(raw);
      return {
        results: parsed.results && typeof parsed.results === "object" ? parsed.results : {},
        starred: parsed.starred && typeof parsed.starred === "object" ? parsed.starred : {},
        currentId:
          Number.isInteger(parsed.currentId) && questionById.has(parsed.currentId)
            ? parsed.currentId
            : 1,
        settings: {
          ...defaultPersisted.settings,
          ...(parsed.settings || {}),
        },
      };
    } catch (_) {
      return structuredCloneFallback(defaultPersisted);
    }
  }

  const persisted = loadPersisted();

  const initialHashId = parseHashQuestionId();
  if (initialHashId && questionById.has(initialHashId)) {
    persisted.currentId = initialHashId;
  }

  // Active Top-Level Tab Mode: "practice" | "exam"
  let appMode = "practice";

  // Practice mode filters & working session state
  const filters = {
    category: "all",
    mode: "all", // "all" | "unanswered" | "wrong" | "starred" | "pair"
    rangeStart: 1,
    rangeEnd: totalCount || 160,
  };
  let activeSequence = [];
  const sessionAttempts = new Map();

  // Próbavizsga (25-question mock exam) state
  const examState = {
    initialized: false,
    finished: false,
    questionIds: [],
    currentIndex: 0,
    attempts: new Map(), // Map<questionId, AttemptState>
    elapsedSeconds: 0,
    blindMode: false,
    reviewFilter: "all", // "all" | "wrong" | "correct"
  };

  let examTimerInterval = null;
  let dragPayload = null;
  let toastTimer = null;

  function savePersisted() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch (_) {}
  }

  function parseHashQuestionId() {
    const match = (window.location.hash || "").match(/^#(?:q=)?(\d+)$/i);
    if (!match) return null;
    const num = parseInt(match[1], 10);
    return Number.isFinite(num) ? num : null;
  }

  function syncUrlHash(id) {
    if (appMode !== "practice") return;
    try {
      history.replaceState(null, "", `#q=${id}`);
    } catch (_) {}
  }

  // 3. DOM References
  const dom = {
    tabPracticeBtn: document.getElementById("tabPracticeBtn"),
    tabExamBtn: document.getElementById("tabExamBtn"),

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

    practiceControlsCard: document.getElementById("practiceControlsCard"),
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

    examControlsCard: document.getElementById("examControlsCard"),
    examAnsweredStat: document.getElementById("examAnsweredStat"),
    examTimerText: document.getElementById("examTimerText"),
    examBlindToggle: document.getElementById("examBlindToggle"),
    newExamBtn: document.getElementById("newExamBtn"),
    finishExamTopBtn: document.getElementById("finishExamTopBtn"),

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

    examSummarySection: document.getElementById("examSummarySection"),
    examScoreRing: document.getElementById("examScoreRing"),
    examScorePercent: document.getElementById("examScorePercent"),
    examHeroTitle: document.getElementById("examHeroTitle"),
    examHeroSubtitle: document.getElementById("examHeroSubtitle"),
    examSumCorrect: document.getElementById("examSumCorrect"),
    examSumWrong: document.getElementById("examSumWrong"),
    examSumSkipped: document.getElementById("examSumSkipped"),
    examSumTime: document.getElementById("examSumTime"),
    restartExamSummaryBtn: document.getElementById("restartExamSummaryBtn"),
    starWrongExamBtn: document.getElementById("starWrongExamBtn"),
    backToPracticeBtn: document.getElementById("backToPracticeBtn"),
    examReviewFilterChips: Array.from(document.querySelectorAll(".chip[data-examfilter]")),
    examReviewList: document.getElementById("examReviewList"),

    navigatorTitle: document.getElementById("navigatorTitle"),
    navigatorSummaryText: document.getElementById("navigatorSummaryText"),
    navigatorTools: document.getElementById("navigatorTools"),
    mapTabs: Array.from(document.querySelectorAll(".map-tab[data-mapview]")),
    mapLegend: document.getElementById("mapLegend"),
    questionGridContainer: document.getElementById("questionGridContainer"),

    confirmModal: document.getElementById("confirmModal"),
    keepStarredCheckbox: document.getElementById("keepStarredCheckbox"),
    cancelResetBtn: document.getElementById("cancelResetBtn"),
    confirmResetBtn: document.getElementById("confirmResetBtn"),

    examSubmitModal: document.getElementById("examSubmitModal"),
    examSubmitModalDesc: document.getElementById("examSubmitModalDesc"),
    cancelExamSubmitBtn: document.getElementById("cancelExamSubmitBtn"),
    confirmExamSubmitBtn: document.getElementById("confirmExamSubmitBtn"),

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
    return escaped.replace(
      /(^|\s)(NEM)(?=[\s,.?!:;)]|$)/g,
      '$1<span class="negation-highlight">$2</span>'
    );
  }

  function formatDuration(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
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

  // 5. Mode Switching & Próbavizsga Lifecycle
  function setAppMode(nextMode) {
    if (nextMode !== "practice" && nextMode !== "exam") return;
    appMode = nextMode;

    const isExam = appMode === "exam";
    dom.tabPracticeBtn.classList.toggle("active", !isExam);
    dom.tabPracticeBtn.setAttribute("aria-selected", String(!isExam));
    dom.tabExamBtn.classList.toggle("active", isExam);
    dom.tabExamBtn.setAttribute("aria-selected", String(isExam));

    if (isExam) {
      dom.headerJumpInput.max = String(Math.min(EXAM_SIZE, totalCount));
      dom.headerJumpInput.placeholder = `Vizsgakérdés (1–${Math.min(EXAM_SIZE, totalCount)})`;
      if (!examState.initialized) {
        startNewExam(false);
      } else {
        ensureExamTimerState();
        renderAll({ scrollMapToCurrent: true });
      }
    } else {
      stopExamTimer();
      dom.headerJumpInput.max = String(totalCount);
      dom.headerJumpInput.placeholder = `Kérdés (1–${totalCount})`;
      syncUrlHash(persisted.currentId);
      renderAll({ scrollMapToCurrent: true });
    }
  }

  function startNewExam(announce = true) {
    const count = Math.min(EXAM_SIZE, totalCount);
    const sampled = shuffleArray(allQuestions.map((q) => q.id)).slice(0, count);

    examState.initialized = true;
    examState.finished = false;
    examState.questionIds = sampled;
    examState.currentIndex = 0;
    examState.attempts.clear();
    examState.elapsedSeconds = 0;
    examState.reviewFilter = "all";

    sampled.forEach((qid) => {
      const q = questionById.get(qid);
      if (q) {
        // Shuffle options in exam attempts so answer positions aren't predictable
        examState.attempts.set(qid, createFreshAttempt(q, true));
      }
    });

    dom.examTimerText.textContent = "⏱ 00:00";
    ensureExamTimerState();
    renderAll({ scrollMapToCurrent: true });
    if (announce) {
      showToast(`Új próbavizsga elindítva (${count} véletlen kérdés)!`);
    }
  }

  function ensureExamTimerState() {
    stopExamTimer();
    if (appMode === "exam" && examState.initialized && !examState.finished) {
      examTimerInterval = setInterval(() => {
        examState.elapsedSeconds++;
        if (dom.examTimerText) {
          dom.examTimerText.textContent = `⏱ ${formatDuration(examState.elapsedSeconds)}`;
        }
      }, 1000);
    }
  }

  function stopExamTimer() {
    if (examTimerInterval) {
      clearInterval(examTimerInterval);
      examTimerInterval = null;
    }
  }

  function isAttemptAnswered(q, attempt) {
    if (!q || !attempt) return false;
    if (q.effectiveType === "pair") {
      return attempt.slots.every((s) => s !== null);
    }
    return attempt.selected.size > 0;
  }

  function countExamAnswered() {
    let count = 0;
    examState.questionIds.forEach((qid) => {
      const q = questionById.get(qid);
      const att = examState.attempts.get(qid);
      if (isAttemptAnswered(q, att)) count++;
    });
    return count;
  }

  function requestFinishExam() {
    if (!examState.initialized || examState.finished) return;
    const total = examState.questionIds.length;
    const answered = countExamAnswered();
    const remaining = total - answered;

    if (remaining > 0) {
      dom.examSubmitModalDesc.textContent = `Még ${remaining} kérdésre nem válaszoltál (megválaszolva: ${answered} / ${total}). Biztosan befejezed és kiértékeled most a próbavizsgát?`;
      dom.examSubmitModal.classList.remove("hidden");
      return;
    }
    finalizeExamEvaluation();
  }

  function finalizeExamEvaluation() {
    dom.examSubmitModal.classList.add("hidden");
    stopExamTimer();

    examState.questionIds.forEach((qid) => {
      const q = questionById.get(qid);
      const attempt = examState.attempts.get(qid);
      if (!q || !attempt) return;

      if (q.effectiveType === "pair") {
        const wasSkipped = attempt.slots.every((s) => s === null);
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
        attempt.wasSkipped = wasSkipped;
        attempt.correctCount = correctPairs;
        attempt.isCorrect = !wasSkipped && correctPairs === q.pairs.length;
      } else {
        const wasSkipped = attempt.selected.size === 0;
        const correctSet = new Set(q.correct);
        const isExactMatch =
          !wasSkipped &&
          attempt.selected.size === correctSet.size &&
          Array.from(attempt.selected).every((idx) => correctSet.has(idx));

        attempt.checked = true;
        attempt.wasSkipped = wasSkipped;
        attempt.isCorrect = isExactMatch;
      }
    });

    examState.finished = true;
    examState.reviewFilter = "all";
    dom.examReviewFilterChips.forEach((c) =>
      c.classList.toggle("active", c.dataset.examfilter === "all")
    );
    renderAll({ scrollMapToCurrent: false });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // 6. Practice Mode Filtering & Sequence Building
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

    if (filters.mode === "unanswered") return !persisted.results[q.id];
    if (filters.mode === "wrong") return persisted.results[q.id] === "wrong";
    if (filters.mode === "starred") return Boolean(persisted.starred[q.id]);
    if (filters.mode === "pair") return q.effectiveType === "pair";
    return true;
  }

  function rebuildActiveSequence(keepCurrentIfPresent = true) {
    let matching = allQuestions.filter(questionMatchesFilters).map((q) => q.id);
    if (persisted.settings.shuffleQuestions && matching.length > 1) {
      matching = shuffleArray(matching);
    }
    activeSequence = matching;

    dom.resetFiltersBtn.classList.toggle("hidden", isDefaultFilter());

    if (activeSequence.length === 0) return;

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

  // 7. Attempt State Creation & Management
  function createFreshAttempt(q, forceShuffleOptions = false) {
    const shouldShuffle = forceShuffleOptions || persisted.settings.shuffleOptions;

    if (q.effectiveType === "pair") {
      const n = q.pairs.length;
      const baseIndices = Array.from({ length: n }, (_, i) => i);
      const leftOrder = shouldShuffle ? shuffleArray(baseIndices) : baseIndices;
      const poolOrder = shuffledNonIdenticalOrder(n, leftOrder);
      return {
        type: "pair",
        leftOrder,
        poolOrder,
        slots: Array(n).fill(null),
        activeRow: 0,
        swapRow: null,
        checked: false,
        wasSkipped: false,
        isCorrect: null,
        correctCount: 0,
      };
    }

    const n = q.options.length;
    const baseIndices = Array.from({ length: n }, (_, i) => i);
    const optionOrder = shouldShuffle ? shuffleArray(baseIndices) : baseIndices;
    return {
      type: q.effectiveType,
      optionOrder,
      selected: new Set(),
      checked: false,
      wasSkipped: false,
      isCorrect: null,
    };
  }

  function getActiveQuestionAndAttempt() {
    if (appMode === "exam") {
      const qid = examState.questionIds[examState.currentIndex];
      const q = questionById.get(qid);
      if (!q) return { q: null, attempt: null };
      if (!examState.attempts.has(qid)) {
        examState.attempts.set(qid, createFreshAttempt(q, true));
      }
      return { q, attempt: examState.attempts.get(qid) };
    }

    const q = questionById.get(persisted.currentId) || allQuestions[0];
    if (!q) return { q: null, attempt: null };
    if (!sessionAttempts.has(q.id)) {
      sessionAttempts.set(q.id, createFreshAttempt(q, false));
    }
    return { q, attempt: sessionAttempts.get(q.id) };
  }

  function resetAttemptForPracticeQuestion(id) {
    if (appMode !== "practice") return;
    const q = questionById.get(id);
    if (!q) return;
    sessionAttempts.set(id, createFreshAttempt(q, false));
    renderCurrentQuestion();
  }

  // 8. Navigation & Direct Question Jumping
  function jumpToQuestionId(targetId, options = {}) {
    if (appMode === "exam") {
      const idx = parseInt(targetId, 10);
      const maxExam = examState.questionIds.length;
      if (!Number.isFinite(idx) || idx < 1 || idx > maxExam) {
        showToast(`Adj meg egy sorszámot 1 és ${maxExam} között!`);
        return false;
      }
      if (examState.finished) {
        scrollToExamReviewCard(idx - 1);
      } else {
        examState.currentIndex = idx - 1;
        renderAll({ scrollMapToCurrent: true });
      }
      if (options.closeDrawer) closeMobileDrawer();
      return true;
    }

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

    if (options.closeDrawer) closeMobileDrawer();
    if (filterWasReset && options.announceFilterReset !== false) {
      showToast(`Ugrás a #${num}. kérdésre (szűrő visszaállítva)`);
    } else if (options.showJumpToast) {
      showToast(`#${num}. kérdés`);
    }
    return true;
  }

  function scrollToExamReviewCard(examIdx) {
    if (examState.reviewFilter !== "all") {
      examState.reviewFilter = "all";
      dom.examReviewFilterChips.forEach((c) =>
        c.classList.toggle("active", c.dataset.examfilter === "all")
      );
      renderExamSummary();
    }
    const card = document.getElementById(`exam-review-card-${examIdx + 1}`);
    if (card) {
      card.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function goRelative(delta) {
    if (appMode === "exam") {
      if (examState.finished) return;
      const nextIdx = examState.currentIndex + delta;
      if (nextIdx < 0 || nextIdx >= examState.questionIds.length) {
        return;
      }
      examState.currentIndex = nextIdx;
      renderAll({ scrollMapToCurrent: true });
      return;
    }

    if (activeSequence.length === 0) return;
    const idx = activeSequence.indexOf(persisted.currentId);
    if (idx === -1) {
      persisted.currentId = activeSequence[0];
    } else {
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= activeSequence.length) {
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

  // 9. Practice Mode Single-Question Grading
  function evaluatePracticeQuestion() {
    if (appMode !== "practice") return;
    const { q, attempt } = getActiveQuestionAndAttempt();
    if (!q || !attempt || attempt.checked) return;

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

  // 10. Rendering Functions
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

  function renderStageVisibility() {
    const isExam = appMode === "exam";
    dom.practiceControlsCard.classList.toggle("hidden", isExam);

    if (isExam) {
      dom.emptyStateCard.classList.add("hidden");
      if (examState.finished) {
        dom.examControlsCard.classList.add("hidden");
        dom.questionCard.classList.add("hidden");
        dom.examSummarySection.classList.remove("hidden");
      } else {
        dom.examControlsCard.classList.remove("hidden");
        dom.examSummarySection.classList.add("hidden");
        dom.questionCard.classList.remove("hidden");
      }
    } else {
      dom.examControlsCard.classList.add("hidden");
      dom.examSummarySection.classList.add("hidden");
    }
  }

  function renderExamToolbar() {
    if (appMode !== "exam" || examState.finished) return;
    const answered = countExamAnswered();
    const total = examState.questionIds.length;
    dom.examAnsweredStat.textContent = `Megválaszolva: ${answered} / ${total}`;
    dom.examTimerText.textContent = `⏱ ${formatDuration(examState.elapsedSeconds)}`;
    dom.examBlindToggle.checked = Boolean(examState.blindMode);
  }

  function renderCurrentQuestion() {
    renderStageVisibility();

    if (appMode === "exam") {
      if (examState.finished) {
        renderExamSummary();
        return;
      }
      renderExamToolbar();
    } else if (activeSequence.length === 0) {
      dom.questionCard.classList.add("hidden");
      dom.emptyStateCard.classList.remove("hidden");

      if (filters.mode === "wrong") {
        dom.emptyStateTitle.textContent = "Nincs javítandó (elrontott) kérdésed!";
        dom.emptyStateDesc.textContent =
          "Szuperül haladsz — nincs egyetlen hibás válaszod sem ebben a tartományban.";
      } else if (filters.mode === "starred") {
        dom.emptyStateTitle.textContent = "Még nem jelöltél meg kérdést csillaggal";
        dom.emptyStateDesc.textContent =
          "Gyakorlás közben a jobb felső ☆ Megjelölés gombbal (vagy az S billentyűvel) gyűjtheted ide a nehezebb kérdéseket.";
      } else if (filters.mode === "unanswered") {
        dom.emptyStateTitle.textContent = "Minden kérdést megválaszoltál ebben a szűrőben!";
        dom.emptyStateDesc.textContent =
          "Válts az Összes nézetre, vagy próbáld ki a 25 kérdéses Próbavizsgát!";
      } else {
        dom.emptyStateTitle.textContent = "Nincs találat a megadott szűrőkre";
        dom.emptyStateDesc.textContent =
          "Állítsd vissza a szűrőket, vagy írj be fent egy kérdésszámot az ugráshoz.";
      }
      return;
    } else {
      dom.emptyStateCard.classList.add("hidden");
      dom.questionCard.classList.remove("hidden");
    }

    const isExam = appMode === "exam";
    const { q, attempt } = getActiveQuestionAndAttempt();
    if (!q || !attempt) return;

    // Header badges
    if (isExam) {
      const examPos = examState.currentIndex + 1;
      const examTotal = examState.questionIds.length;
      dom.questionNumberBadge.textContent = `${examPos} / ${examTotal}`;
      dom.questionPositionText.textContent = `(Bank: #${q.id})`;
    } else {
      const posIdx = activeSequence.indexOf(q.id);
      dom.questionNumberBadge.textContent = `#${q.id}`;
      dom.questionPositionText.textContent =
        activeSequence.length === totalCount
          ? `${q.id} / ${totalCount}`
          : `${posIdx + 1} / ${activeSequence.length} (Össz: #${q.id})`;
    }
    dom.questionCategoryBadge.textContent = q.category;

    // Type badge
    const blindActive = isExam ? examState.blindMode : persisted.settings.blindMode;
    dom.questionTypeBadge.classList.remove("type-multi", "type-pair");
    if (q.effectiveType === "pair") {
      dom.questionTypeBadge.textContent = "Párosító feladat (4 pár)";
      dom.questionTypeBadge.classList.add("type-pair");
    } else if (blindActive) {
      dom.questionTypeBadge.textContent = "1 vagy több helyes válasz";
      dom.questionTypeBadge.classList.add("type-multi");
    } else if (q.effectiveType === "multi") {
      // In mock exam don't reveal the exact count (2 vs 3), only that multiple answers apply
      dom.questionTypeBadge.textContent = isExam
        ? "Több helyes válasz"
        : `Több helyes válasz (${q.correct.length} db)`;
      dom.questionTypeBadge.classList.add("type-multi");
    } else {
      dom.questionTypeBadge.textContent = "Egy helyes válasz";
    }

    // Star & Retry buttons
    const isStarred = Boolean(persisted.starred[q.id]);
    dom.starQuestionBtn.classList.toggle("starred", isStarred);
    dom.starIcon.textContent = isStarred ? "★" : "☆";
    dom.starLabel.textContent = isStarred ? "Megjelölve" : "Megjelölés";
    dom.retryQuestionBtn.classList.toggle("hidden", isExam || !attempt.checked);

    // Question prompt
    dom.questionText.innerHTML = formatQuestionTitle(q.question);

    // Interactive body
    if (q.effectiveType === "pair") {
      renderPairWorkspace(q, attempt);
    } else {
      renderChoiceOptions(q, attempt);
    }

    // Feedback banner (always hidden during active exam)
    renderFeedbackBanner(q, attempt);

    // Footer buttons
    dom.checkAnswerBtn.classList.remove("btn-finish-primary");
    if (isExam) {
      const isFirst = examState.currentIndex <= 0;
      const isLast = examState.currentIndex >= examState.questionIds.length - 1;
      dom.prevQuestionBtn.disabled = isFirst;
      dom.nextQuestionBtn.disabled = isLast;

      if (isLast) {
        dom.checkAnswerBtn.classList.add("btn-finish-primary");
        dom.checkAnswerBtn.innerHTML = `<span>✓ Vizsga befejezése és kiértékelés</span><kbd class="kbd-inline">↵</kbd>`;
      } else {
        dom.checkAnswerBtn.innerHTML = `<span>Következő kérdés →</span><kbd class="kbd-inline">↵</kbd>`;
      }
    } else {
      const posIdx = activeSequence.indexOf(q.id);
      const isLastInFilter = posIdx >= activeSequence.length - 1;
      const canFinishDynamicFilter =
        isLastInFilter &&
        attempt.checked &&
        (filters.mode === "wrong" || filters.mode === "unanswered");

      dom.prevQuestionBtn.disabled = posIdx <= 0;
      dom.nextQuestionBtn.disabled = isLastInFilter && !canFinishDynamicFilter;

      if (attempt.checked) {
        dom.checkAnswerBtn.innerHTML =
          isLastInFilter && !canFinishDynamicFilter
            ? `<span>Újrapróbálás</span><kbd class="kbd-inline">R</kbd>`
            : `<span>Következő kérdés →</span><kbd class="kbd-inline">↵</kbd>`;
      } else {
        dom.checkAnswerBtn.innerHTML = `<span>Ellenőrzés</span><kbd class="kbd-inline">↵</kbd>`;
      }
    }
  }

  function isMultiChoiceUI(q) {
    const blind = appMode === "exam" ? examState.blindMode : persisted.settings.blindMode;
    return q.effectiveType === "multi" || blind;
  }

  function renderChoiceOptions(q, attempt) {
    const isMultiUI = isMultiChoiceUI(q);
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
    const isMultiUI = isMultiChoiceUI(q);

    if (isMultiUI) {
      if (attempt.selected.has(origIdx)) {
        attempt.selected.delete(origIdx);
      } else {
        attempt.selected.add(origIdx);
      }
      renderChoiceOptions(q, attempt);
      if (appMode === "exam") {
        renderExamToolbar();
        renderNavigatorMap(false);
      }
    } else {
      attempt.selected.clear();
      attempt.selected.add(origIdx);
      // In Próbavizsga NEVER evaluate immediately; only select & update exam map
      if (appMode === "practice" && persisted.settings.instantCheck) {
        evaluatePracticeQuestion();
      } else {
        renderChoiceOptions(q, attempt);
        if (appMode === "exam") {
          renderExamToolbar();
          renderNavigatorMap(false);
        }
      }
    }
  }

  // 11. Interactive Pair Matching & Ordering Workspace
  function afterPairMutation(q, attempt) {
    renderPairWorkspace(q, attempt);
    if (appMode === "exam") {
      renderExamToolbar();
      renderNavigatorMap(false);
    }
  }

  function renderPairWorkspace(q, attempt) {
    const wrapper = document.createElement("div");
    wrapper.className = "pair-workspace";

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
        afterPairMutation(q, attempt);
      });

      toolbar.querySelector('[data-pair-action="clear"]').addEventListener("click", () => {
        attempt.slots = Array(q.pairs.length).fill(null);
        attempt.activeRow = 0;
        attempt.swapRow = null;
        afterPairMutation(q, attempt);
      });

      wrapper.appendChild(toolbar);
    }

    if (!attempt.checked) {
      if (attempt.activeRow < 0 || attempt.slots[attempt.activeRow] !== null) {
        attempt.activeRow = attempt.slots.indexOf(null);
      }
    }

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
        if (attempt.checked) {
          slotEl.innerHTML = `
            <div class="pair-placed-content">
              <span class="pair-slot-placeholder">Nem adtál meg párt</span>
              <span class="pair-expected-note">✓ Helyes pár: ${escapeHtml(leftItem.right)}</span>
            </div>
          `;
        } else {
          const placeholderText =
            attempt.activeRow === rowIdx
              ? "Válassz a lenti elemek közül vagy húzd ide..."
              : "Kattints ide a kijelöléshez...";
          slotEl.innerHTML = `<span class="pair-slot-placeholder">${escapeHtml(placeholderText)}</span>`;
        }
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
            afterPairMutation(q, attempt);
          });
        }
      }

      if (!attempt.checked) {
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
          afterPairMutation(q, attempt);
        });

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
          afterPairMutation(q, attempt);
        });
      }

      rowEl.appendChild(leftCard);
      rowEl.appendChild(connector);
      rowEl.appendChild(slotEl);
      rowsEl.appendChild(rowEl);
    });

    wrapper.appendChild(rowsEl);

    if (!attempt.checked) {
      const placedSet = new Set(attempt.slots.filter((v) => v !== null));
      const availableIndices = attempt.poolOrder.filter((pIdx) => !placedSet.has(pIdx));

      const poolWrap = document.createElement("div");
      poolWrap.className = "pair-pool-wrapper";
      poolWrap.innerHTML = `<div class="pair-pool-label">Választható párok (${availableIndices.length} maradt)</div>`;

      const poolEl = document.createElement("div");
      poolEl.className = "pair-pool";

      if (availableIndices.length === 0) {
        const doneHint =
          appMode === "exam"
            ? "✓ Minden elemet párosítottál! Léphetsz a következő kérdésre, vagy még átrendezheted a sorokat."
            : "✓ Minden elemet párosítottál! Ellenőrizheted a megoldást, vagy még átrendezheted a sorokat.";
        poolEl.innerHTML = `<span class="pair-pool-empty">${escapeHtml(doneHint)}</span>`;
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
          afterPairMutation(q, attempt);
        }
      });

      poolWrap.appendChild(poolEl);
      wrapper.appendChild(poolWrap);
    }

    dom.answerContainer.innerHTML = "";
    dom.answerContainer.appendChild(wrapper);
  }

  function swapPairRows(q, attempt, rowA, rowB) {
    if (rowA < 0 || rowB < 0 || rowA >= attempt.slots.length || rowB >= attempt.slots.length)
      return;
    const temp = attempt.slots[rowA];
    attempt.slots[rowA] = attempt.slots[rowB];
    attempt.slots[rowB] = temp;
    attempt.swapRow = null;
    attempt.activeRow = attempt.slots.indexOf(null);
    afterPairMutation(q, attempt);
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
    afterPairMutation(q, attempt);
  }

  // 12. Practice Feedback Banner
  function renderFeedbackBanner(q, attempt) {
    if (appMode === "exam" || !attempt.checked) {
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

  // 13. Próbavizsga Summary & Detailed Review Rendering
  function renderExamSummary() {
    const total = examState.questionIds.length;
    let correctCount = 0;
    let wrongCount = 0;
    let skippedCount = 0;

    examState.questionIds.forEach((qid) => {
      const att = examState.attempts.get(qid);
      if (!att) {
        skippedCount++;
      } else if (att.isCorrect) {
        correctCount++;
      } else if (att.wasSkipped) {
        skippedCount++;
      } else {
        wrongCount++;
      }
    });

    const notCorrectTotal = total - correctCount;
    const pct = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    dom.examScorePercent.textContent = `${pct}%`;
    dom.examScoreRing.classList.remove("grade-great", "grade-mid", "grade-low");
    if (pct >= 80) dom.examScoreRing.classList.add("grade-great");
    else if (pct >= 50) dom.examScoreRing.classList.add("grade-mid");
    else dom.examScoreRing.classList.add("grade-low");

    dom.examHeroTitle.textContent = `${correctCount} / ${total} helyes válasz`;
    if (pct === 100) {
      dom.examHeroSubtitle.textContent = "Hibátlan teljesítmény! Készen állsz a kvízre!";
    } else if (pct >= 80) {
      dom.examHeroSubtitle.textContent =
        "Nagyon szép eredmény! Nézd át lent a néhány hibás kérdést a biztos 100%-hoz.";
    } else if (pct >= 50) {
      dom.examHeroSubtitle.textContent =
        "Jó alapok! Érdemes megcsillagozni és begyakorolni a lent pirossal jelölt kérdéseket.";
    } else {
      dom.examHeroSubtitle.textContent =
        "Semmi gond, pont ezért jó a próbavizsga! Nézd végig lent a helyes megoldásokat.";
    }

    dom.examSumCorrect.textContent = String(correctCount);
    dom.examSumWrong.textContent = String(wrongCount);
    dom.examSumSkipped.textContent = String(skippedCount);
    dom.examSumTime.textContent = formatDuration(examState.elapsedSeconds);

    dom.starWrongExamBtn.classList.toggle("hidden", notCorrectTotal === 0);

    dom.examReviewFilterChips.forEach((chip) => {
      const f = chip.dataset.examfilter;
      if (f === "all") chip.textContent = `Összes (${total})`;
      else if (f === "wrong") chip.textContent = `Hibás / Üres (${notCorrectTotal})`;
      else if (f === "correct") chip.textContent = `Helyes (${correctCount})`;
      chip.classList.toggle("active", f === examState.reviewFilter);
    });

    // Build detailed question-by-question review cards
    dom.examReviewList.innerHTML = "";

    examState.questionIds.forEach((qid, idx) => {
      const q = questionById.get(qid);
      const attempt = examState.attempts.get(qid);
      if (!q || !attempt) return;

      if (examState.reviewFilter === "wrong" && attempt.isCorrect) return;
      if (examState.reviewFilter === "correct" && !attempt.isCorrect) return;

      const card = document.createElement("article");
      card.id = `exam-review-card-${idx + 1}`;
      card.className = `review-card ${attempt.isCorrect ? "review-correct" : "review-wrong"}`;

      let statusLabel = "✓ Helyes";
      if (!attempt.isCorrect) {
        if (attempt.wasSkipped) {
          statusLabel = "✕ Üresen hagyott";
        } else if (q.effectiveType === "pair") {
          statusLabel = `✕ Hibás (${attempt.correctCount} / ${q.pairs.length} jó pár)`;
        } else {
          statusLabel = "✕ Hibás";
        }
      }

      const topEl = document.createElement("div");
      topEl.className = "review-card-top";
      topEl.innerHTML = `
        <div class="question-meta">
          <span class="q-number-badge">${idx + 1}. kérdés</span>
          <span class="q-position-text">(Bank: #${q.id})</span>
          <span class="q-category-badge">${escapeHtml(q.category)}</span>
        </div>
        <span class="review-status-pill ${attempt.isCorrect ? "good" : "bad"}">${escapeHtml(statusLabel)}</span>
      `;

      const titleEl = document.createElement("h3");
      titleEl.className = "review-question-title";
      titleEl.innerHTML = formatQuestionTitle(q.question);

      card.appendChild(topEl);
      card.appendChild(titleEl);

      if (q.effectiveType === "pair") {
        const rowsEl = document.createElement("div");
        rowsEl.className = "pair-rows";

        attempt.leftOrder.forEach((leftPairIdx, rowIdx) => {
          const leftItem = q.pairs[leftPairIdx];
          const placedPairIdx = attempt.slots[rowIdx];
          const isFilled = placedPairIdx !== null;
          const placedText = isFilled ? q.pairs[placedPairIdx].right : "";
          const isRowCorrect = isFilled && placedText === leftItem.right;

          const rowEl = document.createElement("div");
          rowEl.className = `pair-row ${isRowCorrect ? "checked-correct" : "checked-wrong"}`;
          rowEl.innerHTML = `
            <div class="pair-left-card">
              <span class="pair-row-num">${rowIdx + 1}</span>
              <span>${escapeHtml(leftItem.left)}</span>
            </div>
            <div class="pair-connector">${isRowCorrect ? "✓" : "✕"}</div>
            <div class="pair-slot locked ${isFilled ? "filled" : ""}">
              <div class="pair-placed-content">
                ${
                  isFilled
                    ? `<span class="pair-placed-text">${escapeHtml(placedText)}</span>`
                    : `<span class="pair-slot-placeholder">Nem adtál meg párt</span>`
                }
                ${
                  isRowCorrect
                    ? ""
                    : `<span class="pair-expected-note">✓ Helyes pár: ${escapeHtml(leftItem.right)}</span>`
                }
              </div>
            </div>
          `;
          rowsEl.appendChild(rowEl);
        });

        card.appendChild(rowsEl);
      } else {
        const isMulti = q.effectiveType === "multi";
        const correctSet = new Set(q.correct);
        const listEl = document.createElement("div");
        listEl.className = "options-list";

        attempt.optionOrder.forEach((origIdx) => {
          const optionText = q.options[origIdx];
          const isSelected = attempt.selected.has(origIdx);
          const isCorrectOpt = correctSet.has(origIdx);

          const optDiv = document.createElement("div");
          optDiv.className = "option-card checked locked";

          let indicatorSymbol = "";
          let statusTagHtml = "";

          if (isCorrectOpt && isSelected) {
            optDiv.classList.add("is-correct-selected");
            indicatorSymbol = "✓";
            statusTagHtml = `<span class="option-status-tag tag-correct">✓ Helyes választás</span>`;
          } else if (isCorrectOpt && !isSelected) {
            optDiv.classList.add("is-correct-missed");
            indicatorSymbol = "✓";
            statusTagHtml = `<span class="option-status-tag tag-missed">! Helyes válasz (kimaradt)</span>`;
          } else if (!isCorrectOpt && isSelected) {
            optDiv.classList.add("is-wrong-selected");
            indicatorSymbol = "✕";
            statusTagHtml = `<span class="option-status-tag tag-wrong">✕ Hibás választás</span>`;
          } else {
            optDiv.classList.add("is-neutral");
          }

          optDiv.innerHTML = `
            <span class="option-indicator ${isMulti ? "checkbox" : "radio"}">${indicatorSymbol}</span>
            <span class="option-body">
              <span class="option-text">${escapeHtml(optionText)}</span>
              ${statusTagHtml}
            </span>
          `;
          listEl.appendChild(optDiv);
        });

        card.appendChild(listEl);
      }

      dom.examReviewList.appendChild(card);
    });
  }

  // 14. Right Sidebar: Interactive Question Map (1–160 in Practice, 1–25 in Exam)
  function renderNavigatorMap(scrollMapToCurrent = false) {
    const container = dom.questionGridContainer;
    container.innerHTML = "";

    if (appMode === "exam") {
      const examTotal = examState.questionIds.length;
      dom.navigatorTitle.textContent = `Vizsgatérkép (1–${examTotal})`;
      dom.navigatorTools.classList.add("hidden");

      if (examState.finished) {
        let correctCount = 0;
        examState.questionIds.forEach((qid) => {
          const att = examState.attempts.get(qid);
          if (att && att.isCorrect) correctCount++;
        });
        dom.navigatorSummaryText.textContent = `${correctCount} / ${examTotal} helyes • Kattints egy számra a részletekért`;
        dom.mapLegend.innerHTML = `
          <span class="legend-item"><i class="legend-swatch correct"></i> Helyes</span>
          <span class="legend-item"><i class="legend-swatch wrong"></i> Hibás / Üres</span>
          <span class="legend-item"><i class="legend-swatch pair"></i> Párosítós</span>
        `;
      } else {
        const answered = countExamAnswered();
        dom.navigatorSummaryText.textContent = `${answered} / ${examTotal} megválaszolva • Nem értékel ki a végéig`;
        dom.mapLegend.innerHTML = `
          <span class="legend-item"><i class="legend-swatch current"></i> Aktuális</span>
          <span class="legend-item"><i class="legend-swatch answered"></i> Megválaszolt</span>
          <span class="legend-item"><i class="legend-swatch pair"></i> Párosítós</span>
        `;
      }

      const gridEl = document.createElement("div");
      gridEl.className = "num-grid";

      examState.questionIds.forEach((qid, idx) => {
        const q = questionById.get(qid);
        const att = examState.attempts.get(qid);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "q-tile";
        btn.dataset.examidx = String(idx);
        btn.textContent = String(idx + 1);

        if (q && q.effectiveType === "pair") btn.classList.add("is-pair");

        if (examState.finished) {
          btn.classList.add(att && att.isCorrect ? "is-correct" : "is-wrong");
        } else {
          if (isAttemptAnswered(q, att)) btn.classList.add("is-answered");
          if (idx === examState.currentIndex) btn.classList.add("is-current");
        }

        if (persisted.starred[qid]) {
          const dot = document.createElement("span");
          dot.className = "q-tile-star";
          btn.appendChild(dot);
        }

        btn.title = `${idx + 1}. vizsgakérdés (Bank: #${qid} • ${q ? q.category : ""})`;
        btn.addEventListener("click", () => {
          jumpToQuestionId(idx + 1, { closeDrawer: true });
        });

        gridEl.appendChild(btn);
      });

      container.appendChild(gridEl);
      return;
    }

    // Practice Mode (1–160)
    dom.navigatorTitle.textContent = "Kérdéstérkép";
    dom.navigatorTools.classList.remove("hidden");
    dom.mapLegend.innerHTML = `
      <span class="legend-item"><i class="legend-swatch current"></i> Aktuális</span>
      <span class="legend-item"><i class="legend-swatch correct"></i> Helyes</span>
      <span class="legend-item"><i class="legend-swatch wrong"></i> Hibás</span>
      <span class="legend-item"><i class="legend-swatch pair"></i> Párosítós</span>
    `;

    const activeSet = new Set(activeSequence);
    const doneCount = Object.values(persisted.results).filter((r) => r === "correct").length;
    dom.navigatorSummaryText.textContent = `${doneCount} / ${totalCount} kérdés kész • Kattints a számra az ugráshoz`;

    dom.mapTabs.forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.mapview === persisted.settings.mapView);
    });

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
          gridEl.appendChild(createPracticeQuestionTile(q, activeSet));
        });

        groupEl.appendChild(headerEl);
        groupEl.appendChild(gridEl);
        container.appendChild(groupEl);
      });
    } else {
      const gridEl = document.createElement("div");
      gridEl.className = "num-grid";
      allQuestions.forEach((q) => {
        gridEl.appendChild(createPracticeQuestionTile(q, activeSet));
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

  function createPracticeQuestionTile(q, activeSet) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "q-tile";
    btn.dataset.qid = String(q.id);
    btn.textContent = String(q.id);

    const status = persisted.results[q.id];
    if (q.effectiveType === "pair") btn.classList.add("is-pair");
    if (status === "correct") btn.classList.add("is-correct");
    else if (status === "wrong") btn.classList.add("is-wrong");

    if (!activeSet.has(q.id)) btn.classList.add("is-dimmed");
    if (q.id === persisted.currentId) btn.classList.add("is-current");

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

  function renderAll(opts = {}) {
    populateCategoryOptions();
    renderStats();
    renderCurrentQuestion();
    renderNavigatorMap(Boolean(opts.scrollMapToCurrent));
  }

  // 15. Mobile Drawer Controls
  function openMobileDrawer() {
    dom.navigatorDrawer.classList.add("open");
    dom.drawerBackdrop.classList.remove("hidden");
  }

  function closeMobileDrawer() {
    dom.navigatorDrawer.classList.remove("open");
    dom.drawerBackdrop.classList.add("hidden");
  }

  // 16. Event Listeners & Keyboard Shortcuts
  function bindEvents() {
    // Mode Switcher Tabs
    dom.tabPracticeBtn.addEventListener("click", () => setAppMode("practice"));
    dom.tabExamBtn.addEventListener("click", () => setAppMode("exam"));

    // Próbavizsga Toolbar & Summary Actions
    dom.newExamBtn.addEventListener("click", () => startNewExam(true));
    dom.restartExamSummaryBtn.addEventListener("click", () => startNewExam(true));
    dom.finishExamTopBtn.addEventListener("click", requestFinishExam);

    dom.examBlindToggle.addEventListener("change", () => {
      examState.blindMode = dom.examBlindToggle.checked;
      renderCurrentQuestion();
    });

    dom.cancelExamSubmitBtn.addEventListener("click", () => {
      dom.examSubmitModal.classList.add("hidden");
    });
    dom.examSubmitModal.addEventListener("click", (e) => {
      if (e.target === dom.examSubmitModal) dom.examSubmitModal.classList.add("hidden");
    });
    dom.confirmExamSubmitBtn.addEventListener("click", finalizeExamEvaluation);

    dom.examReviewFilterChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        examState.reviewFilter = chip.dataset.examfilter;
        renderExamSummary();
      });
    });

    dom.starWrongExamBtn.addEventListener("click", () => {
      let added = 0;
      examState.questionIds.forEach((qid) => {
        const att = examState.attempts.get(qid);
        if (!att || !att.isCorrect) {
          if (!persisted.starred[qid]) added++;
          persisted.starred[qid] = true;
        }
      });
      savePersisted();
      renderStats();
      renderNavigatorMap(false);
      showToast(
        added > 0
          ? `★ ${added} hibás kérdés megjelölve gyakorláshoz!`
          : "Minden hibás kérdésed már meg van jelölve csillaggal!"
      );
    });

    dom.backToPracticeBtn.addEventListener("click", () => {
      setAppMode("practice");
    });

    // Header & Sidebar Exact Number Jump Forms
    dom.headerJumpForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = dom.headerJumpInput.value.trim();
      if (jumpToQuestionId(val, { showJumpToast: appMode === "practice" })) {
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

    // Practice Filters
    dom.categorySelect.addEventListener("change", () => {
      filters.category = dom.categorySelect.value;
      rebuildActiveSequence(false);
      renderAll({ scrollMapToCurrent: true });
    });

    dom.filterChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        filters.mode = chip.dataset.filter;
        dom.filterChips.forEach((c) => c.classList.toggle("active", c === chip));
        rebuildActiveSequence(false);
        renderAll({ scrollMapToCurrent: true });
      });
    });

    function applyRangeFromInputs() {
      let start = parseInt(dom.rangeStartInput.value, 10);
      let end = parseInt(dom.rangeEndInput.value, 10);
      if (!Number.isFinite(start)) start = 1;
      if (!Number.isFinite(end)) end = totalCount;
      start = Math.max(1, Math.min(totalCount, start));
      end = Math.max(1, Math.min(totalCount, end));
      if (start > end) [start, end] = [end, start];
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

    // Study Toggles (Practice Mode)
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
      for (const [qid, att] of sessionAttempts.entries()) {
        if (!att.checked) {
          const q = questionById.get(qid);
          if (q) sessionAttempts.set(qid, createFreshAttempt(q, false));
        }
      }
      if (appMode === "practice") renderCurrentQuestion();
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
      if (appMode === "practice") renderCurrentQuestion();
      showToast(
        persisted.settings.blindMode
          ? "Vizsga mód: nem látszik előre a helyes válaszok száma"
          : "Gyakorló mód: látszik a kérdések típusa"
      );
    });

    // Question Card Actions
    dom.starQuestionBtn.addEventListener("click", toggleStarCurrent);
    dom.retryQuestionBtn.addEventListener("click", () => {
      resetAttemptForPracticeQuestion(persisted.currentId);
    });

    dom.prevQuestionBtn.addEventListener("click", () => goRelative(-1));
    dom.nextQuestionBtn.addEventListener("click", () => goRelative(1));

    dom.checkAnswerBtn.addEventListener("click", () => {
      if (appMode === "exam") {
        if (examState.finished) return;
        const isLast = examState.currentIndex >= examState.questionIds.length - 1;
        if (isLast) {
          requestFinishExam();
        } else {
          goRelative(1);
        }
        return;
      }

      const { q, attempt } = getActiveQuestionAndAttempt();
      if (!q || !attempt) return;
      if (attempt.checked) {
        const posIdx = activeSequence.indexOf(q.id);
        const isLast = posIdx >= activeSequence.length - 1;
        const canFinishDynamic =
          isLast && (filters.mode === "wrong" || filters.mode === "unanswered");
        if (isLast && !canFinishDynamic) {
          resetAttemptForPracticeQuestion(q.id);
        } else {
          goRelative(1);
        }
      } else {
        evaluatePracticeQuestion();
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
      showToast("Gyakorlási haladás törölve");
    });

    // Browser URL Hash Support (#q=20)
    window.addEventListener("hashchange", () => {
      if (appMode !== "practice") return;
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
        if (!dom.examSubmitModal.classList.contains("hidden")) {
          dom.examSubmitModal.classList.add("hidden");
          return;
        }
        closeMobileDrawer();
        if (isTyping) e.target.blur();
        return;
      }

      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        !dom.confirmModal.classList.contains("hidden") ||
        !dom.examSubmitModal.classList.contains("hidden")
      ) {
        return;
      }

      const key = e.key;

      if (key === "g" || key === "G" || key === "/") {
        e.preventDefault();
        dom.headerJumpInput.focus();
        dom.headerJumpInput.select();
        return;
      }

      if (appMode === "exam" && examState.finished) return;
      if (appMode === "practice" && activeSequence.length === 0) return;

      const { q, attempt } = getActiveQuestionAndAttempt();
      if (!q || !attempt) return;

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

      if (key === "s" || key === "S") {
        e.preventDefault();
        toggleStarCurrent();
        return;
      }

      if ((key === "r" || key === "R") && appMode === "practice") {
        e.preventDefault();
        resetAttemptForPracticeQuestion(q.id);
        return;
      }

      if (key === "Enter") {
        e.preventDefault();
        dom.checkAnswerBtn.click();
        return;
      }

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
    const { q } = getActiveQuestionAndAttempt();
    if (!q) return;
    const id = q.id;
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

  // 17. Boot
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

(() => {
  "use strict";

  const DATA = window.QUIZ_DATA;
  if (!DATA) {
    document.body.innerHTML = "<p style='padding:2rem'>Không tải được quizData.js.</p>";
    return;
  }

  const STORAGE_KEYS = {
    theme: "lsd_quiz_theme",
    bestScores: "lsd_quiz_best_scores_v1",
    wrongBank: "lsd_quiz_wrong_bank_v1",
    masteredFc: "lsd_quiz_mastered_fc_v1"
  };

  const LETTERS = ["A", "B", "C", "D"];

  // ==================== STATE ====================
  const state = {
    view: "home", // home | quiz | result | flashcards
    bestScores: loadJSON(STORAGE_KEYS.bestScores, {}),
    wrongBank: loadJSON(STORAGE_KEYS.wrongBank, {}), // key -> question snapshot
    masteredFc: new Set(loadJSON(STORAGE_KEYS.masteredFc, [])),
    mixConfig: {
      selectedIds: new Set(DATA.sections.map((s) => s.id)),
      count: 40,
      mode: "practice", // practice | exam
      dedupe: true,
      shuffleQ: true,
      shuffleOpts: true
    },
    quiz: null, // active quiz session
    reviewFilter: "all",
    fc: {
      items: DATA.flashcards.items.map((it, idx) => ({ ...it, _id: idx })),
      filtered: [],
      index: 0,
      revealed: false,
      filter: "all",
      query: ""
    }
  };

  let timerInterval = null;

  // ==================== HELPERS ====================
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore storage quota errors
    }
  }

  function normalizeText(str) {
    return (str || "")
      .toLowerCase()
      .normalize("NFC")
      .replace(/[.,;:?!"""''()–—\-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatTime(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getQuestionKey(q) {
    return normalizeText(q.question).slice(0, 120);
  }

  function buildPoolFromSections(sectionIds, dedupe) {
    const seen = new Set();
    const pool = [];
    for (const sec of DATA.sections) {
      if (!sectionIds.has(sec.id)) continue;
      for (const q of sec.questions) {
        const key = getQuestionKey(q);
        if (dedupe && seen.has(key)) continue;
        seen.add(key);
        pool.push({
          ...q,
          sectionId: sec.id,
          sectionShort: sec.shortTitle,
          _key: key
        });
      }
    }
    return pool;
  }

  function prepareQuestions(rawList, shuffleQ, shuffleOpts) {
    let list = rawList.map((q) => ({
      ...q,
      options: q.options.slice()
    }));
    if (shuffleQ) {
      list = shuffleArray(list);
    }
    if (shuffleOpts) {
      list = list.map((q) => {
        const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.answer }));
        const mixed = shuffleArray(indexed);
        return {
          ...q,
          options: mixed.map((x) => x.text),
          answer: mixed.findIndex((x) => x.isCorrect)
        };
      });
    }
    return list;
  }

  // ==================== THEME ====================
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEYS.theme, theme);
    const sun = document.getElementById("iconSun");
    const moon = document.getElementById("iconMoon");
    if (sun && moon) {
      sun.hidden = theme === "dark";
      moon.hidden = theme !== "dark";
    }
  }

  // ==================== ROUTING ====================
  function showView(viewName) {
    state.view = viewName;
    document.getElementById("viewHome").hidden = viewName !== "home";
    document.getElementById("viewQuiz").hidden = viewName !== "quiz";
    document.getElementById("viewResult").hidden = viewName !== "result";
    document.getElementById("viewFlashcards").hidden = viewName !== "flashcards";
    if (viewName !== "quiz") stopTimer();
    if (viewName === "home") renderHome();
    if (viewName === "flashcards") renderFlashcards();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // ==================== HOME VIEW ====================
  function renderHome() {
    const allIds = new Set(DATA.sections.map((s) => s.id));
    const totalMcq = DATA.sections.reduce((acc, s) => acc + s.questions.length, 0);
    const uniqueMcq = buildPoolFromSections(allIds, true).length;
    const wrongCount = Object.keys(state.wrongBank).length;

    document.getElementById("statTotalMcq").textContent = totalMcq;
    document.getElementById("statUniqueMcq").textContent = uniqueMcq;
    document.getElementById("statFlashcards").textContent = DATA.flashcards.items.length;
    document.getElementById("statWrongCount").textContent = wrongCount;

    const wrongBanner = document.getElementById("wrongBankBanner");
    wrongBanner.hidden = wrongCount === 0;
    document.getElementById("wrongBannerCount").textContent = wrongCount;

    // Render 4 sections
    const grid = document.getElementById("sectionsGrid");
    grid.innerHTML = DATA.sections
      .map((sec, idx) => {
        const best = state.bestScores[sec.id];
        const bestBadge = best
          ? `<span class="badge badge-success">Cao nhất: ${best.score10}/10 (${best.correct}/${best.total})</span>`
          : `<span class="badge badge-neutral">Chưa làm</span>`;

        return `
          <article class="section-card">
            <div>
              <div class="section-card-top">
                <span class="badge badge-primary">Section ${idx + 1} • ${escapeHtml(sec.badge)}</span>
                ${bestBadge}
              </div>
              <h3>${escapeHtml(sec.title)}</h3>
              <p>${escapeHtml(sec.description)}</p>
              <div class="section-source">File: ${escapeHtml(sec.sourceFile)}</div>
            </div>
            <div class="section-actions">
              <button type="button" class="btn-primary btn-sm" data-start-section="${sec.id}" data-mode="practice">
                Luyện tập
              </button>
              <button type="button" class="btn-secondary btn-sm" data-start-section="${sec.id}" data-mode="exam">
                Thi thử
              </button>
            </div>
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-start-section]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secId = btn.getAttribute("data-start-section");
        const mode = btn.getAttribute("data-mode");
        startSectionQuiz(secId, mode);
      });
    });

    // Render Mix Sources checkboxes
    const mixList = document.getElementById("mixSourcesList");
    mixList.innerHTML = DATA.sections
      .map((sec, idx) => {
        const checked = state.mixConfig.selectedIds.has(sec.id) ? "checked" : "";
        return `
          <label class="source-check">
            <span class="source-check-left">
              <input type="checkbox" data-mix-sec="${sec.id}" ${checked} />
              <span>Section ${idx + 1}: ${escapeHtml(sec.shortTitle)}</span>
            </span>
            <span class="badge badge-neutral">${sec.questions.length} câu</span>
          </label>
        `;
      })
      .join("");

    mixList.querySelectorAll("[data-mix-sec]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-mix-sec");
        if (cb.checked) state.mixConfig.selectedIds.add(id);
        else state.mixConfig.selectedIds.delete(id);
        updateMixAvailableCount();
      });
    });

    updateMixAvailableCount();
  }

  function updateMixAvailableCount() {
    const pool = buildPoolFromSections(state.mixConfig.selectedIds, state.mixConfig.dedupe);
    document.getElementById("mixAvailableCount").textContent = pool.length;
    const btn = document.getElementById("btnStartMixed");
    btn.disabled = pool.length === 0;
  }

  // ==================== START QUIZ ====================
  function startSectionQuiz(sectionId, mode) {
    const sec = DATA.sections.find((s) => s.id === sectionId);
    if (!sec) return;
    const pool = sec.questions.map((q) => ({
      ...q,
      sectionId: sec.id,
      sectionShort: sec.shortTitle,
      _key: getQuestionKey(q)
    }));

    const questions = prepareQuestions(pool, mode === "exam", mode === "exam");
    launchQuiz({
      id: sec.id,
      title: sec.title,
      mode,
      isMixed: false,
      questions,
      timeLimitSec: mode === "exam" ? Math.max(20, Math.round(questions.length * 1.25)) * 60 : 0,
      restartFn: () => startSectionQuiz(sectionId, mode)
    });
  }

  function startMixedQuiz() {
    const { selectedIds, count, mode, dedupe, shuffleQ, shuffleOpts } = state.mixConfig;
    const pool = buildPoolFromSections(selectedIds, dedupe);
    if (pool.length === 0) return;
    const prepared = prepareQuestions(pool, shuffleQ, shuffleOpts);
    const sliced = prepared.slice(0, Math.min(count, prepared.length));

    launchQuiz({
      id: "mixed-final",
      title: `Đề Trộn Tổng Hợp (${sliced.length} câu)`,
      mode,
      isMixed: true,
      questions: sliced,
      timeLimitSec: mode === "exam" ? 50 * 60 : 0,
      restartFn: () => startMixedQuiz()
    });
  }

  function startWrongBankQuiz() {
    const list = Object.values(state.wrongBank);
    if (list.length === 0) return;
    const questions = prepareQuestions(list, true, true);
    launchQuiz({
      id: "wrong-bank",
      title: `Ôn lại câu làm sai (${questions.length} câu)`,
      mode: "practice",
      isMixed: true,
      questions,
      timeLimitSec: 0,
      restartFn: () => startWrongBankQuiz()
    });
  }

  function launchQuiz(config) {
    state.quiz = {
      ...config,
      index: 0,
      answers: new Array(config.questions.length).fill(null),
      flagged: new Set(),
      elapsedSec: 0,
      submitted: false
    };
    showView("quiz");
    renderQuizView();
    startTimer();
  }

  // ==================== TIMER ====================
  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    timerInterval = setInterval(() => {
      if (!state.quiz || state.quiz.submitted) {
        stopTimer();
        return;
      }
      state.quiz.elapsedSec += 1;
      updateTimerDisplay();
      if (state.quiz.mode === "exam" && state.quiz.timeLimitSec > 0) {
        const remaining = state.quiz.timeLimitSec - state.quiz.elapsedSec;
        if (remaining <= 0) {
          submitQuiz(true);
        }
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    if (!state.quiz) return;
    const pill = document.getElementById("quizTimer");
    const txt = document.getElementById("quizTimerText");
    if (state.quiz.mode === "exam" && state.quiz.timeLimitSec > 0) {
      const rem = Math.max(0, state.quiz.timeLimitSec - state.quiz.elapsedSec);
      txt.textContent = formatTime(rem);
      pill.classList.toggle("is-low", rem <= 300);
    } else {
      txt.textContent = formatTime(state.quiz.elapsedSec);
      pill.classList.remove("is-low");
    }
  }

  // ==================== QUIZ RENDER ====================
  function renderQuizView() {
    const quiz = state.quiz;
    if (!quiz) return;

    const q = quiz.questions[quiz.index];
    const total = quiz.questions.length;
    const chosen = quiz.answers[quiz.index];
    const answeredCount = quiz.answers.filter((a) => a !== null).length;

    document.getElementById("quizTitle").textContent = quiz.title;
    document.getElementById("quizMeta").textContent =
      quiz.mode === "exam"
        ? "Chế độ Thi thử • Chấm điểm sau khi nộp bài"
        : "Chế độ Luyện tập • Hiện đáp án ngay sau khi chọn";

    document.getElementById("quizProgressBar").style.width = `${(answeredCount / total) * 100}%`;
    document.getElementById("qCounter").textContent = `Câu ${quiz.index + 1} / ${total}`;
    document.getElementById("qSourceBadge").textContent = `${q.sectionShort} • Câu gốc #${q.num}`;

    const flagBtn = document.getElementById("btnFlagQuestion");
    const isFlagged = quiz.flagged.has(quiz.index);
    flagBtn.setAttribute("aria-pressed", String(isFlagged));
    flagBtn.querySelector("span").textContent = isFlagged ? "Đã đánh dấu" : "Đánh dấu";

    document.getElementById("qText").textContent = q.question;

    const optsEl = document.getElementById("optionsList");
    const lockOptions = quiz.mode === "practice" && chosen !== null;

    optsEl.innerHTML = q.options
      .map((optText, idx) => {
        let cls = "option-btn";
        if (quiz.mode === "practice" && chosen !== null) {
          if (idx === q.answer) cls += " is-correct";
          else if (idx === chosen) cls += " is-wrong";
        } else if (chosen === idx) {
          cls += " is-selected";
        }
        return `
          <button type="button" class="${cls}" data-opt-idx="${idx}" ${lockOptions ? "disabled" : ""}>
            <span class="option-key">${LETTERS[idx]}</span>
            <span>${escapeHtml(optText)}</span>
          </button>
        `;
      })
      .join("");

    optsEl.querySelectorAll("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectOption(Number(btn.getAttribute("data-opt-idx")));
      });
    });

    const fb = document.getElementById("feedbackBox");
    if (quiz.mode === "practice" && chosen !== null) {
      fb.hidden = false;
      if (chosen === q.answer) {
        fb.className = "feedback-box is-correct";
        fb.textContent = `Chính xác! Đáp án đúng là ${LETTERS[q.answer]}.`;
      } else {
        fb.className = "feedback-box is-wrong";
        fb.textContent = `Chưa chính xác. Đáp án đúng là ${LETTERS[q.answer]}: ${q.options[q.answer]}`;
      }
    } else {
      fb.hidden = true;
    }

    document.getElementById("btnPrevQ").disabled = quiz.index === 0;
    const nextBtn = document.getElementById("btnNextQ");
    nextBtn.querySelector("span").textContent = quiz.index === total - 1 ? "Hoàn tất" : "Câu tiếp";

    // Sidebar grid
    document.getElementById("sidebarAnswered").textContent = `${answeredCount} / ${total} đã chọn`;
    const gridEl = document.getElementById("questionGrid");
    gridEl.innerHTML = quiz.questions
      .map((item, idx) => {
        let cls = "q-tile";
        if (idx === quiz.index) cls += " is-current";
        const ans = quiz.answers[idx];
        if (ans !== null) {
          if (quiz.mode === "practice") {
            cls += ans === item.answer ? " is-correct" : " is-wrong";
          } else {
            cls += " is-answered";
          }
        }
        if (quiz.flagged.has(idx)) cls += " is-flagged";
        return `<button type="button" class="${cls}" data-jump-idx="${idx}" aria-label="Đến câu ${idx + 1}">${idx + 1}</button>`;
      })
      .join("");

    gridEl.querySelectorAll("[data-jump-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        quiz.index = Number(btn.getAttribute("data-jump-idx"));
        renderQuizView();
      });
    });
  }

  function selectOption(optIdx) {
    const quiz = state.quiz;
    if (!quiz || quiz.submitted) return;
    if (quiz.mode === "practice" && quiz.answers[quiz.index] !== null) return;

    quiz.answers[quiz.index] = optIdx;
    const q = quiz.questions[quiz.index];

    if (quiz.mode === "practice") {
      if (optIdx === q.answer) {
        if (state.wrongBank[q._key]) {
          delete state.wrongBank[q._key];
          saveJSON(STORAGE_KEYS.wrongBank, state.wrongBank);
        }
      } else {
        state.wrongBank[q._key] = {
          num: q.num,
          question: q.question,
          options: q.options,
          answer: q.answer,
          sectionId: q.sectionId,
          sectionShort: q.sectionShort,
          _key: q._key
        };
        saveJSON(STORAGE_KEYS.wrongBank, state.wrongBank);
      }
    }

    renderQuizView();
  }

  function submitQuiz(autoTimeout = false) {
    const quiz = state.quiz;
    if (!quiz || quiz.submitted) return;

    const unanswered = quiz.answers.filter((a) => a === null).length;
    if (!autoTimeout && unanswered > 0) {
      const ok = window.confirm(`Bạn còn ${unanswered} câu chưa chọn đáp án. Bạn vẫn muốn nộp bài chứ?`);
      if (!ok) return;
    }

    quiz.submitted = true;
    stopTimer();

    let correct = 0;
    let wrong = 0;
    let skipped = 0;

    quiz.questions.forEach((q, idx) => {
      const ans = quiz.answers[idx];
      if (ans === null) {
        skipped += 1;
      } else if (ans === q.answer) {
        correct += 1;
        if (state.wrongBank[q._key]) {
          delete state.wrongBank[q._key];
        }
      } else {
        wrong += 1;
        state.wrongBank[q._key] = {
          num: q.num,
          question: q.question,
          options: q.options,
          answer: q.answer,
          sectionId: q.sectionId,
          sectionShort: q.sectionShort,
          _key: q._key
        };
      }
    });

    saveJSON(STORAGE_KEYS.wrongBank, state.wrongBank);

    const total = quiz.questions.length;
    const score10 = ((correct / total) * 10).toFixed(2).replace(/\.00$/, "");

    if (!quiz.isMixed && quiz.id) {
      const prev = state.bestScores[quiz.id];
      if (!prev || Number(score10) >= Number(prev.score10)) {
        state.bestScores[quiz.id] = { score10, correct, total };
        saveJSON(STORAGE_KEYS.bestScores, state.bestScores);
      }
    }

    quiz.result = { correct, wrong, skipped, total, score10 };
    state.reviewFilter = "all";
    showView("result");
    renderResultView();
  }

  // ==================== RESULT VIEW ====================
  function renderResultView() {
    const quiz = state.quiz;
    if (!quiz || !quiz.result) return;
    const { correct, wrong, skipped, total, score10 } = quiz.result;

    document.getElementById("resScore10").textContent = score10;
    document.getElementById("resTitle").textContent = quiz.title;
    document.getElementById("resModeBadge").textContent =
      quiz.mode === "exam" ? "Kết quả Thi thử" : "Hoàn thành Luyện tập";
    document.getElementById("resCorrect").textContent = `${correct}/${total}`;
    document.getElementById("resWrong").textContent = wrong;
    document.getElementById("resSkipped").textContent = skipped;
    document.getElementById("resTime").textContent = formatTime(quiz.elapsedSec);

    const wrongIndices = [];
    quiz.questions.forEach((q, idx) => {
      if (quiz.answers[idx] !== q.answer) wrongIndices.push(idx);
    });

    const retryWrongBtn = document.getElementById("btnRetryWrongSession");
    retryWrongBtn.hidden = wrongIndices.length === 0;
    retryWrongBtn.textContent = `Làm lại ${wrongIndices.length} câu chưa đúng`;

    // Breakdown by section (if mixed or > 1 section)
    const bySection = {};
    quiz.questions.forEach((q, idx) => {
      if (!bySection[q.sectionShort]) bySection[q.sectionShort] = { ok: 0, total: 0 };
      bySection[q.sectionShort].total += 1;
      if (quiz.answers[idx] === q.answer) bySection[q.sectionShort].ok += 1;
    });

    const secKeys = Object.keys(bySection);
    const breakdownCard = document.getElementById("resSectionBreakdown");
    if (secKeys.length > 1) {
      breakdownCard.hidden = false;
      document.getElementById("resBreakdownList").innerHTML = secKeys
        .map((name) => {
          const { ok, total: t } = bySection[name];
          const pct = Math.round((ok / t) * 100);
          return `
            <div class="breakdown-item">
              <div class="breakdown-item-top">
                <span>${escapeHtml(name)}</span>
                <span>${ok}/${t} (${pct}%)</span>
              </div>
              <div class="breakdown-bar"><div style="width:${pct}%"></div></div>
            </div>
          `;
        })
        .join("");
    } else {
      breakdownCard.hidden = true;
    }

    renderReviewList();
  }

  function renderReviewList() {
    const quiz = state.quiz;
    if (!quiz) return;

    document.querySelectorAll("#reviewFilterPills .pill").forEach((p) => {
      p.classList.toggle("active", p.getAttribute("data-filter") === state.reviewFilter);
    });

    const items = quiz.questions
      .map((q, idx) => ({ q, idx, ans: quiz.answers[idx], flagged: quiz.flagged.has(idx) }))
      .filter((item) => {
        if (state.reviewFilter === "wrong") return item.ans !== item.q.answer;
        if (state.reviewFilter === "flagged") return item.flagged;
        return true;
      });

    const listEl = document.getElementById("reviewList");
    if (items.length === 0) {
      listEl.innerHTML = `<p style="color:var(--text-muted)">Không có câu hỏi nào khớp bộ lọc này.</p>`;
      return;
    }

    listEl.innerHTML = items
      .map(({ q, idx, ans, flagged }) => {
        const isCorrect = ans === q.answer;
        const statusBadge = isCorrect
          ? `<span class="badge badge-success">Đúng</span>`
          : ans === null
            ? `<span class="badge badge-neutral">Chưa chọn</span>`
            : `<span class="badge" style="background:var(--danger-soft);color:var(--danger)">Sai</span>`;
        const flagTag = flagged ? `<span class="badge" style="background:var(--warning-soft);color:var(--warning)">Đánh dấu</span>` : "";

        const optsHtml = q.options
          .map((opt, oi) => {
            let cls = "review-opt";
            let suffix = "";
            if (oi === q.answer) {
              cls += " is-correct-ans";
              suffix = " ✓ Đáp án đúng";
            } else if (oi === ans) {
              cls += " is-user-wrong";
              suffix = " ✗ Bạn đã chọn";
            }
            return `<div class="${cls}"><strong>${LETTERS[oi]}.</strong> ${escapeHtml(opt)}${suffix}</div>`;
          })
          .join("");

        return `
          <div class="review-item ${isCorrect ? "is-correct" : "is-wrong"}">
            <div class="q-badges">
              <span class="badge badge-primary">Câu ${idx + 1}</span>
              <span class="badge badge-neutral">${escapeHtml(q.sectionShort)}</span>
              ${statusBadge}
              ${flagTag}
            </div>
            <div class="review-q">${escapeHtml(q.question)}</div>
            <div class="review-opts">${optsHtml}</div>
          </div>
        `;
      })
      .join("");
  }

  // ==================== FLASHCARDS VIEW ====================
  function computeFilteredFlashcards() {
    const q = normalizeText(state.fc.query);
    state.fc.filtered = state.fc.items.filter((item) => {
      const isMastered = state.masteredFc.has(item._id);
      if (state.fc.filter === "mastered" && !isMastered) return false;
      if (state.fc.filter === "unmastered" && isMastered) return false;
      if (q) {
        const hay = normalizeText(item.question + " " + item.answer);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (state.fc.index >= state.fc.filtered.length) {
      state.fc.index = Math.max(0, state.fc.filtered.length - 1);
    }
  }

  function renderFlashcards() {
    computeFilteredFlashcards();
    const totalAll = state.fc.items.length;
    const masteredCount = state.masteredFc.size;
    document.getElementById("fcCountAll").textContent = totalAll;
    document.getElementById("fcCountMastered").textContent = masteredCount;
    document.getElementById("fcCountUnmastered").textContent = totalAll - masteredCount;
    document.getElementById("fcFilteredCount").textContent = state.fc.filtered.length;

    document.querySelectorAll("#fcFilterPills .pill").forEach((p) => {
      p.classList.toggle("active", p.getAttribute("data-fc-filter") === state.fc.filter);
    });

    const stage = document.getElementById("fcStage");
    if (state.fc.filtered.length === 0) {
      stage.hidden = true;
    } else {
      stage.hidden = false;
      const cur = state.fc.filtered[state.fc.index];
      document.getElementById("fcCounter").textContent = `Thẻ ${state.fc.index + 1} / ${state.fc.filtered.length} (Câu gốc #${cur.num})`;
      document.getElementById("fcBody").textContent = cur.question;
      document.getElementById("fcAnswer").hidden = !state.fc.revealed;
      document.getElementById("fcAnswerText").textContent = cur.answer;
      document.getElementById("fcSideLabel").textContent = state.fc.revealed
        ? "ĐÃ MỞ ĐÁP ÁN — Nhấn để ẩn"
        : "CÂU HỎI — Nhấn để xem đáp án";

      const isMastered = state.masteredFc.has(cur._id);
      const mBtn = document.getElementById("btnFcToggleMastered");
      mBtn.classList.toggle("is-active", isMastered);
      mBtn.textContent = isMastered ? "✓ Đã thuộc (Nhấn để bỏ)" : "Đánh dấu đã thuộc";
    }

    // Quick search list (show top 60 matches for snappy DOM)
    const listEl = document.getElementById("fcList");
    const slice = state.fc.filtered.slice(0, 60);
    listEl.innerHTML = slice
      .map(
        (it) => `
        <div class="fc-mini">
          <div class="fc-mini-q"><strong>#${it.num}.</strong> ${escapeHtml(it.question)}</div>
          <div class="fc-mini-a">${escapeHtml(it.answer)}</div>
        </div>
      `
      )
      .join("");
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    document.getElementById("btnThemeToggle").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      applyTheme(cur === "dark" ? "light" : "dark");
    });

    document.getElementById("btnHomeLogo").addEventListener("click", () => showView("home"));
    document.getElementById("btnNavHome").addEventListener("click", () => showView("home"));
    document.getElementById("btnNavFlashcards").addEventListener("click", () => showView("flashcards"));
    document.getElementById("btnOpenFlashcards").addEventListener("click", () => showView("flashcards"));
    document.getElementById("btnBackHomeFromFc").addEventListener("click", () => showView("home"));
    document.getElementById("btnBackHomeFromResult").addEventListener("click", () => showView("home"));

    // Wrong bank actions
    document.getElementById("btnRetryWrongBank").addEventListener("click", startWrongBankQuiz);
    document.getElementById("btnClearWrongBank").addEventListener("click", () => {
      if (window.confirm("Xóa toàn bộ danh sách câu làm sai đã lưu?")) {
        state.wrongBank = {};
        saveJSON(STORAGE_KEYS.wrongBank, state.wrongBank);
        renderHome();
      }
    });

    // Mix builder controls
    document.getElementById("optDedupe").addEventListener("change", (e) => {
      state.mixConfig.dedupe = e.target.checked;
      updateMixAvailableCount();
    });
    document.getElementById("optShuffleQ").addEventListener("change", (e) => {
      state.mixConfig.shuffleQ = e.target.checked;
    });
    document.getElementById("optShuffleOpts").addEventListener("change", (e) => {
      state.mixConfig.shuffleOpts = e.target.checked;
    });

    document.querySelectorAll("#mixCountPills .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll("#mixCountPills .pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.mixConfig.count = Number(pill.getAttribute("data-count"));
      });
    });

    document.querySelectorAll("#mixModePills .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll("#mixModePills .pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.mixConfig.mode = pill.getAttribute("data-mode");
      });
    });

    document.getElementById("btnStartMixed").addEventListener("click", startMixedQuiz);

    // Quiz controls
    document.getElementById("btnExitQuiz").addEventListener("click", () => {
      if (window.confirm("Thoát bài làm hiện tại về trang chủ?")) {
        showView("home");
      }
    });

    document.getElementById("btnSubmitQuiz").addEventListener("click", () => submitQuiz(false));

    document.getElementById("btnFlagQuestion").addEventListener("click", () => {
      if (!state.quiz) return;
      if (state.quiz.flagged.has(state.quiz.index)) state.quiz.flagged.delete(state.quiz.index);
      else state.quiz.flagged.add(state.quiz.index);
      renderQuizView();
    });

    document.getElementById("btnPrevQ").addEventListener("click", () => {
      if (state.quiz && state.quiz.index > 0) {
        state.quiz.index -= 1;
        renderQuizView();
      }
    });

    document.getElementById("btnNextQ").addEventListener("click", () => {
      if (!state.quiz) return;
      if (state.quiz.index < state.quiz.questions.length - 1) {
        state.quiz.index += 1;
        renderQuizView();
      } else {
        submitQuiz(false);
      }
    });

    // Result controls
    document.getElementById("btnRetakeQuiz").addEventListener("click", () => {
      if (state.quiz && state.quiz.restartFn) state.quiz.restartFn();
    });

    document.getElementById("btnRetryWrongSession").addEventListener("click", () => {
      if (!state.quiz) return;
      const wrongQs = state.quiz.questions.filter((q, idx) => state.quiz.answers[idx] !== q.answer);
      if (wrongQs.length === 0) return;
      const prepared = prepareQuestions(wrongQs, true, true);
      launchQuiz({
        id: "retry-session",
        title: `Làm lại câu chưa đúng (${prepared.length} câu)`,
        mode: "practice",
        isMixed: true,
        questions: prepared,
        timeLimitSec: 0,
        restartFn: () => startWrongBankQuiz()
      });
    });

    document.querySelectorAll("#reviewFilterPills .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.reviewFilter = pill.getAttribute("data-filter");
        renderReviewList();
      });
    });

    // Flashcard controls
    document.getElementById("fcSearchInput").addEventListener("input", (e) => {
      state.fc.query = e.target.value;
      state.fc.index = 0;
      state.fc.revealed = false;
      renderFlashcards();
    });

    document.querySelectorAll("#fcFilterPills .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.fc.filter = pill.getAttribute("data-fc-filter");
        state.fc.index = 0;
        state.fc.revealed = false;
        renderFlashcards();
      });
    });

    document.getElementById("btnFcShuffle").addEventListener("click", () => {
      state.fc.items = shuffleArray(state.fc.items);
      state.fc.index = 0;
      state.fc.revealed = false;
      renderFlashcards();
    });

    document.getElementById("fcCard").addEventListener("click", () => {
      state.fc.revealed = !state.fc.revealed;
      renderFlashcards();
    });

    document.getElementById("btnFcPrev").addEventListener("click", () => {
      if (state.fc.index > 0) {
        state.fc.index -= 1;
        state.fc.revealed = false;
        renderFlashcards();
      }
    });

    document.getElementById("btnFcNext").addEventListener("click", () => {
      if (state.fc.index < state.fc.filtered.length - 1) {
        state.fc.index += 1;
        state.fc.revealed = false;
        renderFlashcards();
      }
    });

    document.getElementById("btnFcToggleMastered").addEventListener("click", () => {
      const cur = state.fc.filtered[state.fc.index];
      if (!cur) return;
      if (state.masteredFc.has(cur._id)) state.masteredFc.delete(cur._id);
      else state.masteredFc.add(cur._id);
      saveJSON(STORAGE_KEYS.masteredFc, Array.from(state.masteredFc));
      renderFlashcards();
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;

      if (state.view === "quiz" && state.quiz && !state.quiz.submitted) {
        const key = e.key.toLowerCase();
        if (["1", "2", "3", "4"].includes(key)) {
          selectOption(Number(key) - 1);
        } else if (["a", "b", "c", "d"].includes(key)) {
          selectOption(["a", "b", "c", "d"].indexOf(key));
        } else if (e.key === "ArrowRight") {
          if (state.quiz.index < state.quiz.questions.length - 1) {
            state.quiz.index += 1;
            renderQuizView();
          }
        } else if (e.key === "ArrowLeft") {
          if (state.quiz.index > 0) {
            state.quiz.index -= 1;
            renderQuizView();
          }
        } else if (key === "f") {
          if (state.quiz.flagged.has(state.quiz.index)) state.quiz.flagged.delete(state.quiz.index);
          else state.quiz.flagged.add(state.quiz.index);
          renderQuizView();
        }
      } else if (state.view === "flashcards") {
        if (e.code === "Space") {
          e.preventDefault();
          state.fc.revealed = !state.fc.revealed;
          renderFlashcards();
        } else if (e.key === "ArrowRight" && state.fc.index < state.fc.filtered.length - 1) {
          state.fc.index += 1;
          state.fc.revealed = false;
          renderFlashcards();
        } else if (e.key === "ArrowLeft" && state.fc.index > 0) {
          state.fc.index -= 1;
          state.fc.revealed = false;
          renderFlashcards();
        }
      }
    });
  }

  // ==================== INIT ====================
  initTheme();
  bindEvents();
  showView("home");
})();

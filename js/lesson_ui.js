/* ==========================================================================
   Duolingo Physics Mini App — Full-Screen Interactive Lesson Player
   Supports: mcq, tiles, match, order, selfcheck, solve_steps + mistake review + confetti
   ========================================================================== */
(function () {
  'use strict';

  const CONFETTI_COLORS = ['#58CC02', '#1CB0F6', '#FFC800', '#FF9600', '#CE82FF', '#FF4B4B'];

  function getTg() {
    return (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
  }

  function hapticImpact(style) {
    try {
      const tg = getTg();
      if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.impactOccurred === 'function') {
        tg.HapticFeedback.impactOccurred(style || 'light');
      }
    } catch (_) {}
  }

  function hapticNotify(type) {
    try {
      const tg = getTg();
      if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.notificationOccurred === 'function') {
        tg.HapticFeedback.notificationOccurred(type);
      }
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function shuffleArray(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function shuffleDifferent(arr) {
    if (arr.length <= 1) return arr.slice();
    let res = shuffleArray(arr);
    let tries = 0;
    while (tries < 6 && res.every((v, idx) => v === arr[idx])) {
      res = shuffleArray(arr);
      tries++;
    }
    if (res.every((v, idx) => v === arr[idx]) && res.length >= 2) {
      const tmp = res[0];
      res[0] = res[1];
      res[1] = tmp;
    }
    return res;
  }

  function normalizeHtmlToken(html) {
    return String(html || '').replace(/\s+/g, ' ').trim();
  }

  function getStateSafe() {
    if (window.PhysState && typeof window.PhysState.get === 'function') {
      return window.PhysState.get();
    }
    return { xp: 0, streak: 0, hearts: 5, infiniteHearts: true, mistakes: [], dailyQuests: [] };
  }

  function formatTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  let activeSession = null;

  function cleanupListeners() {
    if (!activeSession) return;
    if (activeSession.timerId) {
      clearInterval(activeSession.timerId);
      activeSession.timerId = null;
    }
    if (activeSession.keyHandler) {
      window.removeEventListener('keydown', activeSession.keyHandler);
      activeSession.keyHandler = null;
    }
    if (activeSession.tgBackHandler) {
      try {
        const tg = getTg();
        if (tg && tg.BackButton) {
          if (typeof tg.BackButton.offClick === 'function') {
            tg.BackButton.offClick(activeSession.tgBackHandler);
          }
          if (typeof tg.BackButton.hide === 'function') {
            tg.BackButton.hide();
          }
        }
      } catch (_) {}
      activeSession.tgBackHandler = null;
    }
  }

  function closeLesson(wasCompleted) {
    const overlay = document.getElementById('lesson-overlay');
    const cb = activeSession ? activeSession.callbacks : null;
    const summary = activeSession ? activeSession.finalSummary : null;
    cleanupListeners();
    activeSession = null;
    document.body.classList.remove('no-scroll');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.innerHTML = '';
    }
    if (cb) {
      if (wasCompleted && typeof cb.onFinish === 'function') {
        cb.onFinish(summary);
      } else if (!wasCompleted && typeof cb.onClose === 'function') {
        cb.onClose();
      }
    }
  }

  function start(lessonConfig, callbacks) {
    const cfg = Array.isArray(lessonConfig)
      ? { title: 'Урок', exercises: lessonConfig }
      : (lessonConfig || {});
    const rawExercises = Array.isArray(cfg.exercises) ? cfg.exercises : [];
    if (!rawExercises.length) {
      if (callbacks && typeof callbacks.onEmpty === 'function') {
        callbacks.onEmpty();
      }
      return false;
    }

    if (activeSession) {
      cleanupListeners();
    }

    const overlay = document.getElementById('lesson-overlay');
    if (!overlay) return false;

    const mainQueue = rawExercises.map((ex, idx) => Object.assign({}, ex, { _qIdx: idx }));

    activeSession = {
      cfg: cfg,
      callbacks: callbacks || {},
      mainQueue: mainQueue,
      queue: mainQueue.slice(),
      cursor: 0,
      inMistakeReview: false,
      missedForReview: [],
      firstPassDone: 0,
      firstPassCorrect: 0,
      totalAnswered: 0,
      combo: 0,
      maxCombo: 0,
      sessionXp: 0,
      bonusXp: 0,
      claimedQuests: [],
      elapsedSec: 0,
      timerId: null,
      phase: 'question', // 'question' | 'feedback' | 'review-intro' | 'out-of-hearts' | 'celebrate'
      exState: null,
      lastResult: null,
      finalSummary: null,
      keyHandler: null,
      tgBackHandler: null
    };

    document.body.classList.add('no-scroll');
    overlay.classList.remove('hidden');

    // Telegram BackButton integration
    const tg = getTg();
    if (tg && tg.BackButton) {
      activeSession.tgBackHandler = function () {
        closeLesson(false);
      };
      try {
        if (typeof tg.BackButton.show === 'function') tg.BackButton.show();
        if (typeof tg.BackButton.onClick === 'function') tg.BackButton.onClick(activeSession.tgBackHandler);
      } catch (_) {}
    }

    // Optional Match Madness elapsed timer
    if (cfg.timed) {
      activeSession.timerId = setInterval(() => {
        if (!activeSession || activeSession.phase === 'celebrate') return;
        activeSession.elapsedSec += 1;
        const timerEl = document.getElementById('lesson-timer-val');
        if (timerEl) timerEl.textContent = formatTimer(activeSession.elapsedSec);
      }, 1000);
    }

    // Keyboard shortcuts (1-4 for MCQ, Enter for Check/Next, Escape to close)
    activeSession.keyHandler = function (e) {
      if (!activeSession) return;
      const lb = document.getElementById('img-lightbox');
      if (lb && !lb.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeLesson(activeSession.phase === 'celebrate');
        return;
      }
      if (activeSession.phase === 'question') {
        const ex = activeSession.queue[activeSession.cursor];
        const es = activeSession.exState;
        if (ex && ex.type === 'mcq' && ['1', '2', '3', '4'].includes(e.key)) {
          const idx = parseInt(e.key, 10) - 1;
          if (idx < (ex.optionsHtml || []).length) {
            selectMcqOption(idx);
          }
        } else if (
          ex && ex.type === 'solve_steps' && es && es.step === 1 &&
          es.step1Mode === 'pick' && !es.step1Checked && ['1', '2', '3', '4'].includes(e.key)
        ) {
          const idx = parseInt(e.key, 10) - 1;
          if (idx < (ex.formulaOptionsHtml || []).length) {
            selectSolveFormulaOption(idx);
          }
        } else if (e.key === 'Enter') {
          const gotoBtn = document.getElementById('btn-solve-goto-step2');
          const checkBtn = document.getElementById('btn-lesson-check');
          if (gotoBtn && !gotoBtn.disabled) {
            e.preventDefault();
            gotoBtn.click();
          } else if (checkBtn && !checkBtn.disabled) {
            e.preventDefault();
            checkBtn.click();
          }
        }
      } else if (activeSession.phase === 'feedback' && e.key === 'Enter') {
        const nextBtn = document.getElementById('btn-lesson-next');
        if (nextBtn) {
          e.preventDefault();
          nextBtn.click();
        }
      }
    };
    window.addEventListener('keydown', activeSession.keyHandler);

    prepareExerciseState();
    renderLesson();
    return true;
  }

  function currentExercise() {
    if (!activeSession) return null;
    return activeSession.queue[activeSession.cursor] || null;
  }

  function prepareExerciseState() {
    const ex = currentExercise();
    if (!ex) return;

    const st = {
      type: ex.type || 'mcq',
      hintOpen: false,
      checked: false,
      selectedIdx: null,
      // tiles
      bankTokens: [],
      selectedBankIndices: [],
      // match
      leftCards: [],
      rightCards: [],
      selectedLeft: null,
      selectedRight: null,
      matchedIds: new Set(),
      matchErrors: 0,
      matchBusy: false,
      // order
      orderBank: [],
      placedOrderIndices: [],
      // selfcheck
      revealed: false,
      // solve_steps (2-step formula + no-mental-math substitution)
      step: 1,
      step1Mode: ex.step1Mode === 'tiles' ? 'tiles' : 'pick',
      step1Checked: false,
      step1Correct: false,
      step1SelectedIdx: null,
      hadError: false,
      slots: [],
      bankValues: [],
      slotAssignments: [],
      activeSlotIdx: 0,
      step2Checked: false,
      step2Correct: false
    };

    if (st.type === 'tiles') {
      const target = Array.isArray(ex.targetTokensHtml) ? ex.targetTokensHtml : [];
      const bank = Array.isArray(ex.bankTokensHtml) && ex.bankTokensHtml.length
        ? ex.bankTokensHtml.slice()
        : shuffleDifferent(target);
      st.bankTokens = bank;
    } else if (st.type === 'solve_steps') {
      const hasPick = Array.isArray(ex.formulaOptionsHtml) && ex.formulaOptionsHtml.length >= 2;
      const hasTiles = Array.isArray(ex.targetTokensHtml) && ex.targetTokensHtml.length >= 2;
      if (st.step1Mode === 'tiles' && !hasTiles && hasPick) st.step1Mode = 'pick';
      if (st.step1Mode === 'pick' && !hasPick && hasTiles) st.step1Mode = 'tiles';
      if (st.step1Mode === 'tiles') {
        const target = Array.isArray(ex.targetTokensHtml) ? ex.targetTokensHtml : [];
        const bank = Array.isArray(ex.bankTokensHtml) && ex.bankTokensHtml.length
          ? ex.bankTokensHtml.slice()
          : shuffleDifferent(target);
        st.bankTokens = bank;
      }
      st.slots = Array.isArray(ex.slots) ? ex.slots : [];
      st.bankValues = Array.isArray(ex.bankValuesHtml) ? ex.bankValuesHtml.slice() : [];
      st.slotAssignments = st.slots.map(() => null);
      st.activeSlotIdx = st.slots.length > 0 ? 0 : -1;
    } else if (st.type === 'match') {
      const pairs = Array.isArray(ex.pairs) ? ex.pairs : [];
      if (Array.isArray(ex.leftItems) && ex.leftItems.length) {
        st.leftCards = ex.leftItems.map((it, i) => ({
          id: it.id != null ? String(it.id) : String(i),
          html: it.html || ''
        }));
      } else {
        st.leftCards = shuffleArray(pairs.map((p, i) => ({
          id: p.id != null ? String(p.id) : String(i),
          html: p.leftHtml || ''
        })));
      }
      if (Array.isArray(ex.rightItems) && ex.rightItems.length) {
        st.rightCards = ex.rightItems.map((it, i) => ({
          id: it.id != null ? String(it.id) : String(i),
          html: it.html || ''
        }));
      } else {
        st.rightCards = shuffleDifferent(pairs.map((p, i) => ({
          id: p.id != null ? String(p.id) : String(i),
          html: p.rightHtml || ''
        })));
      }
    } else if (st.type === 'order') {
      const steps = Array.isArray(ex.stepsHtml) ? ex.stepsHtml : [];
      if (Array.isArray(ex.shuffledIndices) && ex.shuffledIndices.length === steps.length) {
        st.orderBank = ex.shuffledIndices.map(origIdx => ({
          origIdx: origIdx,
          html: steps[origIdx] || ''
        }));
      } else {
        st.orderBank = shuffleDifferent(steps.map((html, i) => ({ origIdx: i, html })));
      }
    }

    activeSession.exState = st;
    activeSession.lastResult = null;
    activeSession.phase = 'question';
  }

  function computeProgressPct() {
    if (!activeSession) return 0;
    if (activeSession.phase === 'celebrate') return 100;
    const totalMain = Math.max(1, activeSession.mainQueue.length);
    if (!activeSession.inMistakeReview) {
      const completed = activeSession.cursor + (activeSession.phase === 'feedback' ? 1 : 0);
      return Math.min(96, Math.round((completed / totalMain) * 100));
    }
    const reviewLen = Math.max(1, activeSession.queue.length);
    const done = activeSession.cursor + (activeSession.phase === 'feedback' ? 1 : 0);
    return Math.min(99, 85 + Math.round((done / reviewLen) * 14));
  }

  function renderHeaderHtml() {
    const st = getStateSafe();
    const heartsTxt = st.infiniteHearts ? '∞' : String(st.hearts);
    const pct = computeProgressPct();
    const isLeg = !!(activeSession && activeSession.cfg && activeSession.cfg.legendary);
    const comboHtml = activeSession.combo >= 2
      ? `<span class="lesson-combo-pill">🔥 ×${activeSession.combo}</span>`
      : '';
    const timerHtml = activeSession.cfg && activeSession.cfg.timed
      ? `<span class="lesson-timer-pill">⏱️ <span id="lesson-timer-val">${formatTimer(activeSession.elapsedSec)}</span></span>`
      : '';

    return `
      <div class="lesson-header">
        <button id="lesson-close-btn" class="lesson-close-btn" type="button" aria-label="Закрыть урок">✕</button>
        <div class="lesson-progress-track">
          <div id="lesson-progress-fill" class="lesson-progress-fill${isLeg ? ' legendary' : ''}" style="width:${pct}%"></div>
        </div>
        ${comboHtml}
        ${timerHtml}
        <div class="lesson-hearts-pill" title="Сердца">❤️ <span>${heartsTxt}</span></div>
      </div>
    `;
  }

  function renderSolveStepsBodyHtml(ex, es) {
    const step1Cls = es.step === 1
      ? (es.step1Checked && !es.step1Correct ? 'wrong' : 'active')
      : (es.step1Correct ? 'done' : 'wrong');
    const step1Icon = es.step === 1
      ? (es.step1Checked && !es.step1Correct ? '✕' : '1')
      : (es.step1Correct ? '✓' : '!');

    const step2Cls = es.step === 1
      ? 'locked'
      : (es.step2Checked ? (es.step2Correct ? 'done' : 'wrong') : 'active');
    const step2Icon = es.step === 2 && es.step2Checked
      ? (es.step2Correct ? '✓' : '✕')
      : '2';

    const stepsBarHtml = `
      <div class="solve-steps-bar" role="tablist" aria-label="Этапы решения">
        <div class="solve-step-pill ${step1Cls}">
          <span class="solve-step-num">${step1Icon}</span>
          <span>1. Формула</span>
        </div>
        <div class="solve-step-arrow">→</div>
        <div class="solve-step-pill ${step2Cls}">
          <span class="solve-step-num">${step2Icon}</span>
          <span>2. Подставь числа</span>
        </div>
      </div>
    `;

    const isLeg = !!(activeSession.cfg && activeSession.cfg.legendary);
    const problemSubHtml = ex.subHtml
      ? `<div class="ex-sub solve-problem-card${es.step === 2 ? ' compact' : ''}">${ex.subHtml}</div>`
      : '';

    const hintHtml = (!isLeg && ex.hintHtml)
      ? `
        <div class="hint-wrap">
          <button id="btn-hint-toggle" class="hint-toggle-btn" type="button">
            💡 ${es.hintOpen ? 'Скрыть подсказку' : 'Подсказка'}
          </button>
          ${es.hintOpen ? `<div class="hint-box">${ex.hintHtml}</div>` : ''}
        </div>
      `
      : '';

    let stageContentHtml = '';

    if (es.step === 1) {
      const step1Prompt = es.step1Mode === 'tiles'
        ? 'Шаг 1. Собери рабочую формулу из блоков:'
        : 'Шаг 1. Выбери рабочую формулу для этой задачи:';

      let step1Controls = '';
      if (es.step1Mode === 'tiles') {
        const trayCls = es.step1Checked
          ? (es.step1Correct ? 'tiles-tray correct' : 'tiles-tray wrong')
          : (es.selectedBankIndices.length ? 'tiles-tray has-items' : 'tiles-tray');
        const trayInner = es.selectedBankIndices.length
          ? es.selectedBankIndices.map((bankIdx, pos) => `
              <button class="tile-btn in-tray" data-tray-pos="${pos}" type="button" ${es.step1Checked ? 'disabled' : ''}>
                ${es.bankTokens[bankIdx]}
              </button>
            `).join('')
          : `<span class="tiles-placeholder">Нажимай на блоки ниже, чтобы собрать формулу…</span>`;

        const bankInner = es.bankTokens.map((tokHtml, bankIdx) => {
          const used = es.selectedBankIndices.includes(bankIdx);
          return `
            <button class="tile-btn${used ? ' used-slot' : ''}" data-bank-idx="${bankIdx}" type="button" ${(used || es.step1Checked) ? 'disabled' : ''}>
              ${tokHtml}
            </button>
          `;
        }).join('');

        step1Controls = `
          <div class="tiles-tray-head">
            <span>Собранная формула (${es.selectedBankIndices.length} / ${(ex.targetTokensHtml || []).length})</span>
            ${(!es.step1Checked && es.selectedBankIndices.length) ? `<button id="btn-tiles-clear" class="tiles-clear-btn" type="button">↺ Очистить</button>` : ''}
          </div>
          <div id="tiles-tray" class="${trayCls}">${trayInner}</div>
          <div id="tiles-bank" class="tiles-bank">${bankInner}</div>
        `;
      } else {
        const opts = Array.isArray(ex.formulaOptionsHtml) ? ex.formulaOptionsHtml : [];
        step1Controls = `
          <div class="mcq-list mcq-formula-list">
            ${opts.map((optHtml, idx) => {
              let cls = 'mcq-option mcq-formula-opt';
              if (es.step1Checked) {
                if (idx === ex.correctFormulaIdx) cls += ' correct';
                else if (idx === es.step1SelectedIdx) cls += ' wrong';
              } else if (idx === es.step1SelectedIdx) {
                cls += ' selected';
              }
              return `
                <button class="${cls}" data-solve-formula-idx="${idx}" type="button" ${es.step1Checked ? 'disabled' : ''}>
                  <span class="mcq-num">${idx + 1}</span>
                  <span class="mcq-text">${optHtml}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      }

      const step1ErrBanner = (es.step1Checked && !es.step1Correct)
        ? `
          <div class="solve-step1-banner err" id="solve-step1-feedback">
            <div>❌ Не та формула — вот правильная рабочая формула:</div>
            <div class="solve-formula-hero" style="margin:8px 0 6px;">
              <div class="solve-formula-hero-math">${ex.formulaHtml || ''}</div>
            </div>
            <div class="solve-step1-banner-sub">Нажми «Подставить числа →», чтобы отработать подстановку в эту формулу!</div>
          </div>
        `
        : '';

      stageContentHtml = `
        <div class="ex-prompt">${step1Prompt}</div>
        ${problemSubHtml}
        ${hintHtml}
        ${step1Controls}
        ${step1ErrBanner}
      `;
    } else {
      // STAGE 2: Number substitution into working formula (zero mental math!)
      const statusBanner = es.step1Correct
        ? `<div class="solve-step1-banner ok" id="solve-step1-ok">✅ Формула верна! Теперь подставь числа (считать в уме не нужно)</div>`
        : `<div class="solve-step1-banner info">📐 Подставь числа в рабочую формулу (считать в уме не нужно):</div>`;

      const filledCnt = es.slotAssignments.filter(v => v !== null && v !== undefined).length;

      const slotsHtml = es.slots.map((slot, i) => {
        const bIdx = es.slotAssignments[i];
        const isFilled = bIdx !== null && bIdx !== undefined;
        let cls = 'solve-slot-row';
        if (es.step2Checked) {
          const pickedHtml = isFilled ? es.bankValues[bIdx] : '';
          const slotOk = isSlotValueMatch(pickedHtml, slot.correctHtml);
          cls += slotOk ? ' correct' : ' wrong';
        } else if (i === es.activeSlotIdx) {
          cls += ' active';
        } else if (isFilled) {
          cls += ' filled';
        }

        return `
          <button class="${cls}" data-solve-slot="${i}" type="button" ${es.step2Checked ? 'disabled' : ''}>
            <div class="solve-slot-left">
              <span class="solve-slot-var">${slot.varHtml || ''}</span>
              ${slot.hint ? `<span class="solve-slot-hint">${escapeHtml(slot.hint)}</span>` : ''}
            </div>
            <span class="solve-slot-eq">=</span>
            <div class="solve-slot-box">
              ${isFilled
                ? `<span class="solve-slot-val">${es.bankValues[bIdx]}</span>`
                : `<span class="solve-slot-placeholder">?</span>`}
            </div>
          </button>
        `;
      }).join('');

      const bankChipsHtml = es.bankValues.map((valHtml, bIdx) => {
        const isUsed = es.slotAssignments.includes(bIdx);
        return `
          <button class="solve-val-chip${isUsed ? ' used' : ''}" data-solve-bank="${bIdx}" type="button" ${(isUsed || es.step2Checked) ? 'disabled' : ''}>
            ${valHtml}
          </button>
        `;
      }).join('');

      stageContentHtml = `
        ${statusBanner}
        ${problemSubHtml}
        <div class="solve-formula-hero">
          <div class="solve-formula-hero-lbl">Рабочая формула</div>
          <div class="solve-formula-hero-math">${ex.formulaHtml || ''}</div>
        </div>
        ${hintHtml}
        <div class="solve-step2-panel" id="solve-step2-panel">
          <div class="tiles-tray-head">
            <span>Подставь числа в переменные (${filledCnt} / ${es.slots.length})</span>
            ${(!es.step2Checked && filledCnt > 0) ? `<button id="btn-solve-slots-clear" class="tiles-clear-btn" type="button">↺ Сбросить</button>` : ''}
          </div>
          <div class="solve-slots-list">${slotsHtml}</div>
          <div class="solve-bank-label">Выбери значение из банка (в СИ):</div>
          <div class="solve-bank-grid" id="solve-bank-grid">${bankChipsHtml}</div>
        </div>
      `;
    }

    return stepsBarHtml + stageContentHtml;
  }

  function isSlotValueMatch(aHtml, bHtml) {
    const stripToText = function (h) {
      return String(h || '')
        .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    };
    return normalizeHtmlToken(aHtml) === normalizeHtmlToken(bHtml) || stripToText(aHtml) === stripToText(bHtml);
  }

  function renderExerciseBodyHtml(ex, es) {
    const isLeg = !!(activeSession.cfg && activeSession.cfg.legendary);
    const badgeText = ex.badge || 'Задание';
    const subHasSource = !!(ex.subHtml && ex.subHtml.indexOf('ex-source') >= 0);
    const sourcePill = (ex.sourceLabel && !subHasSource)
      ? `<span class="pill-tag pill-blue">${escapeHtml(ex.sourceLabel)}</span>`
      : '';
    const examSlipPill = ex.isExamSlip
      ? `<span class="pill-tag pill-gold">★ С экзамена</span>`
      : '';
    const reviewPill = activeSession.inMistakeReview
      ? `<span class="ex-badge ex-review-tag">🔁 Работа над ошибкой</span>`
      : '';
    const kindCls = `ex-kind-${String(ex.kind || es.type || 'mcq').replace(/[^a-z0-9_-]/gi, '')}`;

    if (es.type === 'solve_steps') {
      return `
        <div class="lesson-stage ${kindCls}" id="lesson-stage">
          <div class="ex-top-meta">
            <span class="ex-badge">${badgeText}</span>
            ${sourcePill}
            ${examSlipPill}
            ${reviewPill}
          </div>
          ${renderSolveStepsBodyHtml(ex, es)}
        </div>
      `;
    }

    const subHtml = ex.subHtml ? `<div class="ex-sub">${ex.subHtml}</div>` : '';
    const clozeMaskedExtra = (ex.maskedFormulaHtml && !(ex.subHtml && ex.subHtml.indexOf(ex.maskedFormulaHtml) >= 0))
      ? `<div class="ex-sub formula-cloze-masked">${ex.maskedFormulaHtml}</div>`
      : '';

    let figHtml = '';
    if (ex.figureSrc && es.type !== 'selfcheck') {
      figHtml = `
        <div class="figure-frame" data-lightbox-src="${escapeHtml(ex.figureSrc)}" data-lightbox-cap="${escapeHtml(ex.figureCaption || 'Нажми, чтобы увеличить')}">
          <img src="${escapeHtml(ex.figureSrc)}" alt="Схема к заданию">
          <div class="figure-caption">🔍 Нажми на рисунок для увеличения</div>
        </div>
      `;
    }

    let hintHtml = '';
    if (!isLeg && ex.hintHtml && es.type !== 'selfcheck') {
      hintHtml = `
        <div class="hint-wrap">
          <button id="btn-hint-toggle" class="hint-toggle-btn" type="button">
            💡 ${es.hintOpen ? 'Скрыть подсказку' : 'Подсказка'}
          </button>
          ${es.hintOpen ? `<div class="hint-box">${ex.hintHtml}</div>` : ''}
        </div>
      `;
    }

    let interactiveHtml = '';

    if (es.type === 'mcq') {
      const opts = Array.isArray(ex.optionsHtml) ? ex.optionsHtml : [];
      const isFormulaMcq = ['pick_formula', 'formula_cloze', 'name_to_formula', 'title_to_formula'].includes(ex.kind);
      interactiveHtml = `
        <div class="mcq-list${isFormulaMcq ? ' mcq-formula-list' : ''}">
          ${opts.map((optHtml, idx) => {
            let cls = isFormulaMcq ? 'mcq-option mcq-formula-opt' : 'mcq-option';
            if (es.checked) {
              if (idx === ex.correctIdx) cls += ' correct';
              else if (idx === es.selectedIdx) cls += ' wrong';
            } else if (idx === es.selectedIdx) {
              cls += ' selected';
            }
            return `
              <button class="${cls}" data-mcq-idx="${idx}" type="button" ${es.checked ? 'disabled' : ''}>
                <span class="mcq-num">${idx + 1}</span>
                <span class="mcq-text">${optHtml}</span>
              </button>
            `;
          }).join('')}
        </div>
      `;
    } else if (es.type === 'tiles') {
      const trayCls = es.checked
        ? (activeSession.lastResult && activeSession.lastResult.correct ? 'tiles-tray correct' : 'tiles-tray wrong')
        : (es.selectedBankIndices.length ? 'tiles-tray has-items' : 'tiles-tray');
      const trayInner = es.selectedBankIndices.length
        ? es.selectedBankIndices.map((bankIdx, pos) => `
            <button class="tile-btn in-tray" data-tray-pos="${pos}" type="button" ${es.checked ? 'disabled' : ''}>
              ${es.bankTokens[bankIdx]}
            </button>
          `).join('')
        : `<span class="tiles-placeholder">Нажимай на блоки ниже, чтобы собрать формулу…</span>`;

      const bankInner = es.bankTokens.map((tokHtml, bankIdx) => {
        const used = es.selectedBankIndices.includes(bankIdx);
        return `
          <button class="tile-btn${used ? ' used-slot' : ''}" data-bank-idx="${bankIdx}" type="button" ${(used || es.checked) ? 'disabled' : ''}>
            ${tokHtml}
          </button>
        `;
      }).join('');

      interactiveHtml = `
        <div class="tiles-tray-head">
          <span>Собранная формула (${es.selectedBankIndices.length} / ${(ex.targetTokensHtml || []).length})</span>
          ${(!es.checked && es.selectedBankIndices.length) ? `<button id="btn-tiles-clear" class="tiles-clear-btn" type="button">↺ Очистить</button>` : ''}
        </div>
        <div id="tiles-tray" class="${trayCls}">${trayInner}</div>
        <div id="tiles-bank" class="tiles-bank">${bankInner}</div>
      `;
    } else if (es.type === 'match') {
      interactiveHtml = `
        <div id="match-grid" class="match-grid">
          <div class="match-col">
            ${es.leftCards.map((c, idx) => {
              const isMatched = es.matchedIds.has(c.id);
              const isSel = es.selectedLeft === idx;
              return `
                <button class="match-card${isMatched ? ' matched' : (isSel ? ' selected' : '')}"
                        data-match-side="left" data-match-idx="${idx}" data-pair-id="${escapeHtml(c.id)}"
                        type="button" ${isMatched ? 'disabled' : ''}>
                  <span class="match-card-inner">${c.html}</span>
                </button>
              `;
            }).join('')}
          </div>
          <div class="match-col">
            ${es.rightCards.map((c, idx) => {
              const isMatched = es.matchedIds.has(c.id);
              const isSel = es.selectedRight === idx;
              return `
                <button class="match-card${isMatched ? ' matched' : (isSel ? ' selected' : '')}"
                        data-match-side="right" data-match-idx="${idx}" data-pair-id="${escapeHtml(c.id)}"
                        type="button" ${isMatched ? 'disabled' : ''}>
                  <span class="match-card-inner">${c.html}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `;
    } else if (es.type === 'order') {
      const targetSteps = Array.isArray(ex.stepsHtml) ? ex.stepsHtml : [];
      const slotsHtml = targetSteps.map((expectedHtml, slotIdx) => {
        const bankIdx = es.placedOrderIndices[slotIdx];
        const hasVal = bankIdx !== undefined;
        let cls = 'order-slot';
        if (hasVal) {
          if (es.checked) {
            const actualHtml = es.orderBank[bankIdx].html;
            cls += normalizeHtmlToken(actualHtml) === normalizeHtmlToken(expectedHtml) ? ' correct' : ' wrong';
          } else {
            cls += ' filled';
          }
        }
        return `
          <div class="${cls}" data-order-slot="${slotIdx}">
            <span class="order-num">${slotIdx + 1}</span>
            <div class="order-step-text">
              ${hasVal ? es.orderBank[bankIdx].html : '<span class="tiles-placeholder">Выбери шаг плана…</span>'}
            </div>
          </div>
        `;
      }).join('');

      const bankHtml = es.orderBank.map((item, bIdx) => {
        const used = es.placedOrderIndices.includes(bIdx);
        return `
          <button class="order-card${used ? ' used' : ''}" data-order-bank="${bIdx}" type="button" ${(used || es.checked) ? 'disabled' : ''}>
            ${item.html}
          </button>
        `;
      }).join('');

      interactiveHtml = `
        <div class="tiles-tray-head">
          <span>Логический план ответа (${es.placedOrderIndices.length} / ${targetSteps.length})</span>
          ${(!es.checked && es.placedOrderIndices.length) ? `<button id="btn-order-clear" class="tiles-clear-btn" type="button">↺ Сбросить</button>` : ''}
        </div>
        <div class="order-slots">${slotsHtml}</div>
        <div class="order-bank">${bankHtml}</div>
      `;
    } else if (es.type === 'selfcheck') {
      const formulasBlock = ex.formulasHtml
        ? `<div class="selfcheck-formulas"><strong>Ключевые формулы:</strong><div>${ex.formulasHtml}</div></div>`
        : '';
      const extraFigs = Array.isArray(ex.figures) && ex.figures.length
        ? ex.figures
        : (ex.figureSrc ? [{ src: ex.figureSrc, labelHtml: ex.figureLabelHtml || 'Рисунок к билету' }] : []);
      const figBlock = extraFigs.map(fig => {
        const capPlain = String(fig.labelHtml || 'Рисунок к билету').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return `<div class="figure-frame" data-lightbox-src="${escapeHtml(fig.src)}" data-lightbox-cap="${escapeHtml(capPlain)}">
             <img src="${escapeHtml(fig.src)}" alt="Рисунок к билету">
             <div class="figure-caption">${fig.labelHtml || '🔍 Нажми, чтобы увеличить'}</div>
           </div>`;
      }).join('');
      const qaBlock = ex.qaHtml
        ? `<div class="selfcheck-qa"><strong>Вопросы преподавателя:</strong>${ex.qaHtml}</div>`
        : '';

      interactiveHtml = `
        <div class="selfcheck-card">
          ${ex.cardTitleHtml ? `<div class="selfcheck-title">${ex.cardTitleHtml}</div>` : ''}
          <div class="selfcheck-front">${ex.frontHtml || 'Проговори определение, формулы и план ответа вслух.'}</div>
        </div>
        ${es.revealed ? `
          <div class="selfcheck-answer">
            <div>${ex.backHtml || ex.explainHtml || ''}</div>
            ${formulasBlock}
            ${figBlock}
            ${qaBlock}
          </div>
        ` : ''}
      `;
    }

    return `
      <div class="lesson-stage ${kindCls}" id="lesson-stage">
        <div class="ex-top-meta">
          <span class="ex-badge">${badgeText}</span>
          ${sourcePill}
          ${examSlipPill}
          ${reviewPill}
        </div>
        <div class="ex-prompt">${ex.promptHtml || ''}</div>
        ${subHtml}
        ${clozeMaskedExtra}
        ${figHtml}
        ${hintHtml}
        ${interactiveHtml}
      </div>
    `;
  }

  function renderFooterOrDrawerHtml(ex, es) {
    if (activeSession.phase === 'feedback' && activeSession.lastResult) {
      const res = activeSession.lastResult;
      const isOk = res.correct;
      const xpTag = isOk && res.xpDelta > 0 ? `+${res.xpDelta} XP` : '';

      if (es.type === 'solve_steps') {
        const step2Ok = !!es.step2Correct;
        const title = isOk
          ? `🎉 Отлично! ${xpTag}`
          : (step2Ok && es.hadError
            ? '✅ Подстановка верна! (формулу повторим)'
            : '❌ Есть ошибка в подстановке — разберём!');

        const correctSlotsHtml = !step2Ok && es.slots.length
          ? `<div class="feedback-correct-ans">Верные значения: ${es.slots.map(sl => `${sl.varHtml} = ${sl.correctHtml}`).join(' &nbsp;·&nbsp; ')}</div>`
          : '';

        const resultBoxHtml = `
          <div class="solve-result-box">
            ${ex.substitutedExprHtml ? `<div class="solve-result-sub">${ex.substitutedExprHtml}</div>` : ''}
            ${ex.answerHtml ? `<div class="solve-result-ans">Ответ: ${ex.answerHtml}</div>` : ''}
            ${step2Ok ? `<div class="solve-result-note">Отлично! Считать в уме не нужно — формула и подстановка в СИ собраны верно!</div>` : ''}
          </div>
        `;

        const detailsHtml = ex.explainHtml
          ? `
            <details class="solve-explain-details">
              <summary>📖 Показать подробное решение</summary>
              <div class="solve-explain-inner">${ex.explainHtml}</div>
            </details>
          `
          : '';

        return `
          <div class="feedback-drawer ${isOk ? 'ok' : 'err'}" id="feedback-drawer">
            <div class="feedback-title">
              <span>${title}</span>
            </div>
            <div class="feedback-explain">
              ${correctSlotsHtml}
              ${resultBoxHtml}
              ${detailsHtml}
            </div>
            <button id="btn-lesson-next" class="btn-3d btn-block ${isOk ? 'btn-green' : 'btn-red'}" type="button">
              ${isOk ? 'Далее' : 'Понятно, далее'}
            </button>
          </div>
        `;
      }

      const title = isOk
        ? `🎉 Отлично! ${xpTag}`
        : (ex.kind === 'catch_trap' ? '❌ Попалась ловушка!' : '❌ Есть ошибка — разберём!');

      let correctAnsBox = '';
      if (!isOk) {
        if (es.type === 'tiles' && Array.isArray(ex.targetTokensHtml)) {
          correctAnsBox = `<div class="feedback-correct-ans">Правильная формула: ${ex.targetTokensHtml.join(' ')}</div>`;
        } else if (es.type === 'order' && Array.isArray(ex.stepsHtml)) {
          correctAnsBox = `<div class="feedback-correct-ans">Верный порядок: ${ex.stepsHtml.map((s, i) => `${i + 1}) ${s}`).join(' → ')}</div>`;
        } else if (es.type === 'mcq' && Array.isArray(ex.optionsHtml) && ex.optionsHtml[ex.correctIdx] != null) {
          correctAnsBox = `<div class="feedback-correct-ans">Верный ответ: ${ex.optionsHtml[ex.correctIdx]}</div>`;
        }
      }

      return `
        <div class="feedback-drawer ${isOk ? 'ok' : 'err'}" id="feedback-drawer">
          <div class="feedback-title">
            <span>${title}</span>
          </div>
          <div class="feedback-explain">
            ${correctAnsBox}
            <div>${ex.explainHtml || ''}</div>
          </div>
          <button id="btn-lesson-next" class="btn-3d btn-block ${isOk ? 'btn-green' : 'btn-red'}" type="button">
            ${isOk ? 'Далее' : 'Понятно, далее'}
          </button>
        </div>
      `;
    }

    // Question phase footers
    if (es.type === 'solve_steps') {
      if (es.step === 1) {
        if (es.step1Checked && !es.step1Correct) {
          return `
            <div class="lesson-footer">
              <button id="btn-solve-goto-step2" class="btn-3d btn-block btn-orange" type="button">
                Подставить числа →
              </button>
            </div>
          `;
        }
        const canCheckStep1 = es.step1Mode === 'tiles'
          ? es.selectedBankIndices.length > 0
          : es.step1SelectedIdx !== null;
        return `
          <div class="lesson-footer">
            <button id="btn-lesson-check" class="btn-3d btn-block btn-green" type="button" ${canCheckStep1 ? '' : 'disabled'}>
              Проверить формулу
            </button>
          </div>
        `;
      }

      const allSlotsFilled = es.slots.length > 0 && es.slotAssignments.every(v => v !== null && v !== undefined);
      return `
        <div class="lesson-footer">
          <button id="btn-lesson-check" class="btn-3d btn-block btn-green" type="button" ${allSlotsFilled ? '' : 'disabled'}>
            Проверить подстановку
          </button>
        </div>
      `;
    }
    if (es.type === 'match') {
      const done = es.matchedIds.size;
      const total = (ex.pairs || []).length;
      return `
        <div class="lesson-footer">
          <button class="btn-3d btn-block btn-outline" type="button" disabled>
            Сопоставлено пар: ${done} / ${total}
          </button>
        </div>
      `;
    }

    if (es.type === 'selfcheck') {
      if (!es.revealed) {
        return `
          <div class="lesson-footer">
            <button id="btn-selfcheck-reveal" class="btn-3d btn-block btn-blue" type="button">
              👁️ Показать полный ответ и формулы
            </button>
          </div>
        `;
      }
      return `
        <div class="lesson-footer">
          <div class="lesson-footer-duo">
            <button id="btn-selfcheck-repeat" class="btn-3d btn-red" type="button">🔴 Повторить</button>
            <button id="btn-selfcheck-know" class="btn-3d btn-green" type="button">🟢 Уверенно знаю</button>
          </div>
        </div>
      `;
    }

    let canCheck = false;
    if (es.type === 'mcq') canCheck = es.selectedIdx !== null;
    else if (es.type === 'tiles') canCheck = es.selectedBankIndices.length > 0;
    else if (es.type === 'order') canCheck = es.placedOrderIndices.length === (ex.stepsHtml || []).length && es.placedOrderIndices.length > 0;

    return `
      <div class="lesson-footer">
        <button id="btn-lesson-check" class="btn-3d btn-block btn-green" type="button" ${canCheck ? '' : 'disabled'}>
          Проверить
        </button>
      </div>
    `;
  }

  function renderReviewIntroHtml() {
    const cnt = activeSession.missedForReview.length;
    return `
      ${renderHeaderHtml()}
      <div class="lesson-interlude">
        <div class="interlude-icon">🔁</div>
        <div class="interlude-title">Исправим ошибки из этого урока!</div>
        <div class="interlude-sub">
          Осталось разобрать <strong>${cnt}</strong> ${cnt === 1 ? 'задание' : (cnt < 5 ? 'задания' : 'заданий')}, чтобы закрепить материал без пробелов перед экзаменом.
        </div>
        <button id="btn-start-review" class="btn-3d btn-block btn-orange" type="button">
          Исправить ошибки
        </button>
      </div>
    `;
  }

  function renderOutOfHeartsHtml() {
    return `
      ${renderHeaderHtml()}
      <div class="lesson-interlude">
        <div class="interlude-icon">💔</div>
        <div class="interlude-title">Закончились сердца!</div>
        <div class="interlude-sub">
          Перед экзаменом лучше не останавливаться — включи режим <strong>∞ бесконечных сердец</strong> и добеги урок до конца.
        </div>
        <div style="width:100%;display:flex;flex-direction:column;gap:10px;">
          <button id="btn-enable-inf-hearts" class="btn-3d btn-block btn-green" type="button">
            ❤️ Включить ∞ сердца и продолжить
          </button>
          <button id="btn-exit-no-hearts" class="btn-3d btn-block btn-outline" type="button">
            Выйти на карту
          </button>
        </div>
      </div>
    `;
  }

  function renderCelebrateHtml() {
    const s = activeSession;
    const isLeg = !!(s.cfg && s.cfg.legendary);
    const totalMain = Math.max(1, s.mainQueue.length);
    const acc = Math.round((s.firstPassCorrect / totalMain) * 100);
    const totalXp = s.sessionXp + s.bonusXp;
    const st = getStateSafe();
    const heartsTxt = st.infiniteHearts ? '∞' : `${st.hearts}/5`;

    const confettiPieces = Array.from({ length: 30 }).map((_, idx) => {
      const left = Math.round((idx / 30) * 100);
      const color = CONFETTI_COLORS[idx % CONFETTI_COLORS.length];
      const delay = ((idx * 73) % 900) / 1000;
      const dur = 1.6 + ((idx * 37) % 1000) / 1000;
      return `<span class="confetti-piece" style="left:${left}%;background:${color};animation-delay:${delay}s;animation-duration:${dur}s;"></span>`;
    }).join('');

    const questsNote = s.claimedQuests.length
      ? `<div class="card" style="width:100%;margin-bottom:14px;background:var(--duo-gold-soft);border-color:var(--duo-gold);">
           <strong>🎁 Квест выполнен!</strong> ${s.claimedQuests.map(q => escapeHtml(q)).join(' · ')}
         </div>`
      : '';

    const timeNote = s.cfg && s.cfg.timed
      ? `<div style="font-size:13px;font-weight:800;color:var(--duo-purple-text);margin-bottom:12px;">⏱️ Время прохождения: ${formatTimer(s.elapsedSec)}</div>`
      : '';

    return `
      <div class="lesson-interlude">
        <div class="confetti-layer" aria-hidden="true">${confettiPieces}</div>
        <div class="interlude-icon">${isLeg ? '🏆' : '🎉'}</div>
        <div class="interlude-title">${isLeg ? 'Легендарный уровень пройден!' : 'Урок пройден!'}</div>
        <div class="interlude-sub">${escapeHtml(s.cfg.title || 'Отличная работа на пути к экзамену!')} · Сердца: ❤️ ${heartsTxt}</div>
        ${timeNote}
        ${questsNote}
        <div class="celebrate-stats">
          <div class="cel-card cel-card-xp">
            <div class="cel-card-head">Всего XP</div>
            <div class="cel-card-val">+${totalXp}</div>
          </div>
          <div class="cel-card cel-card-acc">
            <div class="cel-card-head">Точность</div>
            <div class="cel-card-val">${acc}%</div>
          </div>
          <div class="cel-card cel-card-combo">
            <div class="cel-card-head">Серия</div>
            <div class="cel-card-val">🔥 ×${s.maxCombo}</div>
          </div>
        </div>
        <button id="btn-celebrate-continue" class="btn-3d btn-block ${isLeg ? 'btn-gold' : 'btn-green'}" type="button">
          Продолжить
        </button>
      </div>
    `;
  }

  function renderLesson() {
    if (!activeSession) return;
    const overlay = document.getElementById('lesson-overlay');
    if (!overlay) return;

    let innerHtml = '';
    if (activeSession.phase === 'review-intro') {
      innerHtml = renderReviewIntroHtml();
    } else if (activeSession.phase === 'out-of-hearts') {
      innerHtml = renderOutOfHeartsHtml();
    } else if (activeSession.phase === 'celebrate') {
      innerHtml = renderCelebrateHtml();
    } else {
      const ex = currentExercise();
      const es = activeSession.exState;
      innerHtml = `
        ${renderHeaderHtml()}
        ${renderExerciseBodyHtml(ex, es)}
        ${renderFooterOrDrawerHtml(ex, es)}
      `;
    }

    overlay.innerHTML = `<div class="lesson-container">${innerHtml}</div>`;
    bindLessonEvents();
  }

  function selectMcqOption(idx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked) return;
    es.selectedIdx = idx;
    hapticImpact('light');
    renderLesson();
  }

  function selectSolveFormulaOption(idx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.type !== 'solve_steps' || es.step !== 1 || es.step1Checked) return;
    es.step1SelectedIdx = idx;
    hapticImpact('light');
    renderLesson();
  }

  function handleSolveSlotTap(slotIdx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.type !== 'solve_steps' || es.step !== 2 || es.step2Checked) return;
    if (slotIdx < 0 || slotIdx >= es.slots.length) return;
    if (es.slotAssignments[slotIdx] !== null && es.slotAssignments[slotIdx] !== undefined) {
      // Clear filled slot back to bank and focus it
      es.slotAssignments[slotIdx] = null;
      es.activeSlotIdx = slotIdx;
    } else {
      es.activeSlotIdx = slotIdx;
    }
    hapticImpact('light');
    renderLesson();
  }

  function handleSolveBankTap(bankIdx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.type !== 'solve_steps' || es.step !== 2 || es.step2Checked) return;
    if (es.slotAssignments.includes(bankIdx)) return;

    let targetSlot = es.activeSlotIdx;
    if (
      targetSlot < 0 ||
      targetSlot >= es.slots.length ||
      (es.slotAssignments[targetSlot] !== null && es.slotAssignments[targetSlot] !== undefined)
    ) {
      targetSlot = es.slotAssignments.findIndex(v => v === null || v === undefined);
    }
    if (targetSlot < 0) return;

    es.slotAssignments[targetSlot] = bankIdx;

    // Auto-advance activeSlotIdx to next empty slot
    let nextEmpty = -1;
    for (let offset = 1; offset <= es.slots.length; offset++) {
      const cand = (targetSlot + offset) % es.slots.length;
      if (es.slotAssignments[cand] === null || es.slotAssignments[cand] === undefined) {
        nextEmpty = cand;
        break;
      }
    }
    es.activeSlotIdx = nextEmpty;
    hapticImpact('light');
    renderLesson();
  }

  function enterSolveStep2() {
    if (!activeSession) return;
    const es = activeSession.exState;
    if (!es || es.type !== 'solve_steps') return;
    es.step = 2;
    es.activeSlotIdx = es.slots.length > 0 ? 0 : -1;
    renderLesson();
    const stage = document.getElementById('lesson-stage');
    if (stage) stage.scrollTop = 0;
  }

  function handleTileBankTap(bankIdx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked || (es.type === 'solve_steps' && es.step1Checked)) return;
    if (!es.selectedBankIndices.includes(bankIdx)) {
      es.selectedBankIndices.push(bankIdx);
      hapticImpact('light');
      renderLesson();
    }
  }

  function handleTileTrayTap(pos) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked || (es.type === 'solve_steps' && es.step1Checked)) return;
    es.selectedBankIndices.splice(pos, 1);
    hapticImpact('light');
    renderLesson();
  }

  function handleOrderBankTap(bankIdx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked) return;
    if (!es.placedOrderIndices.includes(bankIdx)) {
      es.placedOrderIndices.push(bankIdx);
      hapticImpact('light');
      renderLesson();
    }
  }

  function handleOrderSlotTap(slotIdx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked) return;
    if (slotIdx < es.placedOrderIndices.length) {
      es.placedOrderIndices.splice(slotIdx, 1);
      hapticImpact('light');
      renderLesson();
    }
  }

  function handleMatchTap(side, idx) {
    if (!activeSession || activeSession.phase !== 'question') return;
    const es = activeSession.exState;
    if (!es || es.checked || es.matchBusy) return;

    const card = side === 'left' ? es.leftCards[idx] : es.rightCards[idx];
    if (!card || es.matchedIds.has(card.id)) return;

    hapticImpact('light');

    if (side === 'left') {
      es.selectedLeft = (es.selectedLeft === idx) ? null : idx;
    } else {
      es.selectedRight = (es.selectedRight === idx) ? null : idx;
    }

    if (es.selectedLeft !== null && es.selectedRight !== null) {
      const leftCard = es.leftCards[es.selectedLeft];
      const rightCard = es.rightCards[es.selectedRight];

      if (leftCard.id === rightCard.id) {
        es.matchedIds.add(leftCard.id);
        es.selectedLeft = null;
        es.selectedRight = null;
        hapticNotify('success');

        const ex = currentExercise();
        if (es.matchedIds.size >= (ex.pairs || []).length) {
          const flawless = es.matchErrors <= 1;
          submitAnswer(flawless);
          return;
        }
        renderLesson();
      } else {
        es.matchErrors += 1;
        es.matchBusy = true;
        hapticNotify('error');

        const lIdx = es.selectedLeft;
        const rIdx = es.selectedRight;
        renderLesson();

        const lBtn = document.querySelector(`.match-card[data-match-side="left"][data-match-idx="${lIdx}"]`);
        const rBtn = document.querySelector(`.match-card[data-match-side="right"][data-match-idx="${rIdx}"]`);
        if (lBtn) lBtn.classList.add('mismatch');
        if (rBtn) rBtn.classList.add('mismatch');

        setTimeout(() => {
          if (!activeSession || !activeSession.exState) return;
          activeSession.exState.selectedLeft = null;
          activeSession.exState.selectedRight = null;
          activeSession.exState.matchBusy = false;
          renderLesson();
        }, 420);
        return;
      }
    } else {
      renderLesson();
    }
  }

  function evaluateCurrentAnswer() {
    const ex = currentExercise();
    const es = activeSession.exState;
    if (!ex || !es) return;

    if (es.type === 'solve_steps') {
      if (es.step === 1) {
        let step1Ok = false;
        if (es.step1Mode === 'tiles') {
          if (window.PhysExercises && typeof window.PhysExercises.checkTilesAnswer === 'function') {
            step1Ok = !!window.PhysExercises.checkTilesAnswer(ex, es.selectedBankIndices);
          } else {
            const target = Array.isArray(ex.targetTokensHtml) ? ex.targetTokensHtml : [];
            const chosen = es.selectedBankIndices.map(i => es.bankTokens[i]);
            step1Ok = chosen.length === target.length &&
              chosen.every((tok, i) => normalizeHtmlToken(tok) === normalizeHtmlToken(target[i]));
          }
        } else {
          step1Ok = es.step1SelectedIdx === ex.correctFormulaIdx;
        }

        es.step1Checked = true;
        es.step1Correct = step1Ok;

        if (step1Ok) {
          hapticNotify('success');
          enterSolveStep2();
        } else {
          es.hadError = true;
          hapticNotify('error');
          if (window.PhysState && typeof window.PhysState.loseHeart === 'function') {
            const stNow = getStateSafe();
            if (!stNow.infiniteHearts) {
              window.PhysState.loseHeart();
            }
          }
          if (activeSession.callbacks && typeof activeSession.callbacks.onStateChange === 'function') {
            activeSession.callbacks.onStateChange();
          }
          renderLesson();
          const fb = document.getElementById('solve-step1-feedback');
          if (fb && typeof fb.scrollIntoView === 'function') {
            fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
        return;
      }

      // Stage 2: Check number substitution slots
      const pickedValuesHtml = es.slotAssignments.map(bIdx => (bIdx !== null && bIdx !== undefined ? es.bankValues[bIdx] : ''));
      let step2Ok = false;
      if (window.PhysExercises && typeof window.PhysExercises.checkSubstitutionSlots === 'function') {
        step2Ok = !!window.PhysExercises.checkSubstitutionSlots(ex, pickedValuesHtml);
      } else {
        step2Ok = es.slots.length > 0 && es.slots.every((sl, i) => isSlotValueMatch(pickedValuesHtml[i], sl.correctHtml));
      }

      es.step2Checked = true;
      es.step2Correct = step2Ok;

      const overallCorrect = step2Ok && !es.hadError;
      submitAnswer(overallCorrect, { skipHeartLoss: es.hadError });
      return;
    }

    let correct = false;
    if (es.type === 'mcq') {
      correct = es.selectedIdx === ex.correctIdx;
    } else if (es.type === 'tiles') {
      if (window.PhysExercises && typeof window.PhysExercises.checkTilesAnswer === 'function') {
        correct = !!window.PhysExercises.checkTilesAnswer(ex, es.selectedBankIndices);
      } else {
        const target = Array.isArray(ex.targetTokensHtml) ? ex.targetTokensHtml : [];
        const chosen = es.selectedBankIndices.map(i => es.bankTokens[i]);
        correct = chosen.length === target.length &&
          chosen.every((tok, i) => normalizeHtmlToken(tok) === normalizeHtmlToken(target[i]));
      }
    } else if (es.type === 'order') {
      const pickedOrig = es.placedOrderIndices.map(i => es.orderBank[i].origIdx);
      if (window.PhysExercises && typeof window.PhysExercises.checkOrderAnswer === 'function') {
        correct = !!window.PhysExercises.checkOrderAnswer(ex, pickedOrig);
      } else {
        const target = Array.isArray(ex.stepsHtml) ? ex.stepsHtml : [];
        const chosen = es.placedOrderIndices.map(i => es.orderBank[i].html);
        correct = chosen.length === target.length &&
          chosen.every((step, i) => normalizeHtmlToken(step) === normalizeHtmlToken(target[i]));
      }
    }

    submitAnswer(correct);
  }

  function submitAnswer(correct, opts) {
    const s = activeSession;
    const ex = currentExercise();
    const es = s.exState;
    if (!ex || !es) return;
    const skipHeartLoss = !!(opts && opts.skipHeartLoss);

    es.checked = true;
    s.totalAnswered += 1;

    if (!s.inMistakeReview) {
      s.firstPassDone += 1;
      if (correct) s.firstPassCorrect += 1;
    }

    if (correct) {
      s.combo += 1;
      if (s.combo > s.maxCombo) s.maxCombo = s.combo;
      hapticNotify('success');
    } else {
      s.combo = 0;
      hapticNotify('error');
      // Queue for end-of-lesson mistake review (deduped)
      if (!s.inMistakeReview) {
        if (!s.missedForReview.some(m => m._qIdx === ex._qIdx)) {
          s.missedForReview.push(Object.assign({}, ex));
        }
      } else {
        // Re-append once more inside mistake review so student solves it cleanly
        const retryCount = (ex._retryCount || 0) + 1;
        if (retryCount <= 2) {
          s.queue.push(Object.assign({}, ex, { _retryCount: retryCount }));
        }
      }
    }

    let xpDelta = 0;
    if (window.PhysState && typeof window.PhysState.recordAnswer === 'function') {
      const beforeXp = getStateSafe().xp || 0;
      const recRes = window.PhysState.recordAnswer({
        key: ex.key || ex.id,
        courseId: ex.courseId || s.cfg.courseId || 'tasks_typical',
        secIdx: ex.secIdx || s.cfg.secIdx || 1,
        kind: ex.kind || ex.type,
        refId: ex.refId != null ? ex.refId : ex.id,
        correct: correct,
        combo: s.combo,
        isPractice: !!s.cfg.isMistakesDrill,
        isRetry: !!s.inMistakeReview
      });
      const afterXp = getStateSafe().xp || 0;
      if (recRes && typeof recRes === 'object') {
        xpDelta = typeof recRes.xpDelta === 'number'
          ? recRes.xpDelta
          : (typeof recRes.totalXpAdded === 'number' ? recRes.totalXpAdded : Math.max(0, afterXp - beforeXp));
        const qList = Array.isArray(recRes.questRewards)
          ? recRes.questRewards
          : (Array.isArray(recRes.newlyCompletedQuests) ? recRes.newlyCompletedQuests : []);
        qList.forEach(q => {
          const rw = q && (q.rewardXp != null ? q.rewardXp : (q.reward || q.xp || 0));
          const label = typeof q === 'string'
            ? q
            : (q && (q.title || q.label) ? `${q.title || q.label} (+${rw} XP)` : '');
          if (label && !s.claimedQuests.includes(label)) {
            s.claimedQuests.push(label);
            if (typeof rw === 'number') s.bonusXp += rw;
          }
        });
      } else if (typeof recRes === 'number') {
        xpDelta = recRes;
      } else {
        xpDelta = Math.max(0, afterXp - beforeXp);
      }
    } else if (correct) {
      xpDelta = 10 + Math.min(s.combo, 5) * 2;
    }

    s.sessionXp += xpDelta;

    if (!correct && !skipHeartLoss && window.PhysState && typeof window.PhysState.loseHeart === 'function') {
      const stNow = getStateSafe();
      if (!stNow.infiniteHearts) {
        window.PhysState.loseHeart();
      }
    }

    if (s.callbacks && typeof s.callbacks.onStateChange === 'function') {
      s.callbacks.onStateChange();
    }

    s.lastResult = { correct, xpDelta };
    s.phase = 'feedback';
    renderLesson();
  }

  function advanceAfterFeedback() {
    const s = activeSession;
    if (!s) return;

    // Check out-of-hearts guard when strict mode is active
    const st = getStateSafe();
    if (!st.infiniteHearts && st.hearts <= 0) {
      s.phase = 'out-of-hearts';
      renderLesson();
      return;
    }

    s.cursor += 1;
    if (s.cursor < s.queue.length) {
      prepareExerciseState();
      renderLesson();
      return;
    }

    // End of main queue — check if mistake review needed!
    if (!s.inMistakeReview && s.missedForReview.length > 0) {
      s.phase = 'review-intro';
      renderLesson();
      return;
    }

    // Lesson complete!
    finishLessonAndCelebrate();
  }

  function finishLessonAndCelebrate() {
    const s = activeSession;
    if (!s) return;

    const totalMain = Math.max(1, s.mainQueue.length);
    const acc = Math.round((s.firstPassCorrect / totalMain) * 100);
    const isLeg = !!(s.cfg && s.cfg.legendary);
    const nodeId = s.cfg && s.cfg.nodeId;

    if (window.PhysState && typeof window.PhysState.completeNode === 'function') {
      const beforeXp = getStateSafe().xp || 0;
      const compRes = window.PhysState.completeNode(nodeId || null, {
        acc: acc,
        legendary: isLeg,
        xpEarned: s.sessionXp,
        courseId: s.cfg.courseId,
        secIdx: s.cfg.secIdx,
        isPractice: !nodeId
      });
      const afterXp = getStateSafe().xp || 0;
      if (compRes && typeof compRes === 'object') {
        if (typeof compRes.totalAddedXp === 'number') s.bonusXp += compRes.totalAddedXp;
        else if (typeof compRes.bonusXp === 'number') s.bonusXp += compRes.bonusXp;
        else if (afterXp > beforeXp) s.bonusXp += (afterXp - beforeXp);
        const qList = Array.isArray(compRes.questRewards)
          ? compRes.questRewards
          : (Array.isArray(compRes.newlyCompletedQuests) ? compRes.newlyCompletedQuests : []);
        qList.forEach(q => {
          const rw = q && (q.rewardXp != null ? q.rewardXp : (q.reward || q.xp || 0));
          const label = typeof q === 'string'
            ? q
            : (q && (q.title || q.label) ? `${q.title || q.label} (+${rw} XP)` : '');
          if (label && !s.claimedQuests.includes(label)) s.claimedQuests.push(label);
        });
      } else if (afterXp > beforeXp) {
        s.bonusXp += (afterXp - beforeXp);
      }
    }

    s.finalSummary = {
      nodeId: nodeId,
      acc: acc,
      xpEarned: s.sessionXp + s.bonusXp,
      maxCombo: s.maxCombo,
      legendary: isLeg
    };

    if (s.callbacks && typeof s.callbacks.onStateChange === 'function') {
      s.callbacks.onStateChange();
    }

    hapticNotify('success');
    s.phase = 'celebrate';
    renderLesson();
  }

  function bindLessonEvents() {
    const overlay = document.getElementById('lesson-overlay');
    if (!overlay || !activeSession) return;

    const closeBtn = document.getElementById('lesson-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => closeLesson(false));
    }

    const hintBtn = document.getElementById('btn-hint-toggle');
    if (hintBtn) {
      hintBtn.addEventListener('click', () => {
        activeSession.exState.hintOpen = !activeSession.exState.hintOpen;
        hapticImpact('light');
        renderLesson();
      });
    }

    // Figure lightbox clicks
    overlay.querySelectorAll('[data-lightbox-src]').forEach(el => {
      el.addEventListener('click', () => {
        const src = el.getAttribute('data-lightbox-src');
        const cap = el.getAttribute('data-lightbox-cap') || '';
        if (activeSession.callbacks && typeof activeSession.callbacks.onOpenLightbox === 'function') {
          activeSession.callbacks.onOpenLightbox(src, cap);
        }
      });
    });

    // MCQ options
    overlay.querySelectorAll('[data-mcq-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectMcqOption(parseInt(btn.getAttribute('data-mcq-idx'), 10));
      });
    });

    // Solve Steps (Stage 1 formula pick + proceed to Stage 2 + Stage 2 slots & bank)
    overlay.querySelectorAll('[data-solve-formula-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectSolveFormulaOption(parseInt(btn.getAttribute('data-solve-formula-idx'), 10));
      });
    });
    const gotoStep2Btn = document.getElementById('btn-solve-goto-step2');
    if (gotoStep2Btn) {
      gotoStep2Btn.addEventListener('click', () => {
        hapticImpact('medium');
        enterSolveStep2();
      });
    }
    overlay.querySelectorAll('[data-solve-slot]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleSolveSlotTap(parseInt(btn.getAttribute('data-solve-slot'), 10));
      });
    });
    overlay.querySelectorAll('[data-solve-bank]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleSolveBankTap(parseInt(btn.getAttribute('data-solve-bank'), 10));
      });
    });
    const slotsClearBtn = document.getElementById('btn-solve-slots-clear');
    if (slotsClearBtn) {
      slotsClearBtn.addEventListener('click', () => {
        const es = activeSession.exState;
        es.slotAssignments = es.slots.map(() => null);
        es.activeSlotIdx = es.slots.length > 0 ? 0 : -1;
        hapticImpact('light');
        renderLesson();
      });
    }

    // Tiles
    overlay.querySelectorAll('[data-bank-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleTileBankTap(parseInt(btn.getAttribute('data-bank-idx'), 10));
      });
    });
    overlay.querySelectorAll('[data-tray-pos]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleTileTrayTap(parseInt(btn.getAttribute('data-tray-pos'), 10));
      });
    });
    const tilesClear = document.getElementById('btn-tiles-clear');
    if (tilesClear) {
      tilesClear.addEventListener('click', () => {
        activeSession.exState.selectedBankIndices = [];
        hapticImpact('light');
        renderLesson();
      });
    }

    // Match Madness
    overlay.querySelectorAll('[data-match-side]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleMatchTap(btn.getAttribute('data-match-side'), parseInt(btn.getAttribute('data-match-idx'), 10));
      });
    });

    // Order the Plan
    overlay.querySelectorAll('[data-order-bank]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleOrderBankTap(parseInt(btn.getAttribute('data-order-bank'), 10));
      });
    });
    overlay.querySelectorAll('[data-order-slot]').forEach(slot => {
      slot.addEventListener('click', () => {
        handleOrderSlotTap(parseInt(slot.getAttribute('data-order-slot'), 10));
      });
    });
    const orderClear = document.getElementById('btn-order-clear');
    if (orderClear) {
      orderClear.addEventListener('click', () => {
        activeSession.exState.placedOrderIndices = [];
        hapticImpact('light');
        renderLesson();
      });
    }

    // Self-check
    const revealBtn = document.getElementById('btn-selfcheck-reveal');
    if (revealBtn) {
      revealBtn.addEventListener('click', () => {
        activeSession.exState.revealed = true;
        hapticImpact('light');
        renderLesson();
      });
    }
    const repeatBtn = document.getElementById('btn-selfcheck-repeat');
    if (repeatBtn) {
      repeatBtn.addEventListener('click', () => submitAnswer(false));
    }
    const knowBtn = document.getElementById('btn-selfcheck-know');
    if (knowBtn) {
      knowBtn.addEventListener('click', () => submitAnswer(true));
    }

    // Check / Next buttons
    const checkBtn = document.getElementById('btn-lesson-check');
    if (checkBtn) {
      checkBtn.addEventListener('click', () => evaluateCurrentAnswer());
    }
    const nextBtn = document.getElementById('btn-lesson-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => advanceAfterFeedback());
    }

    // Review intro
    const startReviewBtn = document.getElementById('btn-start-review');
    if (startReviewBtn) {
      startReviewBtn.addEventListener('click', () => {
        activeSession.inMistakeReview = true;
        activeSession.queue = activeSession.missedForReview.slice();
        activeSession.missedForReview = [];
        activeSession.cursor = 0;
        prepareExerciseState();
        renderLesson();
      });
    }

    // Out-of-hearts buttons
    const infBtn = document.getElementById('btn-enable-inf-hearts');
    if (infBtn) {
      infBtn.addEventListener('click', () => {
        if (window.PhysState) {
          const st = getStateSafe();
          if (!st.infiniteHearts && typeof window.PhysState.toggleInfiniteHearts === 'function') {
            window.PhysState.toggleInfiniteHearts();
          }
          if (typeof window.PhysState.refillHearts === 'function') {
            window.PhysState.refillHearts();
          }
        }
        if (activeSession.callbacks && typeof activeSession.callbacks.onStateChange === 'function') {
          activeSession.callbacks.onStateChange();
        }
        advanceAfterFeedback();
      });
    }
    const exitNoHearts = document.getElementById('btn-exit-no-hearts');
    if (exitNoHearts) {
      exitNoHearts.addEventListener('click', () => closeLesson(false));
    }

    // Celebrate continue
    const contBtn = document.getElementById('btn-celebrate-continue');
    if (contBtn) {
      contBtn.addEventListener('click', () => closeLesson(true));
    }
  }

  window.PhysLessonUI = {
    start: start,
    close: function () { closeLesson(false); },
    isOpen: function () { return !!activeSession; }
  };
})();

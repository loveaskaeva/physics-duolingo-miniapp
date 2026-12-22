/* ==========================================================================
   Duolingo Physics Mini App — Main App Controller
   5 Courses, 4 Tabs (Path, 2-Day Sprint, Practice Hub, Profile), Deep Links
   ========================================================================== */
(function () {
  'use strict';

  const COURSES = {
    tasks_typical: {
      id: 'tasks_typical',
      icon: '⚡',
      shortLabel: 'Типовые (54)',
      fullLabel: 'Типовые задачи (54)',
      kind: 'tasks'
    },
    formulas_54: {
      id: 'formulas_54',
      icon: '📐',
      shortLabel: '54 формулы',
      fullLabel: '54 формулы (запоминание)',
      kind: 'formulas'
    },
    tasks_all: {
      id: 'tasks_all',
      icon: '📚',
      shortLabel: 'Все задачи (246)',
      fullLabel: 'Все задачи (246)',
      kind: 'tasks'
    },
    theory_short: {
      id: 'theory_short',
      icon: '🎯',
      shortLabel: 'Крат. теория (46)',
      fullLabel: 'Краткая теория (46)',
      kind: 'theory'
    },
    theory_full: {
      id: 'theory_full',
      icon: '📖',
      shortLabel: 'Вся теория (46)',
      fullLabel: 'Вся теория (46)',
      kind: 'theory'
    }
  };

  const SECTION_ICONS = { 1: '🌈', 2: '🔥', 3: '⚛️', 4: '☢️' };
  const SECTION_COLORS = { 1: '#1CB0F6', 2: '#FF9600', 3: '#CE82FF', 4: '#58CC02' };
  const NODE_OFFSETS = [0, 40, 56, 16, -38, -54, -18];
  const THEME_STORAGE_KEY = 'phys_duo_theme_v1';

  const DATASETS = {
    tasks_typical: null,
    formulas_54: null,
    tasks_all: null,
    theory_short: null,
    theory_full: null
  };
  const LOADING_PROMISES = {};

  let activeTab = 'path';
  let practiceFormulaSec = 'all';
  let practiceExamSec = 'all';
  let searchQuery = '';
  let searchCategory = 'all';
  let toastTimer = null;
  let examTimerInterval = null;
  let examSecondsLeft = 900;
  let examTimerRunning = false;
  let currentExamSim = null;

  function getTg() {
    return (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
  }

  function haptic(style) {
    try {
      const tg = getTg();
      if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.impactOccurred === 'function') {
        tg.HapticFeedback.impactOccurred(style || 'light');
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

  function stripHtml(html) {
    return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function formatVarsLine(varsHtml) {
    if (!varsHtml) return '';
    const plain = stripHtml(varsHtml).toLowerCase();
    if (plain.startsWith('где:') || plain.startsWith('где ')) {
      return varsHtml;
    }
    return `<strong>где:</strong> ${varsHtml}`;
  }

  function pluralFormulas(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} формула`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} формулы`;
    return `${n} формул`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast-bar');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2600);
  }

  /* ========================================================================
     Theme Management (Telegram auto + manual toggle)
     ======================================================================== */
  function isDarkMode() {
    return document.body.classList.contains('tg-dark');
  }

  function applyTheme(dark, persist) {
    document.body.classList.toggle('tg-dark', !!dark);
    if (persist) {
      try { localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light'); } catch (_) {}
      if (window.PhysState && typeof window.PhysState.setTheme === 'function') {
        window.PhysState.setTheme(dark ? 'dark' : 'light');
      }
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', dark ? '#131F24' : '#58CC02');
    }
  }

  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_STORAGE_KEY); } catch (_) {}
    if (!saved && window.PhysState && typeof window.PhysState.get === 'function') {
      const stTheme = window.PhysState.get().theme;
      if (stTheme === 'dark' || stTheme === 'light') saved = stTheme;
    }
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved === 'dark', false);
    } else {
      const tg = getTg();
      const prefersDark = tg ? (tg.colorScheme === 'dark') :
        (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      applyTheme(prefersDark, false);
    }

    const tg = getTg();
    if (tg && typeof tg.onEvent === 'function') {
      try {
        tg.onEvent('themeChanged', () => {
          let manual = null;
          try { manual = localStorage.getItem(THEME_STORAGE_KEY); } catch (_) {}
          if (!manual) {
            applyTheme(tg.colorScheme === 'dark', false);
            if (activeTab === 'profile') renderProfileTab();
          }
        });
      } catch (_) {}
    }
  }

  /* ========================================================================
     Dataset Loader
     ======================================================================== */
  function loadCourse(courseId) {
    if (!COURSES[courseId]) return Promise.resolve(null);
    if (DATASETS[courseId]) return Promise.resolve(DATASETS[courseId]);
    if (LOADING_PROMISES[courseId]) return LOADING_PROMISES[courseId];

    LOADING_PROMISES[courseId] = fetch(`data/${courseId}.json`)
      .then(resp => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${courseId}`);
        return resp.json();
      })
      .then(data => {
        DATASETS[courseId] = data;
        delete LOADING_PROMISES[courseId];
        return data;
      })
      .catch(err => {
        delete LOADING_PROMISES[courseId];
        console.error('Failed to load course:', courseId, err);
        return null;
      });
    return LOADING_PROMISES[courseId];
  }

  function ensureCoreDatasets() {
    return Promise.all([
      loadCourse('tasks_typical'),
      loadCourse('formulas_54'),
      loadCourse('theory_short')
    ]);
  }

  /* ========================================================================
     Header & Navigation Sync
     ======================================================================== */
  function updateHeaderAndBadges() {
    const st = window.PhysState.get();
    const courseMeta = COURSES[st.activeCourse] || COURSES.tasks_typical;

    const iconEl = document.getElementById('header-course-icon');
    const lblEl = document.getElementById('header-course-label');
    if (iconEl) iconEl.textContent = courseMeta.icon;
    if (lblEl) lblEl.textContent = courseMeta.shortLabel;

    document.querySelectorAll('.course-option').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-course') === courseMeta.id);
    });

    const streakEl = document.getElementById('hdr-streak');
    const xpEl = document.getElementById('hdr-xp');
    const heartsEl = document.getElementById('hdr-hearts');
    if (streakEl) streakEl.textContent = String(st.streak || 0);
    if (xpEl) xpEl.textContent = String(st.xp || 0);
    if (heartsEl) heartsEl.textContent = st.infiniteHearts ? '∞' : String(st.hearts);

    const mDot = document.getElementById('nav-mistakes-dot');
    const mCount = Array.isArray(st.mistakes) ? st.mistakes.length : 0;
    if (mDot) {
      if (mCount > 0) {
        mDot.textContent = mCount > 99 ? '99+' : String(mCount);
        mDot.classList.remove('hidden');
      } else {
        mDot.classList.add('hidden');
      }
    }
  }

  function switchTab(tabName) {
    if (!['path', 'plan', 'practice', 'profile'].includes(tabName)) tabName = 'path';
    activeTab = tabName;

    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
    });

    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList.toggle('hidden', panel.getAttribute('data-panel') !== tabName);
    });

    const loader = document.getElementById('loading-view');
    if (loader) loader.classList.add('hidden');

    if (tabName === 'path') renderPathTab();
    else if (tabName === 'plan') renderPlanTab();
    else if (tabName === 'practice') renderPracticeTab();
    else if (tabName === 'profile') renderProfileTab();
  }

  function closeCourseDropdown() {
    const dd = document.getElementById('course-dropdown');
    const btn = document.getElementById('btn-course-switcher');
    if (dd) dd.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function selectCourse(courseId) {
    if (!COURSES[courseId]) return;
    closeCourseDropdown();
    haptic('light');
    window.PhysState.setCourse(courseId);
    updateHeaderAndBadges();

    loadCourse(courseId).then(data => {
      if (!data) {
        showToast('Не удалось загрузить данные курса');
        return;
      }
      if (activeTab === 'path') {
        renderPathTab();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        switchTab('path');
      }
    });
  }

  /* ========================================================================
     Lesson Launchers (Integrating with window.PhysExercises & window.PhysLessonUI)
     ======================================================================== */
  function normalizeExercisesResult(built) {
    if (Array.isArray(built)) return built;
    if (built && Array.isArray(built.exercises)) return built.exercises;
    return [];
  }

  function launchLesson(config) {
    const exercises = normalizeExercisesResult(config.exercises);
    if (!exercises.length) {
      showToast('Пока нет заданий для этого режима');
      return;
    }

    const st = window.PhysState.get();
    if (!st.infiniteHearts && st.hearts <= 0) {
      openHeartsModal();
      showToast('Восстанови сердца или включи ∞ перед стартом!');
      return;
    }

    window.PhysLessonUI.start(Object.assign({}, config, { exercises }), {
      onStateChange: function () {
        updateHeaderAndBadges();
      },
      onOpenLightbox: function (src, cap) {
        openLightbox(src, cap);
      },
      onFinish: function () {
        updateHeaderAndBadges();
        renderActiveTab();
      },
      onClose: function () {
        updateHeaderAndBadges();
        renderActiveTab();
      }
    });
  }

  function renderActiveTab() {
    if (activeTab === 'path') renderPathTab();
    else if (activeTab === 'plan') renderPlanTab();
    else if (activeTab === 'practice') renderPracticeTab();
    else if (activeTab === 'profile') renderProfileTab();
  }

  function startMicroLesson(courseId, secIdx, subLessonId, title, legendary) {
    loadCourse(courseId).then(courseData => {
      if (!courseData) return showToast('Курс ещё загружается…');
      const built = window.PhysExercises.buildMicroLesson(courseData, secIdx, subLessonId, { legendary: !!legendary });
      launchLesson({
        title: title,
        nodeId: subLessonId,
        courseId: courseId,
        secIdx: secIdx,
        legendary: !!legendary,
        exercises: built
      });
    });
  }

  function getFullSectionNodeId(courseId, secIdx) {
    if (window.PhysState && typeof window.PhysState.getNodeIdFullSection === 'function') {
      return window.PhysState.getNodeIdFullSection(courseId, secIdx);
    }
    return `${courseId}_s${secIdx}_full`;
  }

  function startFullSectionLesson(courseId, secIdx, legendary) {
    loadCourse(courseId).then(courseData => {
      if (!courseData) return showToast('Курс ещё загружается…');
      const sec = (courseData.sections || []).find(s => s.secIdx === secIdx);
      const secName = sec ? sec.full : `Раздел ${secIdx}`;
      const built = window.PhysExercises.buildFullSectionLesson(courseData, secIdx, { legendary: !!legendary });
      launchLesson({
        title: `${legendary ? '🏆 Легендарный: ' : '⚡ '}${secName}`,
        nodeId: getFullSectionNodeId(courseId, secIdx),
        courseId: courseId,
        secIdx: secIdx,
        legendary: !!legendary,
        exercises: built
      });
    });
  }

  function startMistakesDrill() {
    const st = window.PhysState.get();
    const mistakes = st.mistakes || [];
    if (!mistakes.length) {
      showToast('Ошибок нет! 🎉');
      return;
    }
    const neededCourses = Array.from(new Set(['tasks_typical', 'formulas_54', 'theory_short'].concat(mistakes.map(m => m.courseId).filter(Boolean))));
    Promise.all(neededCourses.map(loadCourse)).then(() => {
      const built = window.PhysExercises.buildMistakesLesson(DATASETS);
      launchLesson({
        title: '🔴 Разбор ошибок',
        nodeId: null,
        courseId: st.activeCourse,
        secIdx: 1,
        isMistakesDrill: true,
        exercises: built
      });
    });
  }

  function startFormulaBlitz(secIdxOrAll) {
    Promise.all([loadCourse('formulas_54'), loadCourse('theory_short')]).then(([f54, thShort]) => {
      const src = f54 || thShort;
      if (!src) return showToast('Не удалось загрузить базу 54 формул');
      const built = window.PhysExercises.buildFormulaBlitzLesson(src, secIdxOrAll);
      const label = secIdxOrAll === 'all' ? 'Все разделы' : `Раздел ${secIdxOrAll}`;
      launchLesson({
        title: `⚡ Блиц 54 формул · ${label}`,
        nodeId: null,
        courseId: f54 ? 'formulas_54' : 'theory_short',
        secIdx: secIdxOrAll === 'all' ? 1 : Number(secIdxOrAll),
        exercises: built
      });
    });
  }

  function startConstantsMatch() {
    loadCourse('tasks_typical').then(tasksTyp => {
      if (!tasksTyp) return showToast('Не удалось загрузить константы');
      const built = window.PhysExercises.buildConstantsMatchLesson(tasksTyp);
      launchLesson({
        title: '🔢 Match Madness: Константы и СИ',
        nodeId: 'practice_constants',
        courseId: 'tasks_typical',
        secIdx: 1,
        timed: true,
        exercises: built
      });
    });
  }

  /* ========================================================================
     Tab 1: Duolingo Winding Path
     ======================================================================== */
  function renderPathTab() {
    const container = document.getElementById('tab-path');
    if (!container) return;

    const st = window.PhysState.get();
    const courseId = st.activeCourse || 'tasks_typical';
    const courseData = DATASETS[courseId];

    if (!courseData) {
      container.innerHTML = `<div class="loading-view"><div class="owl-loader">🦉</div><div class="loading-title">Загружаем курс…</div></div>`;
      loadCourse(courseId).then(d => {
        if (d && activeTab === 'path') renderPathTab();
      });
      return;
    }

    const completedNodes = st.completedNodes || {};
    const sections = courseData.sections || [];
    const courseMeta = COURSES[courseId] || COURSES.tasks_typical;

    // Find first incomplete subLesson for "СТАРТ" tag & quick resume
    let firstNextSub = null;
    let totalSub = 0;
    let doneSub = 0;
    sections.forEach(sec => {
      (sec.subLessons || []).forEach(sub => {
        totalSub += 1;
        if (completedNodes[sub.id]) {
          doneSub += 1;
        } else if (!firstNextSub) {
          firstNextSub = { secIdx: sec.secIdx, sub: sub };
        }
      });
    });

    const isFormulasCourse = courseId === 'formulas_54';
    const introSubText = isFormulasCourse
      ? `Пройдено уроков: ${doneSub} / ${totalSub} · 54 формулы · 5 режимов запоминания`
      : `Пройдено уроков: ${doneSub} / ${totalSub} · Все 4 раздела открыты`;
    const introHtml = `
      <div class="path-intro-card">
        <div class="path-intro-text">
          <div class="path-intro-title">${courseMeta.icon} ${escapeHtml(courseData.title || courseMeta.fullLabel)}</div>
          <div class="path-intro-sub">${introSubText}</div>
        </div>
        ${firstNextSub ? `
          <button class="btn-3d btn-sm btn-green" data-action="quick-resume"
                  data-sec="${firstNextSub.secIdx}" data-sub="${escapeHtml(firstNextSub.sub.id)}"
                  data-title="${escapeHtml(firstNextSub.sub.title)}" type="button">
            ▶ Старт
          </button>
        ` : `<span class="pill-tag pill-gold">🏆 100%</span>`}
      </div>
    `;

    let globalNodeIdx = 0;
    const sectionsHtml = sections.map(sec => {
      const prog = window.PhysState.getSectionProgress(courseData, sec.secIdx) || { done: 0, total: 1, pct: 0, legendary: false };
      const fullId = getFullSectionNodeId(courseId, sec.secIdx);
      const fullNodeDone = !!(prog.fullDone || completedNodes[fullId]);
      const fullNodeLeg = !!(completedNodes[fullId] && completedNodes[fullId].legendary);

      const secFormulasCount = isFormulasCourse
        ? (Array.isArray(courseData.formulas54)
            ? courseData.formulas54.filter(f => Number(f.secIdx) === Number(sec.secIdx)).length
            : (sec.subLessons || []).reduce((acc, u) => acc + (Array.isArray(u.formulaIds) ? u.formulaIds.length : 0), 0))
        : 0;
      const bannerDayText = isFormulasCourse && secFormulasCount > 0
        ? `${sec.daySlot || `Раздел ${sec.secIdx}`} · ${pluralFormulas(secFormulasCount)}`
        : (sec.daySlot || `Раздел ${sec.secIdx}`);

      const nodesHtml = (sec.subLessons || []).map(sub => {
        const offset = NODE_OFFSETS[globalNodeIdx % NODE_OFFSETS.length];
        globalNodeIdx += 1;

        const rec = completedNodes[sub.id];
        const isDone = !!rec;
        const isLeg = !!(rec && rec.legendary);
        const isNext = !!(firstNextSub && firstNextSub.sub.id === sub.id);
        const stars = rec ? (rec.stars || 1) : 0;
        const ringPct = isLeg ? 100 : (isDone ? Math.max(34, Math.round((stars / 3) * 100)) : 0);
        const dashTotal = 2 * Math.PI * 37;
        const dashOff = dashTotal * (1 - ringPct / 100);

        const itemCountText = Array.isArray(sub.formulaIds)
          ? pluralFormulas(sub.formulaIds.length)
          : (Array.isArray(sub.cids)
              ? `${sub.cids.length} констр.`
              : (Array.isArray(sub.tickets) ? `Б. ${sub.tickets[0]}–${sub.tickets[sub.tickets.length - 1]}` : 'Урок'));
        const starsText = isDone ? '★'.repeat(stars) + '☆'.repeat(Math.max(0, 3 - stars)) : '';
        const iconChar = isLeg ? '👑' : (isDone ? '✓' : (isFormulasCourse ? '📐' : (SECTION_ICONS[sec.secIdx] || '⭐')));

        return `
          <div class="path-node-row" style="transform: translateX(${offset}px);">
            ${isNext ? `<div class="node-start-tag">СТАРТ</div>` : ''}
            <div class="node-circle-wrap">
              <svg class="node-ring-svg" viewBox="0 0 82 82" aria-hidden="true">
                <circle class="node-ring-bg" cx="41" cy="41" r="37"></circle>
                ${ringPct > 0 ? `<circle class="node-ring-fg" cx="41" cy="41" r="37" stroke-dasharray="${dashTotal.toFixed(1)}" stroke-dashoffset="${dashOff.toFixed(1)}"></circle>` : ''}
              </svg>
              <button class="path-node-btn sec-btn-${sec.secIdx}${isLeg ? ' node-legendary' : ''}${isNext ? ' node-pulse' : ''}"
                      data-action="sub-lesson"
                      data-sec="${sec.secIdx}"
                      data-sub="${escapeHtml(sub.id)}"
                      data-title="${escapeHtml(sub.title)}"
                      type="button"
                      aria-label="${escapeHtml(sub.title)}">
                <span>${iconChar}</span>
              </button>
              ${isDone && !isLeg ? `
                <button class="node-crown-mini" data-action="sub-legendary"
                        data-sec="${sec.secIdx}" data-sub="${escapeHtml(sub.id)}"
                        data-title="${escapeHtml(sub.title)}"
                        type="button" title="Пройти на Легендарный без подсказок">🏆</button>
              ` : ''}
            </div>
            <div class="node-label">${escapeHtml(sub.title)}</div>
            <div class="node-meta">
              <span>${itemCountText}</span>
              ${starsText ? `<span class="node-stars">${starsText}</span>` : ''}
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="section-block" id="section-block-${sec.secIdx}">
          <div class="section-banner sec-color-${sec.secIdx}">
            <div class="section-banner-top">
              <div>
                <div class="section-banner-day">${escapeHtml(bannerDayText)}</div>
                <div class="section-banner-title">${escapeHtml(sec.full || sec.short)}</div>
              </div>
              <div class="section-banner-pct">${prog.pct}%${fullNodeLeg || prog.legendary ? ' 👑' : ''}</div>
            </div>
            <div class="section-banner-bar">
              <div class="section-banner-bar-fill" style="width:${prog.pct}%"></div>
            </div>
            <div class="section-banner-actions">
              <button class="btn-3d btn-white btn-full-section btn-normal-case"
                      data-action="full-section" data-sec="${sec.secIdx}" type="button">
                ⚡ Весь раздел — 1 урок ${fullNodeDone ? '✓' : ''}
              </button>
              <div class="section-banner-subactions">
                <button class="btn-3d btn-sm btn-gold btn-normal-case"
                        data-action="legendary-section" data-sec="${sec.secIdx}" type="button">
                  🏆 Легендарный
                </button>
                <button class="btn-3d btn-sm btn-glass btn-normal-case"
                        data-action="cheat-section" data-sec="${sec.secIdx}" type="button">
                  📖 Шпаргалка
                </button>
              </div>
            </div>
          </div>

          <div class="path-nodes-track">
            ${nodesHtml}
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = introHtml + sectionsHtml;

    // Bind path click handlers
    container.querySelectorAll('[data-action="quick-resume"], [data-action="sub-lesson"]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('light');
        startMicroLesson(
          courseId,
          parseInt(btn.getAttribute('data-sec'), 10),
          btn.getAttribute('data-sub'),
          btn.getAttribute('data-title'),
          false
        );
      });
    });

    container.querySelectorAll('[data-action="sub-legendary"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        haptic('medium');
        startMicroLesson(
          courseId,
          parseInt(btn.getAttribute('data-sec'), 10),
          btn.getAttribute('data-sub'),
          `🏆 ${btn.getAttribute('data-title')}`,
          true
        );
      });
    });

    container.querySelectorAll('[data-action="full-section"]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('medium');
        startFullSectionLesson(courseId, parseInt(btn.getAttribute('data-sec'), 10), false);
      });
    });

    container.querySelectorAll('[data-action="legendary-section"]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('medium');
        startFullSectionLesson(courseId, parseInt(btn.getAttribute('data-sec'), 10), true);
      });
    });

    container.querySelectorAll('[data-action="cheat-section"]').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('light');
        openSectionCheatSheet(courseData, parseInt(btn.getAttribute('data-sec'), 10));
      });
    });
  }

  /* ========================================================================
     Tab 2: 2-Day Exam Sprint Planner + Daily Quests
     ======================================================================== */
  function normalizeQuestsList(rawQuests) {
    if (Array.isArray(rawQuests)) return rawQuests;
    if (rawQuests && typeof rawQuests === 'object') {
      return Object.keys(rawQuests).map(k => Object.assign({ id: k }, rawQuests[k]));
    }
    return [];
  }

  function renderPlanTab() {
    const container = document.getElementById('tab-plan');
    if (!container) return;

    ensureCoreDatasets().then(() => {
      if (activeTab !== 'plan') return;
      const st = window.PhysState.get();
      const planStatus = window.PhysState.getTwoDayPlanStatus(DATASETS) || {};
      const todayPct = planStatus.todayPct != null ? planStatus.todayPct : (planStatus.today && planStatus.today.pct) || 0;
      const day1Pct = planStatus.day1Pct != null ? planStatus.day1Pct : (planStatus.day1 && planStatus.day1.pct) || 0;
      const day2Pct = planStatus.day2Pct != null ? planStatus.day2Pct : (planStatus.day2 && planStatus.day2.pct) || 0;
      const overallPct = planStatus.overallPct != null
        ? planStatus.overallPct
        : Math.round((todayPct + day1Pct + day2Pct) / 3);

      const quests = normalizeQuestsList(st.dailyQuests);
      const questIcons = { lessons_2: '🎯', xp_80: '⚡', perfect_5: '🔥' };

      const questsHtml = quests.map(q => {
        const cur = q.progress != null ? q.progress : (q.current || 0);
        const goal = q.target || q.goal || 1;
        const pct = Math.min(100, Math.round((cur / goal) * 100));
        const done = !!(q.claimed || q.done || cur >= goal);
        const reward = q.rewardXp != null ? q.rewardXp : (q.reward || q.xp || 25);
        const qIcon = done ? '✅' : (q.icon || questIcons[q.id] || '⭐');
        return `
          <div class="quest-card${done ? ' done' : ''}">
            <div class="quest-icon">${qIcon}</div>
            <div class="quest-body">
              <div class="quest-top">
                <div class="quest-title">${escapeHtml(q.title || q.label || 'Квест дня')}</div>
                <div class="quest-reward">${done ? 'Получено!' : `+${reward} XP`}</div>
              </div>
              <div class="quest-bar-row">
                <div class="progress-track">
                  <div class="progress-fill" style="width:${pct}%;background:${done ? 'var(--duo-green)' : 'var(--duo-gold)'}"></div>
                </div>
                <div class="quest-count">${Math.min(cur, goal)} / ${goal}</div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      const todayObj = planStatus.today || {};
      const todayMeta = todayObj.formulasTotal
        ? `Формулы: ${todayObj.formulasMastered || 0}/${todayObj.formulasTotal} · Карточки: ${todayObj.examSlipsDone || 0}/2 · Константы: ${todayObj.constantsDone ? '✓' : '—'}`
        : 'Разогрейся за 40 минут: 54 базовые формулы, 2 реальные карточки с экзамена и константы СИ.';

      const secPcts = {};
      (planStatus.sections || []).forEach(s => { secPcts[s.secIdx] = s; });

      // Find the 2 real exam-slip tasks
      const examSlips = DATASETS.tasks_typical && Array.isArray(DATASETS.tasks_typical.problems)
        ? DATASETS.tasks_typical.problems.filter(p => p.isExamSlip)
        : [];

      const examSlipsHtml = examSlips.length
        ? examSlips.map(p => {
            const doneMark = (p.id === 'rgr3_140' && todayObj.examSlip140) || (p.id === 'exam_photo' && todayObj.examSlipPhoto);
            return `
            <button class="exam-slip-mini" data-exam-slip-id="${escapeHtml(p.id)}" type="button">
              <span>${doneMark ? '✅' : '★'} ${escapeHtml(p.sourceLabel || p.id)} — ${escapeHtml(stripHtml(p.conditionPlain || p.conditionHtml).slice(0, 52))}…</span>
              <span>Смотреть →</span>
            </button>
          `;
          }).join('')
        : `<div class="day-stage-desc">Карточки с экзамена: РГР №3 №140 и фотоэффект 4,9 эВ</div>`;

      container.innerHTML = `
        <div class="hero-sprint-card">
          <div class="hero-owl-badge">🦉</div>
          <div class="hero-sprint-body">
            <div class="hero-sprint-title">Спринт к экзамену: Сегодня + 2 дня</div>
            <div class="hero-sprint-sub">Общая готовность: <strong>${overallPct}%</strong> · По 2 раздела в день + блиц формул</div>
          </div>
        </div>

        <div class="section-heading">
          <span>🎯 Ежедневные квесты</span>
          <span class="pill-tag pill-orange">Сегодня: +${st.todayXp || 0} XP</span>
        </div>
        ${questsHtml}

        <div class="section-heading" style="margin-top:16px;">
          <span>📅 Дорожная карта на 2 дня</span>
        </div>

        <!-- Stage 0: Today -->
        <div class="day-stage-card">
          <div class="day-stage-head">
            <div class="day-stage-title">🔥 Сегодня · Разгон</div>
            <span class="pill-tag pill-orange">${todayPct}%</span>
          </div>
          <div class="progress-track" style="margin-bottom:8px;">
            <div class="progress-fill" style="width:${todayPct}%;background:var(--duo-orange);"></div>
          </div>
          <div class="day-stage-desc">${escapeHtml(todayMeta)}</div>

          <div class="stage-item-list">
            <button class="btn-3d btn-sm btn-block btn-green btn-normal-case" id="plan-btn-formulas-course" type="button">
              📐 Открыть тренажёр «54 формулы» (4 раздела)
            </button>
            <div class="stage-row-btns">
              <button class="btn-3d btn-sm btn-blue btn-normal-case" id="plan-btn-formulas" type="button">⚡ Блиц 54 формул</button>
              <button class="btn-3d btn-sm btn-purple btn-normal-case" id="plan-btn-constants" type="button">🔢 Константы СИ</button>
            </div>
            <div class="exam-slip-chip-row">
              ${examSlipsHtml}
            </div>
          </div>
        </div>

        <!-- Stage 1: Day 1 -->
        <div class="day-stage-card">
          <div class="day-stage-head">
            <div class="day-stage-title">📘 День 1 · Оптика + МКТ и ТД</div>
            <span class="pill-tag pill-blue">${day1Pct}%</span>
          </div>
          <div class="progress-track" style="margin-bottom:8px;">
            <div class="progress-fill" style="width:${day1Pct}%;background:var(--duo-blue);"></div>
          </div>
          <div class="stage-item-list">
            <div class="stage-row">
              <div class="stage-row-top">
                <span class="stage-row-title">🌈 Утро · Раздел I. Оптика и волны</span>
                <span class="pill-tag pill-blue">${(secPcts[1] && secPcts[1].pct) || 0}%</span>
              </div>
              <div class="stage-row-btns cols-3">
                <button class="btn-3d btn-sm btn-blue btn-normal-case" data-plan-full="tasks_typical" data-sec="1" type="button">⚡ Задачи</button>
                <button class="btn-3d btn-sm btn-green btn-normal-case" data-plan-full="formulas_54" data-sec="1" type="button">📐 Формулы</button>
                <button class="btn-3d btn-sm btn-outline btn-normal-case" data-plan-full="theory_short" data-sec="1" type="button">🎯 Теория</button>
              </div>
            </div>
            <div class="stage-row">
              <div class="stage-row-top">
                <span class="stage-row-title">🔥 Вечер · Раздел II. МКТ и ТД</span>
                <span class="pill-tag pill-orange">${(secPcts[2] && secPcts[2].pct) || 0}%</span>
              </div>
              <div class="stage-row-btns cols-3">
                <button class="btn-3d btn-sm btn-orange btn-normal-case" data-plan-full="tasks_typical" data-sec="2" type="button">⚡ Задачи</button>
                <button class="btn-3d btn-sm btn-green btn-normal-case" data-plan-full="formulas_54" data-sec="2" type="button">📐 Формулы</button>
                <button class="btn-3d btn-sm btn-outline btn-normal-case" data-plan-full="theory_short" data-sec="2" type="button">🎯 Теория</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Stage 2: Day 2 -->
        <div class="day-stage-card">
          <div class="day-stage-head">
            <div class="day-stage-title">🟣 День 2 · Кванты + Ядро + Экзамен</div>
            <span class="pill-tag pill-green">${day2Pct}%</span>
          </div>
          <div class="progress-track" style="margin-bottom:8px;">
            <div class="progress-fill" style="width:${day2Pct}%;background:var(--duo-green);"></div>
          </div>
          <div class="stage-item-list">
            <div class="stage-row">
              <div class="stage-row-top">
                <span class="stage-row-title">⚛️ Утро · Раздел III. Кванты и атом</span>
                <span class="pill-tag pill-blue">${(secPcts[3] && secPcts[3].pct) || 0}%</span>
              </div>
              <div class="stage-row-btns cols-3">
                <button class="btn-3d btn-sm btn-purple btn-normal-case" data-plan-full="tasks_typical" data-sec="3" type="button">⚡ Задачи</button>
                <button class="btn-3d btn-sm btn-green btn-normal-case" data-plan-full="formulas_54" data-sec="3" type="button">📐 Формулы</button>
                <button class="btn-3d btn-sm btn-outline btn-normal-case" data-plan-full="theory_short" data-sec="3" type="button">🎯 Теория</button>
              </div>
            </div>
            <div class="stage-row">
              <div class="stage-row-top">
                <span class="stage-row-title">☢️ Вечер · Раздел IV. Ядро и частицы</span>
                <span class="pill-tag pill-green">${(secPcts[4] && secPcts[4].pct) || 0}%</span>
              </div>
              <div class="stage-row-btns cols-3">
                <button class="btn-3d btn-sm btn-green btn-normal-case" data-plan-full="tasks_typical" data-sec="4" type="button">⚡ Задачи</button>
                <button class="btn-3d btn-sm btn-blue btn-normal-case" data-plan-full="formulas_54" data-sec="4" type="button">📐 Формулы</button>
                <button class="btn-3d btn-sm btn-outline btn-normal-case" data-plan-full="theory_short" data-sec="4" type="button">🎯 Теория</button>
              </div>
            </div>
            <button id="plan-btn-exam-sim" class="btn-3d btn-block btn-gold btn-normal-case" type="button">
              🎲 Финал: Запустить симулятор экзамена (15:00)
            </button>
          </div>
        </div>
      `;

      const fCourseBtn = document.getElementById('plan-btn-formulas-course');
      if (fCourseBtn) fCourseBtn.addEventListener('click', () => selectCourse('formulas_54'));

      const fBtn = document.getElementById('plan-btn-formulas');
      if (fBtn) fBtn.addEventListener('click', () => startFormulaBlitz('all'));

      const cBtn = document.getElementById('plan-btn-constants');
      if (cBtn) cBtn.addEventListener('click', () => startConstantsMatch());

      const eBtn = document.getElementById('plan-btn-exam-sim');
      if (eBtn) eBtn.addEventListener('click', () => openExamSimulator('all'));

      container.querySelectorAll('[data-plan-full]').forEach(btn => {
        btn.addEventListener('click', () => {
          haptic('medium');
          startFullSectionLesson(btn.getAttribute('data-plan-full'), parseInt(btn.getAttribute('data-sec'), 10), false);
        });
      });

      container.querySelectorAll('[data-exam-slip-id]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pid = btn.getAttribute('data-exam-slip-id');
          const prob = examSlips.find(p => p.id === pid);
          if (prob) openProblemPreviewModal(prob);
        });
      });
    });
  }

  /* ========================================================================
     Tab 3: Practice Hub (Mistakes, 54 Blitz, Constants, Exam Sim, Search)
     ======================================================================== */
  function renderPracticeTab() {
    const container = document.getElementById('tab-practice');
    if (!container) return;

    const st = window.PhysState.get();
    const mistakesCnt = Array.isArray(st.mistakes) ? st.mistakes.length : 0;

    const secPillsHtml = (selected, attrName) => {
      const items = [
        { v: 'all', lbl: 'Все' },
        { v: '1', lbl: 'I' },
        { v: '2', lbl: 'II' },
        { v: '3', lbl: 'III' },
        { v: '4', lbl: 'IV' }
      ];
      return items.map(it => `
        <button class="filter-pill${String(selected) === it.v ? ' active' : ''}"
                data-${attrName}="${it.v}" type="button">${it.lbl}</button>
      `).join('');
    };

    const searchCats = [
      { id: 'all', lbl: 'Всё' },
      { id: 'formulas', lbl: 'Формулы 54' },
      { id: 'constructions', lbl: 'Конструкции' },
      { id: 'tickets', lbl: 'Билеты' },
      { id: 'problems', lbl: 'Задачи' }
    ];

    container.innerHTML = `
      <div class="section-heading"><span>🏋️ Центр практики</span></div>

      <!-- 1. Mistakes Review -->
      <div class="practice-card" id="card-practice-mistakes">
        <div class="practice-card-head">
          <div class="practice-icon p-red">🔴</div>
          <div class="practice-card-info">
            <div class="practice-card-title">
              Разбор ошибок
              <span class="pill-tag ${mistakesCnt > 0 ? 'pill-red' : 'pill-green'}">
                ${mistakesCnt > 0 ? `${mistakesCnt} в очереди` : 'Ошибок нет! 🎉'}
              </span>
            </div>
            <div class="practice-card-desc">Отрабатывай задания, где промахнулся — исчезнут после 2 верных ответов.</div>
          </div>
        </div>
        <button id="btn-practice-mistakes" class="btn-3d btn-block btn-red" type="button" ${mistakesCnt === 0 ? 'disabled' : ''}>
          ${mistakesCnt > 0 ? `Разобрать ошибки (${mistakesCnt})` : 'Ошибок нет! 🎉'}
        </button>
      </div>

      <!-- 2. 54 Core Formulas Blitz -->
      <div class="practice-card" id="card-practice-formulas">
        <div class="practice-card-head">
          <div class="practice-icon p-blue">📐</div>
          <div class="practice-card-info">
            <div class="practice-card-title">Блиц: 54 базовые формулы</div>
            <div class="practice-card-desc">«Добей формулу», сборка из блоков, закон ↔ формула и «где: …».</div>
          </div>
        </div>
        <div class="filter-pills">${secPillsHtml(practiceFormulaSec, 'fsec')}</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button id="btn-practice-formulas" class="btn-3d btn-block btn-blue" type="button">
            Начать блиц формул (10 заданий)
          </button>
          <button id="btn-practice-open-formulas" class="btn-3d btn-sm btn-block btn-outline btn-normal-case" type="button">
            📐 Открыть отдельный курс «54 формулы»
          </button>
        </div>
      </div>

      <!-- 3. Match Madness Constants & SI -->
      <div class="practice-card" id="card-practice-constants">
        <div class="practice-card-head">
          <div class="practice-icon p-purple">🔢</div>
          <div class="practice-card-info">
            <div class="practice-card-title">Match Madness: Константы и СИ</div>
            <div class="practice-card-desc">Скоростное сопоставление 16 экзаменационных констант с таймером.</div>
          </div>
        </div>
        <button id="btn-practice-constants" class="btn-3d btn-block btn-purple" type="button">
          Играть Match Madness
        </button>
      </div>

      <!-- 4. Exam Simulator -->
      <div class="practice-card" id="card-practice-exam">
        <div class="practice-card-head">
          <div class="practice-icon p-orange">🎲</div>
          <div class="practice-card-info">
            <div class="practice-card-title">Симулятор экзамена</div>
            <div class="practice-card-desc">1 билет теории + 1 типовая задача + таймер 15:00 и самопроверка.</div>
          </div>
        </div>
        <div class="filter-pills">${secPillsHtml(practiceExamSec, 'esec')}</div>
        <button id="btn-practice-exam" class="btn-3d btn-block btn-orange" type="button">
          Тянуть билет + задачу
        </button>
      </div>

      <!-- 5. Instant Reference Search -->
      <div class="practice-card" id="card-practice-search">
        <div class="practice-card-head">
          <div class="practice-icon p-green">🔍</div>
          <div class="practice-card-info">
            <div class="practice-card-title">Быстрый справочник / Поиск</div>
            <div class="practice-card-desc">Ищи по 54 формулам, 31 конструкции, 46 билетам и 246 задачам РГР.</div>
          </div>
        </div>
        <div class="search-input-wrap">
          <input id="practice-search-input" class="search-input" type="search"
                 placeholder="Например: Брюстер, Комптон, Карно, 140…"
                 value="${escapeHtml(searchQuery)}">
          ${searchQuery ? `<button id="btn-search-clear" class="search-clear-btn" type="button" aria-label="Очистить">✕</button>` : ''}
        </div>
        <div class="filter-pills">
          ${searchCats.map(c => `
            <button class="filter-pill${searchCategory === c.id ? ' active' : ''}"
                    data-scat="${c.id}" type="button">${c.lbl}</button>
          `).join('')}
        </div>
        <div id="practice-search-results" class="search-results"></div>
      </div>
    `;

    const mBtn = document.getElementById('btn-practice-mistakes');
    if (mBtn) mBtn.addEventListener('click', () => startMistakesDrill());

    const fBtn = document.getElementById('btn-practice-formulas');
    if (fBtn) fBtn.addEventListener('click', () => startFormulaBlitz(practiceFormulaSec));

    const fOpenBtn = document.getElementById('btn-practice-open-formulas');
    if (fOpenBtn) fOpenBtn.addEventListener('click', () => selectCourse('formulas_54'));

    const cBtn = document.getElementById('btn-practice-constants');
    if (cBtn) cBtn.addEventListener('click', () => startConstantsMatch());

    const eBtn = document.getElementById('btn-practice-exam');
    if (eBtn) eBtn.addEventListener('click', () => openExamSimulator(practiceExamSec));

    container.querySelectorAll('[data-fsec]').forEach(pill => {
      pill.addEventListener('click', () => {
        practiceFormulaSec = pill.getAttribute('data-fsec');
        haptic('light');
        renderPracticeTab();
      });
    });

    container.querySelectorAll('[data-esec]').forEach(pill => {
      pill.addEventListener('click', () => {
        practiceExamSec = pill.getAttribute('data-esec');
        haptic('light');
        renderPracticeTab();
      });
    });

    container.querySelectorAll('[data-scat]').forEach(pill => {
      pill.addEventListener('click', () => {
        searchCategory = pill.getAttribute('data-scat');
        haptic('light');
        container.querySelectorAll('[data-scat]').forEach(p => p.classList.toggle('active', p === pill));
        renderSearchResults();
      });
    });

    const inputEl = document.getElementById('practice-search-input');
    if (inputEl) {
      inputEl.addEventListener('input', () => {
        searchQuery = inputEl.value;
        renderSearchResults();
      });
    }

    const clearBtn = document.getElementById('btn-search-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchQuery = '';
        if (inputEl) inputEl.value = '';
        renderPracticeTab();
      });
    }

    ensureCoreDatasets().then(() => {
      if (activeTab === 'practice') renderSearchResults();
    });
  }

  function renderSearchResults() {
    const box = document.getElementById('practice-search-results');
    if (!box) return;

    const q = searchQuery.trim().toLowerCase();
    if ((q.length >= 2 || searchCategory === 'problems') && !DATASETS.tasks_all && !LOADING_PROMISES.tasks_all) {
      loadCourse('tasks_all').then(d => {
        if (d && activeTab === 'practice') renderSearchResults();
      });
    }

    const tasksData = DATASETS.tasks_all || DATASETS.tasks_typical;
    const formulasData = DATASETS.formulas_54 || DATASETS.theory_short || DATASETS.theory_full;
    const theoryData = DATASETS.theory_short || DATASETS.theory_full;

    if (!tasksData && !theoryData && !formulasData) {
      box.innerHTML = `<div class="day-stage-desc">Загружаем справочник…</div>`;
      return;
    }

    const results = [];
    const MAX_RESULTS = q ? 20 : 8;

    function pushItem(item) {
      if (results.length < MAX_RESULTS) results.push(item);
    }

    // 1. 54 Formulas (from formulas_54 or theory_short)
    if ((searchCategory === 'all' || searchCategory === 'formulas') && formulasData && Array.isArray(formulasData.formulas54)) {
      for (const f of formulasData.formulas54) {
        const hay = `${f.id} ${f.titlePlain || stripHtml(f.titleHtml)} ${f.tickets || ''} ${stripHtml(f.varsHtml)} ${stripHtml(f.tipHtml)}`.toLowerCase();
        if (!q || hay.includes(q)) {
          pushItem({
            tag: `Формула #${f.id}`,
            tagCls: 'pill-blue',
            titleHtml: `${f.titleHtml || escapeHtml(f.titlePlain)}`,
            bodyHtml: `
              <div class="cheat-formula-chip cheat-formula-display">${f.texHtml || f.primaryTexHtml || ''}</div>
              ${f.varsHtml ? `<div class="cheat-vars">${formatVarsLine(f.varsHtml)}</div>` : ''}
              ${f.tipHtml ? `<div class="cheat-tip-green">💡 ${f.tipHtml}</div>` : ''}
            `
          });
        }
        if (results.length >= MAX_RESULTS) break;
      }
    }

    // 2. 31 Constructions
    if ((searchCategory === 'all' || searchCategory === 'constructions') && tasksData && Array.isArray(tasksData.constructions)) {
      for (const c of tasksData.constructions) {
        const hay = `${c.id} ${c.title || ''} ${stripHtml(c.titleHtml)} ${(c.triggersHtml || []).map(stripHtml).join(' ')} ${stripHtml(c.trapHtml)}`.toLowerCase();
        if (!q || hay.includes(q)) {
          pushItem({
            tag: `Констр. ${c.id}`,
            tagCls: 'pill-green',
            titleHtml: c.titleHtml || escapeHtml(c.title),
            bodyHtml: `
              ${(c.formulasHtml || []).map(fh => `<div class="cheat-formula-chip">${fh}</div>`).join('')}
              ${(c.stepsHtml && c.stepsHtml.length) ? `<ol style="padding-left:18px;margin:6px 0;">${c.stepsHtml.map(s => `<li>${s}</li>`).join('')}</ol>` : ''}
              ${c.trapHtml ? `<div class="cheat-trap">⚠️ Ловушка: ${c.trapHtml}</div>` : ''}
            `
          });
        }
        if (results.length >= MAX_RESULTS) break;
      }
    }

    // 3. 46 Tickets
    if ((searchCategory === 'all' || searchCategory === 'tickets') && theoryData && Array.isArray(theoryData.tickets)) {
      for (const t of theoryData.tickets) {
        const hay = `билет ${t.n} ${t.title || ''} ${stripHtml(t.bodyHtml)}`.toLowerCase();
        if (!q || hay.includes(q)) {
          const figsHtml = (t.figures || []).map(fig => `
            <div class="figure-frame" data-lightbox-src="${escapeHtml(fig.src)}" data-lightbox-cap="${escapeHtml(stripHtml(fig.labelHtml))}">
              <img src="${escapeHtml(fig.src)}" alt="Рисунок к билету ${t.n}">
              ${fig.labelHtml ? `<div class="figure-caption">${fig.labelHtml}</div>` : ''}
            </div>
          `).join('');
          pushItem({
            tag: `Билет ${t.n}`,
            tagCls: 'pill-orange',
            titleHtml: escapeHtml(t.title),
            bodyHtml: `
              ${t.structureStepsHtml && t.structureStepsHtml.length ? `<div style="margin-bottom:6px;"><strong>План:</strong> ${t.structureStepsHtml.join(' → ')}</div>` : ''}
              <div>${t.bodyHtml || ''}</div>
              ${(t.formulas || []).map(fm => `<div class="cheat-formula-chip">${fm.texHtml || ''} ${fm.noteHtml ? `<div style="font-size:12px;color:var(--text-muted);">${fm.noteHtml}</div>` : ''}</div>`).join('')}
              ${figsHtml}
            `
          });
        }
        if (results.length >= MAX_RESULTS) break;
      }
    }

    // 4. Problems
    if ((searchCategory === 'all' || searchCategory === 'problems') && tasksData && Array.isArray(tasksData.problems)) {
      for (const p of tasksData.problems) {
        const hay = `${p.id} ${p.sourceLabel || ''} ${p.num || ''} ${p.conditionPlain || stripHtml(p.conditionHtml)} ${stripHtml(p.answerHtml)}`.toLowerCase();
        if ((!q && p.isExamSlip) || (q && hay.includes(q))) {
          pushItem({
            tag: p.isExamSlip ? `★ ${p.sourceLabel}` : (p.sourceLabel || p.id),
            tagCls: p.isExamSlip ? 'pill-gold' : 'pill-blue',
            titleHtml: escapeHtml(stripHtml(p.conditionPlain || p.conditionHtml).slice(0, 110)) + '…',
            bodyHtml: `
              <div style="margin-bottom:6px;">${p.conditionHtml || ''}</div>
              ${p.givenHtml ? `<div style="margin-bottom:6px;"><strong>Дано:</strong> ${p.givenHtml}</div>` : ''}
              ${p.solutionHtml ? `<div style="margin-bottom:6px;"><strong>Решение:</strong> ${p.solutionHtml}</div>` : ''}
              <div class="cheat-formula-chip"><strong>Ответ:</strong> ${p.answerHtml || ''}</div>
            `
          });
        }
        if (results.length >= MAX_RESULTS) break;
      }
    }

    if (!results.length) {
      box.innerHTML = `<div class="day-stage-desc" style="text-align:center;padding:12px 0;">Ничего не найдено по запросу «${escapeHtml(searchQuery)}»</div>`;
      return;
    }

    box.innerHTML = results.map((item, idx) => `
      <div class="search-result-card">
        <button class="search-result-head" data-sr-toggle="${idx}" type="button">
          <div class="search-result-title">
            <span class="pill-tag ${item.tagCls}" style="margin-right:6px;">${escapeHtml(item.tag)}</span>
            ${item.titleHtml}
          </div>
          <span style="font-size:12px;color:var(--text-muted);flex-shrink:0;">▾</span>
        </button>
        <div class="search-result-body hidden" id="sr-body-${idx}">${item.bodyHtml}</div>
      </div>
    `).join('');

    box.querySelectorAll('[data-sr-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = btn.getAttribute('data-sr-toggle');
        const body = document.getElementById(`sr-body-${idx}`);
        if (body) body.classList.toggle('hidden');
      });
    });

    bindLightboxTriggers(box);
  }

  /* ========================================================================
     Tab 4: Profile
     ======================================================================== */
  function renderProfileTab() {
    const container = document.getElementById('tab-profile');
    if (!container) return;

    ensureCoreDatasets().then(() => {
      if (activeTab !== 'profile') return;
      const st = window.PhysState.get();
      const tg = getTg();
      const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
      const userName = tgUser
        ? [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ')
        : 'Студент · 3 семестр';

      const league = window.PhysState.getLeagueInfo(st.xp || 0) || {
        name: 'Бронзовая лига',
        icon: '🥉',
        pct: 15,
        nextXp: 150
      };
      const leaguePct = league.pct != null ? league.pct : (league.progressPct != null ? league.progressPct : 50);

      // Compute 4-section readiness combining tasks_typical + formulas_54 + theory_short
      const secNames = [
        { idx: 1, name: 'I. Оптика и волны' },
        { idx: 2, name: 'II. МКТ и термодинамика' },
        { idx: 3, name: 'III. Кванты и атом' },
        { idx: 4, name: 'IV. Ядро и частицы' }
      ];
      const planStatus = window.PhysState.getTwoDayPlanStatus(DATASETS) || {};
      const planSecMap = {};
      (planStatus.sections || []).forEach(ps => { planSecMap[ps.secIdx] = ps; });

      const secBreakdowns = secNames.map(s => {
        if (planSecMap[s.idx] && typeof planSecMap[s.idx].pct === 'number') {
          return { idx: s.idx, name: s.name, pct: planSecMap[s.idx].pct };
        }
        const pTasks = DATASETS.tasks_typical ? window.PhysState.getSectionProgress(DATASETS.tasks_typical, s.idx) : { pct: 0 };
        const pFormulas = DATASETS.formulas_54 ? window.PhysState.getSectionProgress(DATASETS.formulas_54, s.idx) : { pct: 0 };
        const pTheory = DATASETS.theory_short ? window.PhysState.getSectionProgress(DATASETS.theory_short, s.idx) : { pct: 0 };
        const pct = Math.round(((pTasks ? pTasks.pct : 0) + (pFormulas ? pFormulas.pct : 0) + (pTheory ? pTheory.pct : 0)) / 3);
        return { idx: s.idx, name: s.name, pct: pct };
      });

      const overallPct = Math.round(secBreakdowns.reduce((a, b) => a + b.pct, 0) / 4);
      const ringCircum = 2 * Math.PI * 33;
      const ringOffset = ringCircum * (1 - overallPct / 100);

      const completedCount = typeof st.totalLessons === 'number' && st.totalLessons > 0
        ? st.totalLessons
        : Object.keys(st.completedNodes || {}).length;
      const masteredCount = Object.values(st.masteredItems || {}).filter(m => m && m.hits >= 1).length;

      container.innerHTML = `
        <div class="profile-hero">
          <div class="readiness-ring-wrap">
            <svg class="readiness-ring-svg" viewBox="0 0 78 78">
              <circle cx="39" cy="39" r="33" fill="none" stroke="var(--border)" stroke-width="7"></circle>
              <circle cx="39" cy="39" r="33" fill="none" stroke="var(--duo-green)" stroke-width="7"
                      stroke-linecap="round"
                      stroke-dasharray="${ringCircum.toFixed(1)}"
                      stroke-dashoffset="${ringOffset.toFixed(1)}"></circle>
            </svg>
            <div class="readiness-ring-text">
              <span>${overallPct}%</span>
              <span class="readiness-ring-sub">готов</span>
            </div>
          </div>
          <div class="profile-hero-info">
            <div class="profile-name">${escapeHtml(userName)}</div>
            <div class="profile-sub">Экзамен по физике · 3 семестр</div>
            <div style="margin-top:6px;">
              <span class="pill-tag pill-green">Сегодня: +${st.todayXp || 0} XP</span>
            </div>
          </div>
        </div>

        <div class="league-card">
          <div class="league-top">
            <div class="league-icon">${league.icon || '🏆'}</div>
            <div>
              <div class="league-name">${escapeHtml(league.name || league.title || 'Лига физиков')}</div>
              <div class="league-next">
                ${league.nextName ? `До «${escapeHtml(league.nextName)}»: осталось ${Math.max(0, (league.nextXp || 0) - (st.xp || 0))} XP` : 'Максимальный ранг достигнут! 🎓'}
              </div>
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${Math.min(100, leaguePct)}%;background:var(--duo-gold);"></div>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat-tile">
            <div class="stat-tile-icon">🔥</div>
            <div>
              <div class="stat-tile-val">${st.streak || 0}</div>
              <div class="stat-tile-lbl">Дней подряд</div>
            </div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-icon">⚡</div>
            <div>
              <div class="stat-tile-val">${st.xp || 0}</div>
              <div class="stat-tile-lbl">Всего XP</div>
            </div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-icon">🎓</div>
            <div>
              <div class="stat-tile-val">${completedCount}</div>
              <div class="stat-tile-lbl">Уроков пройдено</div>
            </div>
          </div>
          <div class="stat-tile">
            <div class="stat-tile-icon">🧠</div>
            <div>
              <div class="stat-tile-val">${masteredCount}</div>
              <div class="stat-tile-lbl">Освоено единиц</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="section-heading" style="margin-top:0;"><span>📊 Готовность по 4 разделам</span></div>
          ${secBreakdowns.map(s => `
            <div class="sec-breakdown-row">
              <div class="sec-breakdown-top">
                <span>${s.name}</span>
                <span style="color:${SECTION_COLORS[s.idx]};">${s.pct}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${s.pct}%;background:${SECTION_COLORS[s.idx]};"></div>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="card">
          <div class="setting-row">
            <div>
              <div class="setting-title">🌙 Тёмная тема</div>
              <div class="setting-desc">Комфортна для ночной подготовки перед экзаменом</div>
            </div>
            <button id="toggle-dark-mode" class="duo-switch${isDarkMode() ? ' on' : ''}" type="button"
                    role="switch" aria-checked="${isDarkMode() ? 'true' : 'false'}" aria-label="Тёмная тема"></button>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">❤️ Бесконечные сердца (∞)</div>
              <div class="setting-desc">Не прерывать спринт из-за ошибок</div>
            </div>
            <button id="toggle-inf-hearts" class="duo-switch${st.infiniteHearts ? ' on' : ''}" type="button"
                    role="switch" aria-checked="${st.infiniteHearts ? 'true' : 'false'}" aria-label="Бесконечные сердца"></button>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
          <button id="btn-send-tg" class="btn-3d btn-block btn-blue btn-normal-case" type="button">
            📤 Отправить прогресс в Telegram-бот
          </button>
          <button id="btn-reset-progress" class="btn-3d btn-block btn-outline btn-normal-case" type="button" style="color:var(--duo-red);">
            🗑️ Сбросить прогресс
          </button>
        </div>
      `;

      const darkBtn = document.getElementById('toggle-dark-mode');
      if (darkBtn) {
        darkBtn.addEventListener('click', () => {
          haptic('light');
          applyTheme(!isDarkMode(), true);
          renderProfileTab();
        });
      }

      const infBtn = document.getElementById('toggle-inf-hearts');
      if (infBtn) {
        infBtn.addEventListener('click', () => {
          haptic('light');
          window.PhysState.toggleInfiniteHearts();
          updateHeaderAndBadges();
          renderProfileTab();
        });
      }

      const sendBtn = document.getElementById('btn-send-tg');
      if (sendBtn) {
        sendBtn.addEventListener('click', () => {
          const summary = window.PhysState.buildTelegramSummary(DATASETS);
          const tgApp = getTg();
          let sentToTg = false;
          if (tgApp && typeof tgApp.sendData === 'function') {
            try {
              tgApp.sendData(summary);
              sentToTg = true;
            } catch (_) {}
          }
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(summary).catch(() => {});
          }
          showToast(sentToTg ? 'Прогресс отправлен в Telegram-бот! ✅' : 'Отчёт скопирован в буфер обмена! 📋');
        });
      }

      const resetBtn = document.getElementById('btn-reset-progress');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => openResetConfirmModal());
      }
    });
  }

  /* ========================================================================
     Modals: Hearts, Cheat Sheet, Exam Simulator, Problem Preview, Reset
     ======================================================================== */
  function openModal(title, bodyHtml, onBind) {
    const backdrop = document.getElementById('modal-backdrop');
    const sheet = document.getElementById('modal-sheet');
    if (!backdrop || !sheet) return;

    sheet.innerHTML = `
      <div class="modal-head">
        <div class="modal-title">${title}</div>
        <button id="modal-close-btn" class="modal-close" type="button" aria-label="Закрыть">✕</button>
      </div>
      <div class="modal-body" id="modal-body">${bodyHtml}</div>
    `;
    backdrop.classList.remove('hidden');
    document.body.classList.add('no-scroll');

    const closeBtn = document.getElementById('modal-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    bindLightboxTriggers(sheet);
    if (typeof onBind === 'function') onBind(sheet);
  }

  function closeModal() {
    if (examTimerInterval) {
      clearInterval(examTimerInterval);
      examTimerInterval = null;
      examTimerRunning = false;
    }
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) backdrop.classList.add('hidden');
    if (!window.PhysLessonUI || !window.PhysLessonUI.isOpen()) {
      document.body.classList.remove('no-scroll');
    }
  }

  function openHeartsModal() {
    const st = window.PhysState.get();
    const heartsVisual = st.infiniteHearts
      ? '❤️ ∞ (Режим спринта перед экзаменом)'
      : '❤️'.repeat(st.hearts) + '🤍'.repeat(Math.max(0, 5 - st.hearts)) + ` (${st.hearts} / 5)`;
    const mistakesCnt = (st.mistakes || []).length;

    openModal('❤️ Сердца и режим тренировки', `
      <div class="card" style="text-align:center;font-size:16px;font-weight:900;">
        ${heartsVisual}
      </div>
      <div class="card">
        <div class="setting-row">
          <div>
            <div class="setting-title">∞ Бесконечные сердца перед экзаменом</div>
            <div class="setting-desc">Рекомендуется для 2-дневного спринта</div>
          </div>
          <button id="modal-toggle-inf" class="duo-switch${st.infiniteHearts ? ' on' : ''}" type="button"
                  role="switch" aria-checked="${st.infiniteHearts ? 'true' : 'false'}"></button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${!st.infiniteHearts && st.hearts < 5 ? `
          <button id="modal-refill-hearts" class="btn-3d btn-block btn-green btn-normal-case" type="button">
            ❤️ Восстановить все 5 сердец
          </button>
        ` : ''}
        ${mistakesCnt > 0 ? `
          <button id="modal-mistakes-drill" class="btn-3d btn-block btn-red btn-normal-case" type="button">
            🔴 Тренировка ошибок (${mistakesCnt})
          </button>
        ` : ''}
      </div>
    `, () => {
      const sw = document.getElementById('modal-toggle-inf');
      if (sw) {
        sw.addEventListener('click', () => {
          haptic('light');
          window.PhysState.toggleInfiniteHearts();
          updateHeaderAndBadges();
          openHeartsModal();
        });
      }
      const refill = document.getElementById('modal-refill-hearts');
      if (refill) {
        refill.addEventListener('click', () => {
          haptic('medium');
          window.PhysState.refillHearts();
          updateHeaderAndBadges();
          showToast('Все 5 сердец восстановлены! ❤️');
          closeModal();
        });
      }
      const mBtn = document.getElementById('modal-mistakes-drill');
      if (mBtn) {
        mBtn.addEventListener('click', () => {
          closeModal();
          startMistakesDrill();
        });
      }
    });
  }

  function openSectionCheatSheet(courseData, secIdx) {
    const sec = (courseData.sections || []).find(s => s.secIdx === secIdx);
    const title = `📖 Шпаргалка: ${sec ? sec.short : `Раздел ${secIdx}`}`;
    let bodyHtml = '';

    if (courseData.courseId === 'formulas_54' || (Array.isArray(courseData.formulas54) && !Array.isArray(courseData.tickets) && !Array.isArray(courseData.constructions))) {
      const f54 = (courseData.formulas54 || []).filter(f => Number(f.secIdx) === Number(secIdx));
      bodyHtml = `<div class="section-heading" style="margin-top:0;"><span>📐 Формулы раздела (${f54.length})</span></div>` +
        f54.map(f => `
          <div class="cheat-item">
            <div class="cheat-item-title">
              #${f.id} · ${f.titleHtml || escapeHtml(f.titlePlain || '')}
              ${f.tickets ? `<span class="pill-tag pill-blue" style="margin-left:5px;">${escapeHtml(f.tickets)}</span>` : ''}
            </div>
            <div class="cheat-formula-chip cheat-formula-display">${f.texHtml || f.primaryTexHtml || ''}</div>
            ${f.varsHtml ? `<div class="cheat-vars">${formatVarsLine(f.varsHtml)}</div>` : ''}
            ${f.tipHtml ? `<div class="cheat-tip-green">💡 ${f.tipHtml}</div>` : ''}
          </div>
        `).join('');
    } else if (Array.isArray(courseData.constructions)) {
      const consts = courseData.constructions.filter(c => c.secIdx === secIdx);
      bodyHtml = consts.map(c => `
        <div class="cheat-item">
          <div class="cheat-item-title">${c.id}. ${c.titleHtml || escapeHtml(c.title)}</div>
          ${(c.triggersHtml && c.triggersHtml.length) ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;"><strong>Триггеры:</strong> ${c.triggersHtml.join(' · ')}</div>` : ''}
          ${(c.formulasHtml || []).map(f => `<div class="cheat-formula-chip">${f}</div>`).join('')}
          ${(c.stepsHtml && c.stepsHtml.length) ? `<ol style="padding-left:18px;margin:6px 0;font-size:13px;">${c.stepsHtml.map(st => `<li>${st}</li>`).join('')}</ol>` : ''}
          ${c.trapHtml ? `<div class="cheat-trap">⚠️ Ловушка: ${c.trapHtml}</div>` : ''}
        </div>
      `).join('');
    } else if (Array.isArray(courseData.tickets)) {
      const tickets = courseData.tickets.filter(t => t.secIdx === secIdx);
      const f54 = (courseData.formulas54 || []).filter(f => f.secIdx === secIdx);
      const fBlock = f54.length
        ? `<div class="section-heading" style="margin-top:0;"><span>⚡ Базовые формулы раздела (${f54.length})</span></div>` +
          f54.map(f => `
            <div class="cheat-item">
              <div class="cheat-item-title">#${f.id} · ${f.titleHtml || escapeHtml(f.titlePlain)}</div>
              <div class="cheat-formula-chip cheat-formula-display">${f.texHtml || ''}</div>
              ${f.varsHtml ? `<div class="cheat-vars">${formatVarsLine(f.varsHtml)}</div>` : ''}
              ${f.tipHtml ? `<div class="cheat-tip-green">💡 ${f.tipHtml}</div>` : ''}
            </div>
          `).join('')
        : '';

      const tBlock = `<div class="section-heading"><span>📖 Билеты раздела (${tickets.length})</span></div>` +
        tickets.map(t => `
          <div class="cheat-item">
            <div class="cheat-item-title">Билет ${t.n}. ${escapeHtml(t.title)}</div>
            ${(t.structureStepsHtml && t.structureStepsHtml.length) ? `<div style="font-size:12px;color:var(--duo-blue-text);font-weight:700;margin-bottom:6px;">План: ${t.structureStepsHtml.join(' → ')}</div>` : ''}
            <div style="font-size:13px;">${t.bodyHtml || ''}</div>
            ${(t.formulas || []).map(fm => `<div class="cheat-formula-chip">${fm.texHtml || ''}</div>`).join('')}
            ${(t.figures || []).map(fig => `
              <div class="figure-frame" data-lightbox-src="${escapeHtml(fig.src)}" data-lightbox-cap="${escapeHtml(stripHtml(fig.labelHtml))}">
                <img src="${escapeHtml(fig.src)}" alt="Рисунок к билету ${t.n}">
                ${fig.labelHtml ? `<div class="figure-caption">${fig.labelHtml}</div>` : ''}
              </div>
            `).join('')}
          </div>
        `).join('');

      bodyHtml = fBlock + tBlock;
    }

    openModal(title, bodyHtml || '<div class="day-stage-desc">Нет материалов для этого раздела.</div>');
  }

  function openProblemPreviewModal(prob) {
    openModal(`★ ${escapeHtml(prob.sourceLabel || 'Задача с экзамена')}`, `
      <div class="cheat-item">
        <div style="margin-bottom:8px;">${prob.conditionHtml || ''}</div>
        ${prob.givenHtml ? `<div style="margin-bottom:8px;"><strong>Дано:</strong> ${prob.givenHtml}</div>` : ''}
        ${(prob.formulasHtml || []).map(f => `<div class="cheat-formula-chip">${f}</div>`).join('')}
        ${prob.solutionHtml ? `<div style="margin-top:8px;"><strong>Решение:</strong> ${prob.solutionHtml}</div>` : ''}
        <div class="cheat-formula-chip" style="border-color:var(--duo-green);background:var(--duo-green-soft);">
          <strong>Ответ:</strong> ${prob.answerHtml || ''}
        </div>
      </div>
    `);
  }

  function openExamSimulator(secIdxOrAll) {
    ensureCoreDatasets().then(() => {
      if (!DATASETS.tasks_typical || !DATASETS.theory_short) {
        showToast('Не удалось загрузить базу экзамена');
        return;
      }
      currentExamSim = window.PhysExercises.buildExamSimulator(DATASETS.tasks_typical, DATASETS.theory_short, secIdxOrAll);
      if (!currentExamSim || (!currentExamSim.ticket && !currentExamSim.problem)) {
        showToast('Нет данных для симулятора');
        return;
      }
      examSecondsLeft = 900;
      examTimerRunning = true;
      renderExamSimulatorModal(secIdxOrAll);
    });
  }

  function formatMmSs(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function renderExamSimulatorModal(secIdxOrAll) {
    const sim = currentExamSim;
    const t = sim.ticket;
    const p = sim.problem;

    const ticketHtml = t ? `
      <div class="exam-card-block">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;">
          <span class="pill-tag pill-orange">Билет №${t.n}</span>
          <span style="font-size:11px;color:var(--text-muted);">${t.sourceHtml || ''}</span>
        </div>
        <div style="font-size:15px;font-weight:900;color:var(--text-strong);margin-bottom:8px;">${escapeHtml(t.title)}</div>
        ${(t.structureStepsHtml && t.structureStepsHtml.length) ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;"><strong>План ответа:</strong> ${t.structureStepsHtml.join(' → ')}</div>` : ''}
        <button id="exam-toggle-ticket" class="btn-3d btn-sm btn-outline btn-block btn-normal-case" type="button">
          👁️ Показать полный ответ и формулы
        </button>
        <div id="exam-ticket-ans" class="exam-reveal-body hidden">
          <div>${t.bodyHtml || ''}</div>
          ${(t.formulas || []).map(fm => `<div class="cheat-formula-chip">${fm.texHtml || ''} ${fm.noteHtml ? `<div style="font-size:12px;color:var(--text-muted);">${fm.noteHtml}</div>` : ''}</div>`).join('')}
          ${(t.figures || []).map(fig => `
            <div class="figure-frame" data-lightbox-src="${escapeHtml(fig.src)}" data-lightbox-cap="${escapeHtml(stripHtml(fig.labelHtml))}">
              <img src="${escapeHtml(fig.src)}" alt="Рисунок к билету">
              ${fig.labelHtml ? `<div class="figure-caption">${fig.labelHtml}</div>` : ''}
            </div>
          `).join('')}
          ${(t.qa && t.qa.length) ? `<div style="margin-top:8px;"><strong>Доп. вопросы:</strong>${t.qa.map(item => `<div style="margin-top:4px;"><em>${item.qHtml}</em> — ${item.aHtml}</div>`).join('')}</div>` : ''}
        </div>
      </div>
    ` : '';

    const problemHtml = p ? `
      <div class="exam-card-block">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;">
          <span class="pill-tag ${p.isExamSlip ? 'pill-gold' : 'pill-blue'}">${p.isExamSlip ? '★ ' : ''}${escapeHtml(p.sourceLabel || 'Задача')}</span>
          <span style="font-size:11px;color:var(--text-muted);">Конструкция ${escapeHtml(p.cid || '')}</span>
        </div>
        <div style="font-size:14px;color:var(--text-strong);margin-bottom:8px;">${p.conditionHtml || ''}</div>
        <button id="exam-toggle-prob" class="btn-3d btn-sm btn-outline btn-block btn-normal-case" type="button">
          👁️ Показать решение и ответ
        </button>
        <div id="exam-prob-ans" class="exam-reveal-body hidden">
          ${p.givenHtml ? `<div style="margin-bottom:6px;"><strong>Дано:</strong> ${p.givenHtml}</div>` : ''}
          ${(p.formulasHtml || []).map(f => `<div class="cheat-formula-chip">${f}</div>`).join('')}
          ${p.solutionHtml ? `<div style="margin:6px 0;"><strong>Решение:</strong> ${p.solutionHtml}</div>` : ''}
          <div class="cheat-formula-chip" style="border-color:var(--duo-green);background:var(--duo-green-soft);">
            <strong>Ответ:</strong> ${p.answerHtml || ''}
          </div>
        </div>
      </div>
    ` : '';

    openModal('🎲 Симулятор экзамена', `
      <div class="exam-timer-bar">
        <div>
          <div style="font-size:11px;font-weight:800;color:var(--duo-purple-text);text-transform:uppercase;">Таймер подготовки</div>
          <div class="exam-timer-clock" id="exam-timer-clock">${formatMmSs(examSecondsLeft)}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button id="exam-timer-toggle" class="btn-3d btn-sm btn-purple btn-normal-case" type="button">⏸ Пауза</button>
          <button id="exam-timer-reset" class="btn-3d btn-sm btn-outline btn-normal-case" type="button">↺</button>
        </div>
      </div>
      ${ticketHtml}
      ${problemHtml}
      <div class="lesson-footer-duo" style="margin-top:8px;">
        <button id="exam-grade-repeat" class="btn-3d btn-sm btn-red btn-normal-case" type="button">🔴 Повторить</button>
        <button id="exam-grade-pass" class="btn-3d btn-sm btn-green btn-normal-case" type="button">🟢 Сдал! (+35 XP)</button>
      </div>
      <button id="exam-draw-another" class="btn-3d btn-sm btn-outline btn-block btn-normal-case" style="margin-top:8px;" type="button">
        🎲 Вытянуть другой билет
      </button>
    `, () => {
      if (examTimerInterval) clearInterval(examTimerInterval);
      examTimerInterval = setInterval(() => {
        if (!examTimerRunning) return;
        examSecondsLeft = Math.max(0, examSecondsLeft - 1);
        const clk = document.getElementById('exam-timer-clock');
        if (clk) clk.textContent = formatMmSs(examSecondsLeft);
        if (examSecondsLeft === 0) {
          examTimerRunning = false;
          showToast('Время вышло! Проверь себя по ответам ⏰');
        }
      }, 1000);

      const tToggle = document.getElementById('exam-timer-toggle');
      if (tToggle) {
        tToggle.addEventListener('click', () => {
          examTimerRunning = !examTimerRunning;
          tToggle.textContent = examTimerRunning ? '⏸ Пауза' : '▶ Старт';
        });
      }
      const tReset = document.getElementById('exam-timer-reset');
      if (tReset) {
        tReset.addEventListener('click', () => {
          examSecondsLeft = 900;
          examTimerRunning = true;
          const clk = document.getElementById('exam-timer-clock');
          if (clk) clk.textContent = formatMmSs(examSecondsLeft);
          if (tToggle) tToggle.textContent = '⏸ Пауза';
        });
      }

      const tickBtn = document.getElementById('exam-toggle-ticket');
      if (tickBtn) {
        tickBtn.addEventListener('click', () => {
          const el = document.getElementById('exam-ticket-ans');
          if (el) el.classList.toggle('hidden');
        });
      }
      const probBtn = document.getElementById('exam-toggle-prob');
      if (probBtn) {
        probBtn.addEventListener('click', () => {
          const el = document.getElementById('exam-prob-ans');
          if (el) el.classList.toggle('hidden');
        });
      }

      const gradeRepeat = document.getElementById('exam-grade-repeat');
      if (gradeRepeat) {
        gradeRepeat.addEventListener('click', () => {
          if (t) {
            window.PhysState.recordAnswer({
              key: `ticket:${t.n}:selfcheck`,
              courseId: 'theory_short',
              secIdx: t.secIdx,
              kind: 'selfcheck',
              refId: t.n,
              correct: false,
              combo: 0
            });
          }
          if (p) {
            window.PhysState.recordAnswer({
              key: `tasks_typical:solve_steps:${p.id}`,
              courseId: 'tasks_typical',
              secIdx: p.secIdx,
              kind: 'solve_steps',
              refId: p.id,
              correct: false,
              combo: 0
            });
          }
          updateHeaderAndBadges();
          showToast('Добавлено в «Разбор ошибок» 🔴');
          closeModal();
          renderActiveTab();
        });
      }

      const gradePass = document.getElementById('exam-grade-pass');
      if (gradePass) {
        gradePass.addEventListener('click', () => {
          if (t) {
            window.PhysState.recordAnswer({
              key: `ticket:${t.n}:selfcheck`,
              courseId: 'theory_short',
              secIdx: t.secIdx,
              kind: 'selfcheck',
              refId: t.n,
              correct: true,
              combo: 2
            });
          }
          if (p) {
            window.PhysState.recordAnswer({
              key: `tasks_typical:solve_steps:${p.id}`,
              courseId: 'tasks_typical',
              secIdx: p.secIdx,
              kind: 'solve_steps',
              refId: p.id,
              correct: true,
              combo: 3
            });
          }
          window.PhysState.completeNode(null, { acc: 100, legendary: false, bonusXp: 35, isPractice: true });
          updateHeaderAndBadges();
          showToast('Отличная сдача! +35 XP 🎉');
          closeModal();
          renderActiveTab();
        });
      }

      const drawBtn = document.getElementById('exam-draw-another');
      if (drawBtn) {
        drawBtn.addEventListener('click', () => openExamSimulator(secIdxOrAll));
      }
    });
  }

  function openResetConfirmModal() {
    openModal('🗑️ Сбросить прогресс?', `
      <div class="day-stage-desc" style="font-size:14px;margin-bottom:14px;">
        Все XP, пройденные уроки, квесты и история ошибок будут очищены. Это действие нельзя отменить.
      </div>
      <div class="lesson-footer-duo">
        <button id="btn-cancel-reset" class="btn-3d btn-outline" type="button">Отмена</button>
        <button id="btn-confirm-reset" class="btn-3d btn-red" type="button">Сбросить</button>
      </div>
    `, () => {
      const cancelBtn = document.getElementById('btn-cancel-reset');
      if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
      const okBtn = document.getElementById('btn-confirm-reset');
      if (okBtn) {
        okBtn.addEventListener('click', () => {
          window.PhysState.resetAll();
          updateHeaderAndBadges();
          closeModal();
          showToast('Прогресс сброшен');
          renderActiveTab();
        });
      }
    });
  }

  /* ========================================================================
     Lightbox
     ======================================================================== */
  function openLightbox(src, caption) {
    const lb = document.getElementById('img-lightbox');
    const img = document.getElementById('lightbox-img');
    const cap = document.getElementById('lightbox-caption');
    if (!lb || !img) return;
    img.src = src;
    if (cap) cap.textContent = caption || '';
    lb.classList.remove('hidden');
  }

  function closeLightbox() {
    const lb = document.getElementById('img-lightbox');
    if (lb) lb.classList.add('hidden');
  }

  function bindLightboxTriggers(root) {
    if (!root) return;
    root.querySelectorAll('[data-lightbox-src]').forEach(el => {
      el.addEventListener('click', () => {
        openLightbox(el.getAttribute('data-lightbox-src'), el.getAttribute('data-lightbox-cap') || '');
      });
    });
  }

  /* ========================================================================
     Bootstrap & Global Event Wiring
     ======================================================================== */
  function bindGlobalUi() {
    // Course Switcher Dropdown
    const switchBtn = document.getElementById('btn-course-switcher');
    const dropdown = document.getElementById('course-dropdown');
    if (switchBtn && dropdown) {
      switchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = dropdown.classList.contains('hidden');
        dropdown.classList.toggle('hidden', !willOpen);
        switchBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        haptic('light');
      });

      dropdown.querySelectorAll('.course-option').forEach(opt => {
        opt.addEventListener('click', () => {
          selectCourse(opt.getAttribute('data-course'));
        });
      });

      document.addEventListener('click', (e) => {
        if (!dropdown.classList.contains('hidden') && !dropdown.contains(e.target) && e.target !== switchBtn) {
          closeCourseDropdown();
        }
      });
    }

    // Header Chips
    const heartsBtn = document.getElementById('btn-hearts');
    if (heartsBtn) {
      heartsBtn.addEventListener('click', () => {
        haptic('light');
        openHeartsModal();
      });
    }
    const streakBtn = document.getElementById('btn-stat-streak');
    if (streakBtn) {
      streakBtn.addEventListener('click', () => switchTab('plan'));
    }
    const xpBtn = document.getElementById('btn-stat-xp');
    if (xpBtn) {
      xpBtn.addEventListener('click', () => switchTab('profile'));
    }

    // Bottom Navigation
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        haptic('light');
        switchTab(btn.getAttribute('data-tab'));
      });
    });

    // Modal backdrop close
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
      });
    }

    // Lightbox close
    const lbClose = document.getElementById('lightbox-close');
    const lb = document.getElementById('img-lightbox');
    if (lbClose) lbClose.addEventListener('click', closeLightbox);
    if (lb) {
      lb.addEventListener('click', (e) => {
        if (e.target === lb) closeLightbox();
      });
    }
  }

  function bootstrap() {
    // Safe Telegram WebApp initialization
    const tg = getTg();
    if (tg) {
      try {
        if (typeof tg.ready === 'function') tg.ready();
        if (typeof tg.expand === 'function') tg.expand();
      } catch (_) {}
    }

    initTheme();
    bindGlobalUi();

    // Parse URL deep-linking: ?course=...&tab=...&sec=...
    const params = new URLSearchParams(window.location.search);
    const urlCourse = params.get('course');
    const urlTab = params.get('tab');
    const urlSec = params.get('sec');

    window.PhysState.init(function () {
      initTheme();
      if (urlCourse && COURSES[urlCourse]) {
        window.PhysState.setCourse(urlCourse);
      }
      updateHeaderAndBadges();

      const activeCourseId = window.PhysState.get().activeCourse || 'tasks_typical';
      const initialTab = ['path', 'plan', 'practice', 'profile'].includes(urlTab) ? urlTab : 'path';

      loadCourse(activeCourseId).then(() => {
        switchTab(initialTab);

        // Background prefetch core datasets for instant Plan / Practice / Search
        ensureCoreDatasets().then(() => {
          if (activeTab === 'plan') renderPlanTab();
          else if (activeTab === 'practice') renderSearchResults();
          else if (activeTab === 'profile') renderProfileTab();
        });

        // Deep-link scroll to section 1..4
        if (initialTab === 'path' && ['1', '2', '3', '4'].includes(urlSec)) {
          setTimeout(() => {
            const target = document.getElementById(`section-block-${urlSec}`);
            if (target && typeof target.scrollIntoView === 'function') {
              target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }, 120);
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();

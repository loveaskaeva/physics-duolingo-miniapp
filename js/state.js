(function (global) {
  "use strict";

  const LOCAL_KEY = "phys_duo_v1";
  const CS_CORE_KEY = "phys_core_v1";
  const CS_DONE_KEY = "phys_done_v1";
  const MAX_CS_BYTES = 3880; // Strictly below 3900 and Telegram CloudStorage 4096-byte value limit
  const VALID_COURSES = ["tasks_typical", "formulas_54", "tasks_all", "theory_short", "theory_full"];
  const VALID_THEMES = ["auto", "light", "dark"];
  const MAX_HEARTS = 5;

  // SM-2 lite intervals tuned for a 2-day exam sprint (ms)
  const HOUR_MS = 3600 * 1000;
  const SRS_INTERVALS_MS = {
    miss: 2 * HOUR_MS,
    hit1: 6 * HOUR_MS,
    hit2: 18 * HOUR_MS,
    hit3: 48 * HOUR_MS
  };

  const SECTION_META = [
    { secIdx: 1, short: "I. Оптика и волны", full: "Раздел I. Оптика и волны", color: "#1cb0f6", daySlot: "День 1 · Утро" },
    { secIdx: 2, short: "II. МКТ и ТД", full: "Раздел II. МКТ и термодинамика", color: "#ff9600", daySlot: "День 1 · Вечер" },
    { secIdx: 3, short: "III. Кванты и атом", full: "Раздел III. Кванты и атом", color: "#ce82ff", daySlot: "День 2 · Утро" },
    { secIdx: 4, short: "IV. Ядро и частицы", full: "Раздел IV. Ядро и частицы", color: "#58cc02", daySlot: "День 2 · Вечер" }
  ];

  const LEAGUES = [
    { idx: 0, name: "Бронзовая лига", short: "Бронзовая", icon: "🥉", color: "#CD7F32", minXp: 0, nextXp: 150 },
    { idx: 1, name: "Серебряная лига", short: "Серебряная", icon: "🥈", color: "#94A3B8", minXp: 150, nextXp: 400 },
    { idx: 2, name: "Золотая лига", short: "Золотая", icon: "🥇", color: "#FFC800", minXp: 400, nextXp: 800 },
    { idx: 3, name: "Рубиновая лига", short: "Рубиновая", icon: "♦️", color: "#FF4B4B", minXp: 800, nextXp: 1400 },
    { idx: 4, name: "Алмазная лига", short: "Алмазная", icon: "💎", color: "#1CB0F6", minXp: 1400, nextXp: 2200 },
    { idx: 5, name: "Профессор физики", short: "Профессор физики", icon: "🦉", color: "#CE82FF", minXp: 2200, nextXp: null }
  ];

  function createDefaultQuests() {
    return [
      { id: "lessons_2", title: "Пройди 2 урока", icon: "🎯", target: 2, progress: 0, rewardXp: 30, claimed: false },
      { id: "xp_80", title: "Заработай 80 XP", icon: "⚡", target: 80, progress: 0, rewardXp: 25, claimed: false },
      { id: "perfect_5", title: "Серия 5 верных подряд", icon: "🔥", target: 5, progress: 0, rewardXp: 35, claimed: false }
    ];
  }

  function getLocalDateStr(dateObj) {
    const d = dateObj || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function getYesterdayDateStr(baseDateObj) {
    const d = baseDateObj ? new Date(baseDateObj.getTime()) : new Date();
    d.setDate(d.getDate() - 1);
    return getLocalDateStr(d);
  }

  function utf8ByteLength(str) {
    if (typeof str !== "string") return 0;
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(str).length;
    }
    try {
      return unescape(encodeURIComponent(str)).length;
    } catch (_e) {
      return str.length * 2;
    }
  }

  function createDefaultState() {
    const today = getLocalDateStr();
    return {
      version: 1,
      activeCourse: "tasks_typical",
      xp: 0,
      todayXp: 0,
      todayDate: today,
      streak: 0,
      lastActiveDate: "",
      hearts: MAX_HEARTS,
      maxHearts: MAX_HEARTS,
      infiniteHearts: true,
      theme: "auto",
      completedNodes: {},
      masteredItems: {},
      mistakes: [],
      dailyQuests: createDefaultQuests(),
      dailyCounts: {
        date: today,
        lessons: 0,
        maxCombo: 0,
        exercises: 0
      },
      totalLessons: 0,
      totalCorrect: 0,
      totalAnswered: 0,
      updatedAt: 0
    };
  }

  let _state = createDefaultState();
  let _initialized = false;
  const _listeners = new Set();

  function notifyListeners() {
    _listeners.forEach(function (fn) {
      try {
        fn(_state);
      } catch (_e) {
        // Ignore subscriber exceptions
      }
    });
  }

  function getTelegramCloudStorage() {
    try {
      const tg = global.Telegram && global.Telegram.WebApp;
      if (!tg || !tg.CloudStorage) return null;
      if (typeof tg.isVersionAtLeast === "function" && !tg.isVersionAtLeast("6.9")) {
        return null;
      }
      return tg.CloudStorage;
    } catch (_e) {
      return null;
    }
  }

  function normalizeQuests(rawQuests) {
    const defaults = createDefaultQuests();
    if (!Array.isArray(rawQuests)) return defaults;
    const byId = {};
    rawQuests.forEach(function (q) {
      if (q && q.id) byId[q.id] = q;
    });
    return defaults.map(function (def) {
      const found = byId[def.id];
      if (!found) return def;
      return {
        id: def.id,
        title: def.title,
        icon: def.icon,
        target: def.target,
        progress: Math.max(0, Math.min(def.target, Number(found.progress) || 0)),
        rewardXp: def.rewardXp,
        claimed: !!found.claimed
      };
    });
  }

  function normalizeState(raw) {
    const def = createDefaultState();
    if (!raw || typeof raw !== "object") return def;

    const s = Object.assign({}, def);
    s.activeCourse = VALID_COURSES.indexOf(raw.activeCourse) >= 0 ? raw.activeCourse : def.activeCourse;
    s.xp = Math.max(0, Math.floor(Number(raw.xp) || 0));
    s.todayXp = Math.max(0, Math.floor(Number(raw.todayXp) || 0));
    s.todayDate = typeof raw.todayDate === "string" && raw.todayDate ? raw.todayDate : def.todayDate;
    s.streak = Math.max(0, Math.floor(Number(raw.streak) || 0));
    s.lastActiveDate = typeof raw.lastActiveDate === "string" ? raw.lastActiveDate : "";
    s.hearts = Math.max(0, Math.min(MAX_HEARTS, raw.hearts === undefined ? MAX_HEARTS : Math.floor(Number(raw.hearts) || 0)));
    s.maxHearts = MAX_HEARTS;
    s.infiniteHearts = raw.infiniteHearts === undefined ? true : !!raw.infiniteHearts;
    s.theme = VALID_THEMES.indexOf(raw.theme) >= 0 ? raw.theme : "auto";

    s.completedNodes = {};
    if (raw.completedNodes && typeof raw.completedNodes === "object") {
      Object.keys(raw.completedNodes).forEach(function (nodeId) {
        const n = raw.completedNodes[nodeId];
        if (!n || typeof n !== "object") return;
        s.completedNodes[nodeId] = {
          stars: Math.max(1, Math.min(3, Math.floor(Number(n.stars) || 1))),
          legendary: !!n.legendary,
          bestAcc: Math.max(0, Math.min(100, Math.round(Number(n.bestAcc) || 0))),
          ts: Number(n.ts) || 0
        };
      });
    }

    s.masteredItems = {};
    if (raw.masteredItems && typeof raw.masteredItems === "object") {
      Object.keys(raw.masteredItems).forEach(function (k) {
        const m = raw.masteredItems[k];
        if (!m || typeof m !== "object") return;
        s.masteredItems[k] = {
          hits: Math.max(0, Math.floor(Number(m.hits) || 0)),
          misses: Math.max(0, Math.floor(Number(m.misses) || 0)),
          lastTs: Number(m.lastTs) || 0,
          nextReviewTs: Number(m.nextReviewTs) || 0
        };
      });
    }

    s.mistakes = [];
    if (Array.isArray(raw.mistakes)) {
      const seen = new Set();
      raw.mistakes.forEach(function (m) {
        if (!m || !m.key || seen.has(m.key)) return;
        seen.add(m.key);
        s.mistakes.push({
          key: String(m.key),
          courseId: String(m.courseId || "tasks_typical"),
          secIdx: Math.max(1, Math.min(4, Number(m.secIdx) || 1)),
          kind: String(m.kind || ""),
          refId: m.refId !== undefined && m.refId !== null ? m.refId : "",
          addedTs: Number(m.addedTs) || Date.now(),
          practiceHits: Math.max(0, Math.floor(Number(m.practiceHits) || 0))
        });
      });
    }

    s.dailyQuests = normalizeQuests(raw.dailyQuests);
    const dc = raw.dailyCounts && typeof raw.dailyCounts === "object" ? raw.dailyCounts : {};
    s.dailyCounts = {
      date: typeof dc.date === "string" && dc.date ? dc.date : s.todayDate,
      lessons: Math.max(0, Math.floor(Number(dc.lessons) || 0)),
      maxCombo: Math.max(0, Math.floor(Number(dc.maxCombo) || 0)),
      exercises: Math.max(0, Math.floor(Number(dc.exercises) || 0))
    };

    s.totalLessons = Math.max(0, Math.floor(Number(raw.totalLessons) || 0));
    s.totalCorrect = Math.max(0, Math.floor(Number(raw.totalCorrect) || 0));
    s.totalAnswered = Math.max(0, Math.floor(Number(raw.totalAnswered) || 0));
    s.updatedAt = Number(raw.updatedAt) || 0;

    return s;
  }

  function ensureDailyReset(stateObj) {
    const s = stateObj || _state;
    const today = getLocalDateStr();
    const yesterday = getYesterdayDateStr();
    let changed = false;

    if (s.lastActiveDate && s.lastActiveDate !== today && s.lastActiveDate !== yesterday && s.streak > 0) {
      s.streak = 0;
      changed = true;
    }

    if (s.todayDate !== today) {
      s.todayDate = today;
      s.todayXp = 0;
      s.dailyQuests = createDefaultQuests();
      s.dailyCounts = {
        date: today,
        lessons: 0,
        maxCombo: 0,
        exercises: 0
      };
      changed = true;
    } else if (!s.dailyCounts || s.dailyCounts.date !== today) {
      s.dailyCounts = {
        date: today,
        lessons: 0,
        maxCombo: 0,
        exercises: 0
      };
      changed = true;
    }

    return changed;
  }

  function touchActivity(stateObj) {
    const s = stateObj || _state;
    const today = getLocalDateStr();
    const yesterday = getYesterdayDateStr();

    if (s.lastActiveDate === today) {
      if (s.streak === 0) s.streak = 1;
      return;
    }
    if (s.lastActiveDate === yesterday) {
      s.streak = Math.max(1, s.streak + 1);
    } else {
      s.streak = 1;
    }
    s.lastActiveDate = today;
  }

  function evaluateQuests(stateObj) {
    const s = stateObj || _state;
    const newlyClaimed = [];
    let loopGuard = 0;
    let claimedInPass = true;

    while (claimedInPass && loopGuard < 5) {
      claimedInPass = false;
      loopGuard += 1;

      for (let i = 0; i < s.dailyQuests.length; i += 1) {
        const q = s.dailyQuests[i];
        let val = 0;
        if (q.id === "lessons_2") val = s.dailyCounts.lessons;
        else if (q.id === "xp_80") val = s.todayXp;
        else if (q.id === "perfect_5") val = s.dailyCounts.maxCombo;

        q.progress = Math.max(0, Math.min(q.target, val));

        if (!q.claimed && q.progress >= q.target) {
          q.claimed = true;
          s.xp += q.rewardXp;
          s.todayXp += q.rewardXp;
          newlyClaimed.push({ id: q.id, title: q.title, icon: q.icon, rewardXp: q.rewardXp });
          claimedInPass = true;
        }
      }
    }
    return newlyClaimed;
  }

  // Compact serialization for Telegram CloudStorage (<4096 bytes per key guaranteed)
  function serializeCoreForCloud(s) {
    const payload = {
      v: 1,
      c: s.activeCourse,
      xp: s.xp,
      tx: s.todayXp,
      td: s.todayDate,
      st: s.streak,
      la: s.lastActiveDate,
      h: s.hearts,
      ih: s.infiniteHearts ? 1 : 0,
      th: s.theme,
      dq: s.dailyQuests.map(function (q) {
        return [q.id, q.progress, q.claimed ? 1 : 0];
      }),
      dc: [s.dailyCounts.date, s.dailyCounts.lessons, s.dailyCounts.maxCombo, s.dailyCounts.exercises],
      tl: s.totalLessons,
      tc: s.totalCorrect,
      ta: s.totalAnswered,
      mk: s.mistakes.map(function (m) {
        return [m.key, m.courseId, m.secIdx, m.kind, m.refId, Math.floor((m.addedTs || 0) / 1000), m.practiceHits || 0];
      }),
      u: s.updatedAt
    };

    let json = JSON.stringify(payload);
    while (utf8ByteLength(json) > MAX_CS_BYTES && payload.mk.length > 0) {
      payload.mk.pop();
      json = JSON.stringify(payload);
    }
    return json;
  }

  function serializeDoneForCloud(s) {
    const cn = {};
    const nodeEntries = Object.keys(s.completedNodes).map(function (id) {
      return { id: id, n: s.completedNodes[id] };
    });
    nodeEntries.sort(function (a, b) {
      return (b.n.ts || 0) - (a.n.ts || 0);
    });

    const payload = { v: 1, cn: cn, mi: {}, u: s.updatedAt };
    for (let i = 0; i < nodeEntries.length; i += 1) {
      const e = nodeEntries[i];
      payload.cn[e.id] = [e.n.stars, e.n.legendary ? 1 : 0, e.n.bestAcc, Math.floor((e.n.ts || 0) / 1000)];
      if (utf8ByteLength(JSON.stringify(payload)) > MAX_CS_BYTES) {
        delete payload.cn[e.id];
        break;
      }
    }

    const miEntries = Object.keys(s.masteredItems).map(function (k) {
      return { k: k, m: s.masteredItems[k] };
    });
    miEntries.sort(function (a, b) {
      return (b.m.lastTs || 0) - (a.m.lastTs || 0);
    });

    let baseJson = JSON.stringify(payload);
    let currentBytes = utf8ByteLength(baseJson);

    for (let j = 0; j < miEntries.length; j += 1) {
      const item = miEntries[j];
      const val = [
        item.m.hits,
        item.m.misses,
        Math.floor((item.m.lastTs || 0) / 1000),
        Math.floor((item.m.nextReviewTs || 0) / 1000)
      ];
      const deltaStr = JSON.stringify(item.k) + ":" + JSON.stringify(val) + ",";
      if (currentBytes + utf8ByteLength(deltaStr) > MAX_CS_BYTES) {
        break;
      }
      payload.mi[item.k] = val;
      currentBytes += utf8ByteLength(deltaStr);
    }

    let finalJson = JSON.stringify(payload);
    const miKeys = Object.keys(payload.mi);
    while (utf8ByteLength(finalJson) > MAX_CS_BYTES && miKeys.length > 0) {
      const dropKey = miKeys.pop();
      delete payload.mi[dropKey];
      finalJson = JSON.stringify(payload);
    }
    return finalJson;
  }

  function parseCloudParts(coreStr, doneStr) {
    let core = null;
    let done = null;
    try {
      if (coreStr && typeof coreStr === "string" && coreStr.trim()) {
        core = JSON.parse(coreStr);
      }
    } catch (_e) {
      core = null;
    }
    try {
      if (doneStr && typeof doneStr === "string" && doneStr.trim()) {
        done = JSON.parse(doneStr);
      }
    } catch (_e) {
      done = null;
    }
    if (!core && !done) return null;

    const raw = createDefaultState();
    if (core && typeof core === "object") {
      raw.activeCourse = core.c || raw.activeCourse;
      raw.xp = Number(core.xp) || 0;
      raw.todayXp = Number(core.tx) || 0;
      raw.todayDate = core.td || raw.todayDate;
      raw.streak = Number(core.st) || 0;
      raw.lastActiveDate = core.la || "";
      raw.hearts = core.h !== undefined ? Number(core.h) : MAX_HEARTS;
      raw.infiniteHearts = core.ih !== undefined ? !!core.ih : true;
      raw.theme = core.th || "auto";
      if (Array.isArray(core.dq)) {
        raw.dailyQuests = core.dq.map(function (row) {
          return { id: row[0], progress: Number(row[1]) || 0, claimed: !!row[2] };
        });
      }
      if (Array.isArray(core.dc)) {
        raw.dailyCounts = {
          date: core.dc[0] || raw.todayDate,
          lessons: Number(core.dc[1]) || 0,
          maxCombo: Number(core.dc[2]) || 0,
          exercises: Number(core.dc[3]) || 0
        };
      }
      raw.totalLessons = Number(core.tl) || 0;
      raw.totalCorrect = Number(core.tc) || 0;
      raw.totalAnswered = Number(core.ta) || 0;
      if (Array.isArray(core.mk)) {
        raw.mistakes = core.mk.map(function (row) {
          return {
            key: row[0],
            courseId: row[1],
            secIdx: Number(row[2]) || 1,
            kind: row[3] || "",
            refId: row[4],
            addedTs: (Number(row[5]) || 0) * 1000,
            practiceHits: Number(row[6]) || 0
          };
        });
      }
      raw.updatedAt = Math.max(raw.updatedAt, Number(core.u) || 0);
    }

    if (done && typeof done === "object") {
      if (done.cn && typeof done.cn === "object") {
        Object.keys(done.cn).forEach(function (id) {
          const row = done.cn[id];
          if (!Array.isArray(row)) return;
          raw.completedNodes[id] = {
            stars: Number(row[0]) || 1,
            legendary: !!row[1],
            bestAcc: Number(row[2]) || 0,
            ts: (Number(row[3]) || 0) * 1000
          };
        });
      }
      if (done.mi && typeof done.mi === "object") {
        Object.keys(done.mi).forEach(function (k) {
          const row = done.mi[k];
          if (!Array.isArray(row)) return;
          raw.masteredItems[k] = {
            hits: Number(row[0]) || 0,
            misses: Number(row[1]) || 0,
            lastTs: (Number(row[2]) || 0) * 1000,
            nextReviewTs: (Number(row[3]) || 0) * 1000
          };
        });
      }
      raw.updatedAt = Math.max(raw.updatedAt, Number(done.u) || 0);
    }

    return normalizeState(raw);
  }

  function mergeStates(localState, cloudState) {
    if (!cloudState) return localState;
    if (!localState || localState.updatedAt === 0) return cloudState;

    const newer = cloudState.updatedAt > localState.updatedAt ? cloudState : localState;
    const older = newer === cloudState ? localState : cloudState;

    const merged = normalizeState(newer);
    merged.xp = Math.max(localState.xp, cloudState.xp);
    merged.totalLessons = Math.max(localState.totalLessons, cloudState.totalLessons);
    merged.totalCorrect = Math.max(localState.totalCorrect, cloudState.totalCorrect);
    merged.totalAnswered = Math.max(localState.totalAnswered, cloudState.totalAnswered);

    if (localState.todayDate === cloudState.todayDate) {
      merged.todayXp = Math.max(localState.todayXp, cloudState.todayXp);
      merged.dailyCounts.lessons = Math.max(localState.dailyCounts.lessons, cloudState.dailyCounts.lessons);
      merged.dailyCounts.maxCombo = Math.max(localState.dailyCounts.maxCombo, cloudState.dailyCounts.maxCombo);
      merged.dailyCounts.exercises = Math.max(localState.dailyCounts.exercises, cloudState.dailyCounts.exercises);
      for (let i = 0; i < merged.dailyQuests.length; i += 1) {
        const mq = merged.dailyQuests[i];
        const oq = older.dailyQuests.find(function (q) {
          return q.id === mq.id;
        });
        if (oq) {
          mq.progress = Math.max(mq.progress, oq.progress);
          mq.claimed = mq.claimed || oq.claimed;
        }
      }
    }

    if (localState.lastActiveDate === cloudState.lastActiveDate) {
      merged.streak = Math.max(localState.streak, cloudState.streak);
    }

    // Union completedNodes taking best stars / bestAcc / legendary
    Object.keys(older.completedNodes).forEach(function (nodeId) {
      const o = older.completedNodes[nodeId];
      const n = merged.completedNodes[nodeId];
      if (!n) {
        merged.completedNodes[nodeId] = Object.assign({}, o);
      } else {
        merged.completedNodes[nodeId] = {
          stars: Math.max(n.stars, o.stars),
          legendary: n.legendary || o.legendary,
          bestAcc: Math.max(n.bestAcc, o.bestAcc),
          ts: Math.max(n.ts, o.ts)
        };
      }
    });

    // Union masteredItems keeping most recent record
    Object.keys(older.masteredItems).forEach(function (k) {
      const o = older.masteredItems[k];
      const n = merged.masteredItems[k];
      if (!n || (o.lastTs || 0) > (n.lastTs || 0)) {
        merged.masteredItems[k] = Object.assign({}, o);
      }
    });

    merged.updatedAt = Math.max(localState.updatedAt, cloudState.updatedAt);
    return merged;
  }

  function loadFromLocalStorage() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return null;
      return normalizeState(JSON.parse(raw));
    } catch (_e) {
      return null;
    }
  }

  function saveToLocalStorage(s) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(LOCAL_KEY, JSON.stringify(s));
    } catch (_e) {
      // Ignore quota errors in restricted webviews
    }
  }

  function saveToCloudStorage(s) {
    const cs = getTelegramCloudStorage();
    if (!cs || typeof cs.setItem !== "function") return;
    try {
      const coreJson = serializeCoreForCloud(s);
      const doneJson = serializeDoneForCloud(s);
      cs.setItem(CS_CORE_KEY, coreJson, function () {});
      cs.setItem(CS_DONE_KEY, doneJson, function () {});
    } catch (_e) {
      // Ignore CloudStorage errors
    }
  }

  function readCloudStorage(cb) {
    const cs = getTelegramCloudStorage();
    if (!cs) {
      cb(null);
      return;
    }

    let finished = false;
    const finish = function (val) {
      if (finished) return;
      finished = true;
      cb(val);
    };

    const timer = setTimeout(function () {
      finish(null);
    }, 1500);

    try {
      if (typeof cs.getItems === "function") {
        cs.getItems([CS_CORE_KEY, CS_DONE_KEY], function (err, values) {
          clearTimeout(timer);
          if (err || !values) {
            finish(null);
            return;
          }
          finish(parseCloudParts(values[CS_CORE_KEY], values[CS_DONE_KEY]));
        });
      } else if (typeof cs.getItem === "function") {
        cs.getItem(CS_CORE_KEY, function (err1, coreStr) {
          if (err1) {
            clearTimeout(timer);
            finish(null);
            return;
          }
          cs.getItem(CS_DONE_KEY, function (err2, doneStr) {
            clearTimeout(timer);
            if (err2) {
              finish(parseCloudParts(coreStr, null));
              return;
            }
            finish(parseCloudParts(coreStr, doneStr));
          });
        });
      } else {
        clearTimeout(timer);
        finish(null);
      }
    } catch (_e) {
      clearTimeout(timer);
      finish(null);
    }
  }

  function clearCloudStorage() {
    const cs = getTelegramCloudStorage();
    if (!cs) return;
    try {
      if (typeof cs.removeItems === "function") {
        cs.removeItems([CS_CORE_KEY, CS_DONE_KEY], function () {});
      } else if (typeof cs.removeItem === "function") {
        cs.removeItem(CS_CORE_KEY, function () {});
        cs.removeItem(CS_DONE_KEY, function () {});
      } else if (typeof cs.setItem === "function") {
        cs.setItem(CS_CORE_KEY, "", function () {});
        cs.setItem(CS_DONE_KEY, "", function () {});
      }
    } catch (_e) {
      // Ignore
    }
  }

  function getNodeIdFullSection(courseId, secIdx) {
    return String(courseId || "tasks_typical") + "_s" + String(secIdx) + "_full";
  }

  const PhysState = {
    COURSES: VALID_COURSES.slice(),
    SECTIONS: SECTION_META.slice(),
    LEAGUES: LEAGUES.slice(),

    init: function (onReady) {
      const localLoaded = loadFromLocalStorage();
      _state = localLoaded || createDefaultState();
      ensureDailyReset(_state);
      _initialized = true;

      return new Promise(function (resolve) {
        readCloudStorage(function (cloudState) {
          if (cloudState) {
            _state = mergeStates(localLoaded, cloudState);
            ensureDailyReset(_state);
            saveToLocalStorage(_state);
          } else if (localLoaded && localLoaded.updatedAt > 0) {
            saveToCloudStorage(_state);
          }
          notifyListeners();
          if (typeof onReady === "function") {
            try {
              onReady(_state);
            } catch (_e) {
              // Ignore callback exception
            }
          }
          resolve(_state);
        });
      });
    },

    get: function () {
      if (!_initialized) {
        const localLoaded = loadFromLocalStorage();
        if (localLoaded) _state = localLoaded;
        _initialized = true;
      }
      if (ensureDailyReset(_state)) {
        saveToLocalStorage(_state);
      }
      return _state;
    },

    save: function () {
      ensureDailyReset(_state);
      _state.updatedAt = Date.now();
      saveToLocalStorage(_state);
      saveToCloudStorage(_state);
      notifyListeners();
      return _state;
    },

    subscribe: function (fn) {
      if (typeof fn === "function") _listeners.add(fn);
      return function () {
        _listeners.delete(fn);
      };
    },

    setCourse: function (courseId) {
      if (VALID_COURSES.indexOf(courseId) < 0) return _state.activeCourse;
      _state.activeCourse = courseId;
      PhysState.save();
      return _state.activeCourse;
    },

    setTheme: function (theme) {
      if (VALID_THEMES.indexOf(theme) < 0) return _state.theme;
      _state.theme = theme;
      PhysState.save();
      return _state.theme;
    },

    toggleInfiniteHearts: function () {
      _state.infiniteHearts = !_state.infiniteHearts;
      if (_state.infiniteHearts) {
        _state.hearts = MAX_HEARTS;
      }
      PhysState.save();
      return _state.infiniteHearts;
    },

    loseHeart: function () {
      if (_state.infiniteHearts) {
        return { hearts: _state.hearts, infinite: true, outOfHearts: false };
      }
      _state.hearts = Math.max(0, _state.hearts - 1);
      PhysState.save();
      return { hearts: _state.hearts, infinite: false, outOfHearts: _state.hearts === 0 };
    },

    refillHearts: function (amount) {
      if (typeof amount === "number" && amount > 0) {
        _state.hearts = Math.min(MAX_HEARTS, _state.hearts + Math.floor(amount));
      } else {
        _state.hearts = MAX_HEARTS;
      }
      PhysState.save();
      return _state.hearts;
    },

    recordAnswer: function (payload) {
      const p = payload || {};
      ensureDailyReset(_state);

      const now = Date.now();
      const key = p.key ? String(p.key) : "";
      const courseId = String(p.courseId || _state.activeCourse || "tasks_typical");
      const secIdx = Math.max(1, Math.min(4, Number(p.secIdx) || 1));
      const kind = String(p.kind || "");
      const refId = p.refId !== undefined && p.refId !== null ? p.refId : "";
      const correct = !!p.correct;
      const combo = Math.max(0, Math.floor(Number(p.combo) || 0));
      const isPractice = !!p.isPractice;
      const isRetry = !!p.isRetry;

      _state.totalAnswered += 1;
      _state.dailyCounts.exercises += 1;

      let xpDelta = 0;
      let mistakeAdded = false;
      let mistakeCleared = false;
      let masteredEntry = null;

      if (correct) {
        _state.totalCorrect += 1;
        const baseXp = isRetry ? 5 : 10;
        const comboBonus = combo >= 5 ? 5 : combo >= 3 ? 2 : 0;
        xpDelta = baseXp + comboBonus;
        _state.xp += xpDelta;
        _state.todayXp += xpDelta;
        _state.dailyCounts.maxCombo = Math.max(_state.dailyCounts.maxCombo, Math.max(1, combo));
        touchActivity(_state);
      }

      // SM-2 lite SRS update (2-day exam sprint tuning: miss->2h, hit1->6h, hit2->18h, hit3+->48h)
      if (key) {
        const prev = _state.masteredItems[key] || { hits: 0, misses: 0, lastTs: 0, nextReviewTs: 0 };
        if (correct) {
          const nextHits = prev.hits + 1;
          const interval =
            nextHits === 1
              ? SRS_INTERVALS_MS.hit1
              : nextHits === 2
              ? SRS_INTERVALS_MS.hit2
              : SRS_INTERVALS_MS.hit3;
          masteredEntry = {
            hits: nextHits,
            misses: prev.misses,
            lastTs: now,
            nextReviewTs: now + interval
          };
        } else {
          masteredEntry = {
            hits: 0,
            misses: prev.misses + 1,
            lastTs: now,
            nextReviewTs: now + SRS_INTERVALS_MS.miss
          };
        }
        _state.masteredItems[key] = masteredEntry;

        // Mistakes queue management (deduped by key; removed when answered right twice in Practice)
        const existingIdx = _state.mistakes.findIndex(function (m) {
          return m.key === key;
        });

        if (!correct) {
          if (existingIdx >= 0) {
            const existing = _state.mistakes[existingIdx];
            existing.addedTs = now;
            existing.practiceHits = 0;
            if (courseId) existing.courseId = courseId;
            if (secIdx) existing.secIdx = secIdx;
            if (kind) existing.kind = kind;
            if (refId !== "") existing.refId = refId;
          } else {
            _state.mistakes.unshift({
              key: key,
              courseId: courseId,
              secIdx: secIdx,
              kind: kind,
              refId: refId,
              addedTs: now,
              practiceHits: 0
            });
            mistakeAdded = true;
          }
        } else if (isPractice && existingIdx >= 0) {
          const entry = _state.mistakes[existingIdx];
          entry.practiceHits = (entry.practiceHits || 0) + 1;
          if (entry.practiceHits >= 2) {
            _state.mistakes.splice(existingIdx, 1);
            mistakeCleared = true;
          }
        }
      }

      const questRewards = evaluateQuests(_state);
      const questBonus = questRewards.reduce(function (sum, q) {
        return sum + q.rewardXp;
      }, 0);

      PhysState.save();

      return {
        xpDelta: xpDelta,
        questRewards: questRewards,
        totalXpAdded: xpDelta + questBonus,
        mistakeAdded: mistakeAdded,
        mistakeCleared: mistakeCleared,
        masteredEntry: masteredEntry
      };
    },

    completeNode: function (nodeId, opts) {
      const o = opts || {};
      ensureDailyReset(_state);

      const acc = Math.max(0, Math.min(100, Math.round(Number(o.acc !== undefined ? o.acc : 100))));
      const legendary = !!o.legendary;
      const stars = acc >= 90 ? 3 : acc >= 70 ? 2 : 1;
      const now = Date.now();

      let nodeRecord = null;
      if (nodeId) {
        const key = String(nodeId);
        const prev = _state.completedNodes[key];
        nodeRecord = {
          stars: prev ? Math.max(prev.stars, stars) : stars,
          legendary: prev ? prev.legendary || legendary : legendary,
          bestAcc: prev ? Math.max(prev.bestAcc, acc) : acc,
          ts: now
        };
        _state.completedNodes[key] = nodeRecord;
      }

      const bonusXp = typeof o.bonusXp === "number" ? Math.max(0, Math.floor(o.bonusXp)) : legendary ? 40 : 20;
      const extraXp = o.creditXpEarned && typeof o.xpEarned === "number" ? Math.max(0, Math.floor(o.xpEarned)) : 0;
      const directAdd = bonusXp + extraXp;

      _state.xp += directAdd;
      _state.todayXp += directAdd;
      _state.dailyCounts.lessons += 1;
      _state.totalLessons += 1;
      touchActivity(_state);

      const questRewards = evaluateQuests(_state);
      const questBonus = questRewards.reduce(function (sum, q) {
        return sum + q.rewardXp;
      }, 0);

      PhysState.save();

      return {
        node: nodeRecord,
        stars: stars,
        bonusXp: bonusXp,
        questRewards: questRewards,
        totalAddedXp: directAdd + questBonus
      };
    },

    getNodeIdFullSection: getNodeIdFullSection,

    getSectionProgress: function (courseData, secIdx) {
      const s = PhysState.get();
      const idx = Number(secIdx);
      const courseId = courseData && courseData.courseId ? courseData.courseId : s.activeCourse;
      const sec =
        courseData && Array.isArray(courseData.sections)
          ? courseData.sections.find(function (item) {
              return Number(item.secIdx) === idx;
            })
          : null;

      const subLessons = sec && Array.isArray(sec.subLessons) ? sec.subLessons : [];
      const total = Math.max(1, subLessons.length);
      let done = 0;
      let stars = 0;
      let allSubLegendary = subLessons.length > 0;

      subLessons.forEach(function (u) {
        const rec = s.completedNodes[u.id];
        if (rec) {
          done += 1;
          stars += rec.stars || 1;
          if (!rec.legendary) allSubLegendary = false;
        } else {
          allSubLegendary = false;
        }
      });

      const fullId = getNodeIdFullSection(courseId, idx);
      const fullRec = s.completedNodes[fullId];
      const fullDone = !!fullRec;

      if (fullDone) {
        done = total;
        stars = Math.max(stars, (fullRec.stars || 3) * total);
      }

      const legendary = !!(allSubLegendary || (fullRec && fullRec.legendary));
      const pct = Math.min(100, Math.round((done / total) * 100));

      return {
        done: done,
        total: total,
        pct: pct,
        legendary: legendary,
        fullDone: fullDone,
        stars: stars,
        maxStars: total * 3
      };
    },

    getTwoDayPlanStatus: function (allLoaded) {
      const s = PhysState.get();
      const loaded = allLoaded && typeof allLoaded === "object" ? allLoaded : {};
      const tasksData = loaded.tasks_typical || loaded.tasks_all || null;
      const formulasData = loaded.formulas_54 || null;
      const theoryData = loaded.theory_short || loaded.theory_full || null;

      // Today readiness: 54 core formulas (from formulas_54 / theory_short) + 2 exam slips + SI constants
      const masteredFormulaIds = new Set();
      let examSlip140 = false;
      let examSlipPhoto = false;
      let constantsHits = 0;

      Object.keys(s.masteredItems).forEach(function (k) {
        const entry = s.masteredItems[k];
        if (!entry || entry.hits < 1) return;
        const fMatch = k.match(/^(?:formulas_54:)?formula:(\d+):/);
        if (fMatch) {
          masteredFormulaIds.add(Number(fMatch[1]));
        }
        if (k.indexOf("rgr3_140") >= 0) examSlip140 = true;
        if (k.indexOf("exam_photo") >= 0) examSlipPhoto = true;
        if (k.indexOf("const:") === 0) constantsHits += 1;
      });

      const formulasList =
        formulasData && Array.isArray(formulasData.formulas54) && formulasData.formulas54.length
          ? formulasData.formulas54
          : loaded.theory_short && Array.isArray(loaded.theory_short.formulas54) && loaded.theory_short.formulas54.length
          ? loaded.theory_short.formulas54
          : null;

      // Also credit formulaIds from completed nodes in the dedicated formulas_54 course
      if (formulasData && Array.isArray(formulasData.sections)) {
        formulasData.sections.forEach(function (sec) {
          const fullKey = getNodeIdFullSection("formulas_54", sec.secIdx);
          const secFullDone = !!s.completedNodes[fullKey];
          if (secFullDone && formulasList) {
            formulasList.forEach(function (f) {
              if (Number(f.secIdx) === Number(sec.secIdx)) {
                masteredFormulaIds.add(Number(f.id));
              }
            });
          }
          (sec.subLessons || []).forEach(function (u) {
            if (s.completedNodes[u.id] && Array.isArray(u.formulaIds)) {
              u.formulaIds.forEach(function (fid) {
                masteredFormulaIds.add(Number(fid));
              });
            }
          });
        });
      }

      const formulasTotal = formulasList ? formulasList.length : 54;
      const formulasMastered = Math.min(formulasTotal, masteredFormulaIds.size);
      const examSlipsDone = (examSlip140 ? 1 : 0) + (examSlipPhoto ? 1 : 0);
      const constantsDone = !!s.completedNodes["practice_constants"] || constantsHits >= 2;

      // Compute section readiness even if dataset not loaded yet (using canonical node IDs)
      function computeCourseSecPct(courseData, coursePrefix, secIdx) {
        if (courseData) {
          return PhysState.getSectionProgress(courseData, secIdx).pct;
        }
        const fullKey = getNodeIdFullSection(coursePrefix, secIdx);
        if (s.completedNodes[fullKey]) return 100;
        const unitCount = secIdx <= 2 ? 4 : 3;
        const shortPrefix =
          coursePrefix === "tasks_typical"
            ? "tt"
            : coursePrefix === "tasks_all"
            ? "ta"
            : coursePrefix === "formulas_54"
            ? "f54"
            : coursePrefix === "theory_short"
            ? "ts"
            : "tf";
        let hits = 0;
        Object.keys(s.completedNodes).forEach(function (nid) {
          if (
            nid.indexOf(coursePrefix + "_s" + secIdx + "_") === 0 ||
            nid.indexOf(shortPrefix + "_s" + secIdx + "_") === 0
          ) {
            hits += 1;
          }
        });
        return Math.min(100, Math.round((hits / unitCount) * 100));
      }

      const sections = SECTION_META.map(function (meta) {
        const tasksTypicalPct = computeCourseSecPct(loaded.tasks_typical || tasksData, "tasks_typical", meta.secIdx);
        const tasksAllPct = loaded.tasks_all ? PhysState.getSectionProgress(loaded.tasks_all, meta.secIdx).pct : 0;
        const tasksPct = Math.max(tasksTypicalPct, tasksAllPct);

        const formulasPct = computeCourseSecPct(formulasData, "formulas_54", meta.secIdx);

        const theoryShortPct = computeCourseSecPct(loaded.theory_short || theoryData, "theory_short", meta.secIdx);
        const theoryFullPct = loaded.theory_full ? PhysState.getSectionProgress(loaded.theory_full, meta.secIdx).pct : 0;
        const theoryPct = Math.max(theoryShortPct, theoryFullPct);

        const pct = Math.round((tasksPct + formulasPct + theoryPct) / 3);
        return {
          secIdx: meta.secIdx,
          short: meta.short,
          full: meta.full,
          color: meta.color,
          daySlot: meta.daySlot,
          tasksPct: tasksPct,
          formulasPct: formulasPct,
          theoryPct: theoryPct,
          pct: pct
        };
      });

      const formulasCoursePct = Math.round(
        sections.reduce(function (sum, sec) {
          return sum + sec.formulasPct;
        }, 0) / Math.max(1, sections.length)
      );
      const formulasMasteredPct = Math.round((formulasMastered / Math.max(1, formulasTotal)) * 100);
      const formulasTodayPct = Math.max(formulasMasteredPct, formulasCoursePct);
      const slipsPct = Math.round((examSlipsDone / 2) * 100);
      const constPct = constantsDone ? 100 : Math.min(90, constantsHits * 45);
      const todayPct = Math.round(formulasTodayPct * 0.5 + slipsPct * 0.3 + constPct * 0.2);

      const day1Sections = sections.filter(function (x) {
        return x.secIdx === 1 || x.secIdx === 2;
      });
      const day2Sections = sections.filter(function (x) {
        return x.secIdx === 3 || x.secIdx === 4;
      });

      const day1Pct = Math.round((day1Sections[0].pct + day1Sections[1].pct) / 2);
      const day2Pct = Math.round((day2Sections[0].pct + day2Sections[1].pct) / 2);
      const overallPct = Math.round(todayPct * 0.2 + day1Pct * 0.4 + day2Pct * 0.4);

      return {
        overallPct: overallPct,
        today: {
          label: "Сегодня · Разгон",
          pct: todayPct,
          formulasMastered: formulasMastered,
          formulasTotal: formulasTotal,
          formulasPct: formulasTodayPct,
          formulasCoursePct: formulasCoursePct,
          examSlipsDone: examSlipsDone,
          examSlipsTotal: 2,
          examSlip140: examSlip140,
          examSlipPhoto: examSlipPhoto,
          constantsDone: constantsDone
        },
        day1: {
          label: "День 1 · Разделы I и II",
          pct: day1Pct,
          sections: day1Sections
        },
        day2: {
          label: "День 2 · Разделы III и IV",
          pct: day2Pct,
          sections: day2Sections
        },
        sections: sections
      };
    },

    getLeagueInfo: function (xpInput) {
      const xp = Math.max(0, Math.floor(Number(xpInput !== undefined ? xpInput : PhysState.get().xp) || 0));
      let current = LEAGUES[0];
      for (let i = 0; i < LEAGUES.length; i += 1) {
        if (xp >= LEAGUES[i].minXp) {
          current = LEAGUES[i];
        }
      }
      const nextLeague = current.idx + 1 < LEAGUES.length ? LEAGUES[current.idx + 1] : null;
      const pct = nextLeague
        ? Math.max(0, Math.min(100, Math.round(((xp - current.minXp) / (nextLeague.minXp - current.minXp)) * 100)))
        : 100;

      return {
        idx: current.idx,
        name: current.name,
        short: current.short,
        icon: current.icon,
        color: current.color,
        xp: xp,
        minXp: current.minXp,
        nextXp: nextLeague ? nextLeague.minXp : null,
        nextName: nextLeague ? nextLeague.name : null,
        xpToNext: nextLeague ? Math.max(0, nextLeague.minXp - xp) : 0,
        pct: pct
      };
    },

    getDueReviewKeys: function (limit) {
      const s = PhysState.get();
      const now = Date.now();
      const maxItems = limit || 20;
      return Object.keys(s.masteredItems)
        .filter(function (k) {
          const m = s.masteredItems[k];
          return m && m.nextReviewTs && m.nextReviewTs <= now;
        })
        .sort(function (a, b) {
          return (s.masteredItems[a].nextReviewTs || 0) - (s.masteredItems[b].nextReviewTs || 0);
        })
        .slice(0, maxItems);
    },

    buildTelegramSummary: function (allLoaded) {
      const s = PhysState.get();
      const league = PhysState.getLeagueInfo(s.xp);
      const plan = PhysState.getTwoDayPlanStatus(allLoaded);
      const acc = s.totalAnswered > 0 ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0;
      const masteredCount = Object.keys(s.masteredItems).filter(function (k) {
        return s.masteredItems[k] && s.masteredItems[k].hits >= 1;
      }).length;
      const nodesDone = Object.keys(s.completedNodes).length;

      const lines = [
        "🦉 Физика Duolingo — мой прогресс",
        league.icon + " Лига: " + league.name + " (" + s.xp + " XP, сегодня +" + s.todayXp + " XP)",
        "🔥 Серия: " + s.streak + " дн. · ✅ Уроков: " + s.totalLessons + " · 🎯 Точность: " + acc + "%",
        "📐 Формулы: " + plan.today.formulasMastered + "/" + plan.today.formulasTotal + " · 📚 Узлов: " + nodesDone + " · 🧠 Освоено: " + masteredCount + " · 🔴 Ошибок: " + s.mistakes.length,
        "📅 План 2 дня (" + plan.overallPct + "%): Сегодня " + plan.today.pct + "% · День 1 (I–II) " + plan.day1.pct + "% · День 2 (III–IV) " + plan.day2.pct + "%",
        "  • I. Оптика: " + plan.sections[0].pct + "% · II. МКТ/ТД: " + plan.sections[1].pct + "%",
        "  • III. Кванты: " + plan.sections[2].pct + "% · IV. Ядро: " + plan.sections[3].pct + "%"
      ];
      return lines.join("\n");
    },

    resetAll: function () {
      _state = createDefaultState();
      _initialized = true;
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.removeItem(LOCAL_KEY);
        }
      } catch (_e) {
        // Ignore
      }
      clearCloudStorage();
      notifyListeners();
      return _state;
    },

    // Exposed internal helpers for diagnostics/testing
    _debugCloudPayloads: function () {
      const core = serializeCoreForCloud(_state);
      const done = serializeDoneForCloud(_state);
      return {
        coreBytes: utf8ByteLength(core),
        doneBytes: utf8ByteLength(done),
        core: core,
        done: done
      };
    }
  };

  global.PhysState = PhysState;
})(typeof window !== "undefined" ? window : globalThis);

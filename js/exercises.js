(function (global) {
  "use strict";

  let _uidCounter = 0;
  function nextId(prefix) {
    _uidCounter += 1;
    return (prefix || "ex") + "_" + _uidCounter;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripHtml(html) {
    if (html === null || html === undefined) return "";
    return String(html)
      .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractKatexTex(html) {
    if (typeof html !== "string" || html.indexOf("annotation") < 0) return "";
    const matches = [];
    const re = /<annotation[^>]*encoding=["']application\/x-tex["'][^>]*>([\s\S]*?)<\/annotation>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      matches.push(m[1].replace(/\s+/g, " ").trim());
    }
    return matches.join(" || ");
  }

  function normKey(html) {
    return stripHtml(html).toLowerCase();
  }

  // KaTeX-aware deduplication key so x^2 vs x_2 or 10^{-3} vs 10^3 never collide
  function dedupKey(html) {
    const plain = normKey(html);
    const tex = extractKatexTex(html);
    return tex ? plain + "||tex:" + tex : plain;
  }

  function collapseWs(html) {
    if (html === null || html === undefined) return "";
    return String(html).replace(/\s+/g, " ").trim();
  }

  function sameNormalizedMathHtml(a, b) {
    const na = collapseWs(a);
    const nb = collapseWs(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const texA = extractKatexTex(na);
    const texB = extractKatexTex(nb);
    if (texA && texB) {
      return texA === texB && normKey(na) === normKey(nb);
    }
    if (na.indexOf("katex") < 0 && nb.indexOf("katex") < 0) {
      return normKey(na) === normKey(nb);
    }
    return false;
  }

  function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function pickRandom(arr) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function sampleUnique(arr, count) {
    if (!Array.isArray(arr) || !arr.length || count <= 0) return [];
    return shuffle(arr).slice(0, Math.min(count, arr.length));
  }

  function nonIdentityShuffleIndices(len) {
    const base = [];
    for (let i = 0; i < len; i += 1) base.push(i);
    if (len < 2) return base;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const cand = shuffle(base);
      let same = true;
      for (let i = 0; i < len; i += 1) {
        if (cand[i] !== i) {
          same = false;
          break;
        }
      }
      if (!same) return cand;
    }
    return base.slice(1).concat(base[0]);
  }

  function getMasteryMap() {
    try {
      if (global.PhysState && typeof global.PhysState.get === "function") {
        const s = global.PhysState.get();
        return (s && s.masteredItems) || {};
      }
    } catch (_e) {
      // Ignore
    }
    return {};
  }

  // Prioritize items that are unmastered or due for SRS review, with slight random tie-breaking
  function sortBySrsPriority(items, keyFn) {
    const mastery = getMasteryMap();
    const now = Date.now();
    return items
      .map(function (item) {
        const k = keyFn(item);
        const rec = mastery[k];
        let score = 0;
        if (!rec) {
          score = 10 + Math.random() * 4;
        } else if (rec.hits === 0 || rec.misses > rec.hits) {
          score = 20 + Math.random() * 4;
        } else if (rec.nextReviewTs && rec.nextReviewTs <= now) {
          score = 15 + Math.random() * 4;
        } else {
          score = Math.max(0, 5 - rec.hits) + Math.random() * 3;
        }
        return { item: item, score: score };
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .map(function (x) {
        return x.item;
      });
  }

  // Deduplicate and shuffle MCQ options cleanly, preserving correctIdx
  function prepareMcqOptions(optionsHtml, correctIdx) {
    if (!Array.isArray(optionsHtml) || optionsHtml.length < 2) return null;
    const safeIdx =
      typeof correctIdx === "number" && correctIdx >= 0 && correctIdx < optionsHtml.length ? correctIdx : 0;
    const correctHtml = optionsHtml[safeIdx];
    const correctKey = dedupKey(correctHtml);
    if (!correctKey) return null;

    const entries = [{ html: correctHtml, isCorrect: true }];
    const seen = new Set([correctKey]);

    for (let i = 0; i < optionsHtml.length; i += 1) {
      if (i === safeIdx) continue;
      const html = optionsHtml[i];
      const dk = dedupKey(html);
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      entries.push({ html: html, isCorrect: false });
    }

    if (entries.length < 2) return null;
    const shuffled = shuffle(entries);
    const newCorrectIdx = shuffled.findIndex(function (e) {
      return e.isCorrect;
    });
    return {
      optionsHtml: shuffled.map(function (e) {
        return e.html;
      }),
      correctIdx: newCorrectIdx >= 0 ? newCorrectIdx : 0
    };
  }

  function buildTilesPayload(targetTokensHtml, distractorTokensHtml) {
    if (!Array.isArray(targetTokensHtml) || targetTokensHtml.length < 2) return null;
    const cleanTarget = targetTokensHtml.filter(function (t) {
      return typeof t === "string" && t.trim().length > 0;
    });
    if (cleanTarget.length < 2) return null;

    const cleanDistractors = Array.isArray(distractorTokensHtml)
      ? distractorTokensHtml.filter(function (t) {
          return typeof t === "string" && t.trim().length > 0;
        })
      : [];

    const bankEntries = cleanTarget.map(function (html, pos) {
      return { html: html, targetPos: pos };
    });
    cleanDistractors.slice(0, 4).forEach(function (html) {
      bankEntries.push({ html: html, targetPos: -1 });
    });

    const perm = nonIdentityShuffleIndices(bankEntries.length);
    const shuffledEntries = perm.map(function (i) {
      return bankEntries[i];
    });

    const bankTokensHtml = shuffledEntries.map(function (e) {
      return e.html;
    });

    const answerIndices = new Array(cleanTarget.length);
    for (let idx = 0; idx < shuffledEntries.length; idx += 1) {
      const tp = shuffledEntries[idx].targetPos;
      if (tp >= 0 && tp < cleanTarget.length) {
        answerIndices[tp] = idx;
      }
    }

    return {
      targetTokensHtml: cleanTarget,
      bankTokensHtml: bankTokensHtml,
      answerIndices: answerIndices
    };
  }

  function prepareSubstitutionBank(slots, rawBankValues) {
    const bank = Array.isArray(rawBankValues)
      ? rawBankValues.filter(function (v) {
          return typeof v === "string" && v.trim().length > 0;
        })
      : [];

    // Ensure every slot's correctHtml appears in bank with sufficient multiplicity
    const neededByKey = {};
    const sampleByKey = {};
    slots.forEach(function (sl) {
      const dk = dedupKey(sl.correctHtml);
      if (!dk) return;
      neededByKey[dk] = (neededByKey[dk] || 0) + 1;
      sampleByKey[dk] = sl.correctHtml;
    });

    const presentByKey = {};
    bank.forEach(function (v) {
      const dk = dedupKey(v);
      if (!dk) return;
      presentByKey[dk] = (presentByKey[dk] || 0) + 1;
    });

    Object.keys(neededByKey).forEach(function (dk) {
      const missing = neededByKey[dk] - (presentByKey[dk] || 0);
      for (let i = 0; i < missing; i += 1) {
        bank.push(sampleByKey[dk]);
      }
    });

    return shuffle(bank);
  }

  function buildMatchPayload(rawPairs) {
    if (!Array.isArray(rawPairs) || rawPairs.length < 2) return null;
    const pairs = [];
    const seenLeft = new Set();
    const seenRight = new Set();

    for (let i = 0; i < rawPairs.length; i += 1) {
      const p = rawPairs[i];
      if (!p || !p.leftHtml || !p.rightHtml) continue;
      const lk = dedupKey(p.leftHtml);
      const rk = dedupKey(p.rightHtml);
      if (!lk || !rk || seenLeft.has(lk) || seenRight.has(rk)) continue;
      seenLeft.add(lk);
      seenRight.add(rk);
      pairs.push({
        id: String(p.id || "p_" + (pairs.length + 1)),
        leftHtml: p.leftHtml,
        rightHtml: p.rightHtml
      });
      if (pairs.length >= 4) break;
    }

    if (pairs.length < 2) return null;

    const leftOrder = shuffle(
      pairs.map(function (_p, idx) {
        return idx;
      })
    );
    let rightOrder = shuffle(
      pairs.map(function (_p, idx) {
        return idx;
      })
    );
    let tries = 0;
    while (
      tries < 10 &&
      leftOrder.every(function (v, idx) {
        return v === rightOrder[idx];
      })
    ) {
      rightOrder = shuffle(rightOrder);
      tries += 1;
    }
    if (
      leftOrder.every(function (v, idx) {
        return v === rightOrder[idx];
      })
    ) {
      rightOrder = rightOrder.slice(1).concat(rightOrder[0]);
    }

    return {
      pairs: pairs,
      leftOrder: leftOrder,
      rightOrder: rightOrder,
      leftItems: leftOrder.map(function (idx) {
        return { id: pairs[idx].id, html: pairs[idx].leftHtml };
      }),
      rightItems: rightOrder.map(function (idx) {
        return { id: pairs[idx].id, html: pairs[idx].rightHtml };
      })
    };
  }

  // Interleave exercises so the same type/kind doesn't repeat back-to-back whenever possible
  function interleaveExercises(list) {
    if (!Array.isArray(list) || list.length <= 2) return list || [];
    const pool = list.slice();
    const result = [];
    while (pool.length > 0) {
      const lastType = result.length > 0 ? result[result.length - 1].type : null;
      const lastKind = result.length > 0 ? result[result.length - 1].kind : null;
      let pickIdx = pool.findIndex(function (ex) {
        return ex.type !== lastType && ex.kind !== lastKind;
      });
      if (pickIdx < 0) {
        pickIdx = pool.findIndex(function (ex) {
          return ex.kind !== lastKind;
        });
      }
      if (pickIdx < 0) pickIdx = 0;
      result.push(pool.splice(pickIdx, 1)[0]);
    }
    return result;
  }

  function getFormulasList(courseData) {
    if (!courseData) return [];
    if (Array.isArray(courseData.formulas54)) return courseData.formulas54;
    if (Array.isArray(courseData.formulas)) return courseData.formulas;
    return [];
  }

  function isTasksCourse(courseData) {
    if (!courseData) return false;
    if (typeof courseData.courseId === "string" && courseData.courseId.indexOf("tasks_") === 0) return true;
    return Array.isArray(courseData.constructions) || Array.isArray(courseData.problems);
  }

  function isFormulasCourse(courseData) {
    if (!courseData) return false;
    if (courseData.courseId === "formulas_54") return true;
    return getFormulasList(courseData).length > 0 && !Array.isArray(courseData.tickets) && !Array.isArray(courseData.constructions);
  }

  function isTheoryCourse(courseData) {
    if (!courseData) return false;
    if (typeof courseData.courseId === "string" && courseData.courseId.indexOf("theory_") === 0) return true;
    return Array.isArray(courseData.tickets);
  }

  function findSection(courseData, secIdx) {
    if (!courseData || !Array.isArray(courseData.sections)) return null;
    const idx = Number(secIdx);
    return (
      courseData.sections.find(function (s) {
        return Number(s.secIdx) === idx;
      }) || null
    );
  }

  function formatSourceBadgeHtml(problem) {
    if (!problem) return "";
    const label = problem.sourceLabel ? String(problem.sourceLabel) : "";
    if (label) {
      const hasExamTag = label.indexOf("★") >= 0 || label.toLowerCase().indexOf("экзамен") >= 0;
      return (
        "<div class=\"ex-source\">" +
        (problem.isExamSlip && !hasExamTag ? "★ С экзамена · " : "") +
        escapeHtml(label) +
        "</div>"
      );
    }
    if (problem.isExamSlip) {
      return "<div class=\"ex-source\">★ С экзамена</div>";
    }
    return "";
  }

  function getConstructionPrimaryFormula(c) {
    if (!c) return "";
    if (c.primaryFormulaHtml) return c.primaryFormulaHtml;
    if (Array.isArray(c.formulasHtml) && c.formulasHtml.length) return c.formulasHtml[0];
    return "";
  }

  function buildFallbackFormulaOptions(problem, constructions, targetC) {
    const allC = Array.isArray(constructions) ? constructions : [];
    const sub = problem && problem.substitution ? problem.substitution : null;
    const correctFormula =
      (sub && sub.formulaHtml) ||
      getConstructionPrimaryFormula(targetC) ||
      (Array.isArray(problem && problem.formulasHtml) && problem.formulasHtml[0]) ||
      "";
    if (!correctFormula) return null;

    const correctKey = dedupKey(correctFormula);
    const sameSec = shuffle(
      allC.filter(function (c) {
        const fm = getConstructionPrimaryFormula(c);
        return fm && (!targetC || c.id !== targetC.id) && Number(c.secIdx) === Number(problem.secIdx) && dedupKey(fm) !== correctKey;
      })
    );
    const otherSec = shuffle(
      allC.filter(function (c) {
        const fm = getConstructionPrimaryFormula(c);
        return fm && (!targetC || c.id !== targetC.id) && Number(c.secIdx) !== Number(problem.secIdx) && dedupKey(fm) !== correctKey;
      })
    );

    const distractors = [];
    const seen = new Set([correctKey]);
    const pool = sameSec.concat(otherSec);
    for (let i = 0; i < pool.length && distractors.length < 3; i += 1) {
      const fm = getConstructionPrimaryFormula(pool[i]);
      const dk = dedupKey(fm);
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      distractors.push(fm);
    }
    if (distractors.length < 2) return null;
    return prepareMcqOptions([correctFormula].concat(distractors), 0);
  }

  // =========================================================================
  // TASKS EXERCISE FACTORIES (v2: ZERO construction-name MCQ, ZERO mental math)
  // =========================================================================

  function makePickFormulaEx(problem, constructions, courseId, opts) {
    if (!problem) return null;
    const o = opts && typeof opts === "object" ? opts : { legendary: !!opts };
    const legendary = !!o.legendary;
    const cList = Array.isArray(constructions) ? constructions : [];
    const cid = courseId || "tasks_typical";

    const targetC =
      cList.find(function (c) {
        return c.id === problem.cid;
      }) || null;

    const sub = problem.substitution && typeof problem.substitution === "object" ? problem.substitution : null;
    let mcq = null;
    if (sub && Array.isArray(sub.formulaOptionsHtml) && sub.formulaOptionsHtml.length >= 2) {
      mcq = prepareMcqOptions(sub.formulaOptionsHtml, sub.correctFormulaIdx);
    }
    if (!mcq) {
      mcq = buildFallbackFormulaOptions(problem, cList, targetC);
    }
    if (!mcq) return null;

    const hintParts = [];
    if (!legendary && targetC) {
      if (Array.isArray(targetC.triggersHtml) && targetC.triggersHtml.length) {
        hintParts.push("Подсказка по условию: " + targetC.triggersHtml[0]);
      }
      if (targetC.titleHtml || targetC.title) {
        hintParts.push("Тема: " + (targetC.titleHtml || escapeHtml(targetC.title)));
      }
    }

    const workingFormula =
      (sub && sub.formulaHtml) ||
      mcq.optionsHtml[mcq.correctIdx] ||
      getConstructionPrimaryFormula(targetC) ||
      "";
    const explainParts = [];
    if (workingFormula) {
      explainParts.push("<div class=\"ex-explain-formula\"><strong>Рабочая формула:</strong> " + workingFormula + "</div>");
    }
    if (problem.givenHtml) {
      explainParts.push("<div class=\"ex-given\"><strong>Дано:</strong> " + problem.givenHtml + "</div>");
    }
    if (targetC && targetC.trapHtml) {
      explainParts.push("<div class=\"ex-explain-trap\">⚠️ " + targetC.trapHtml + "</div>");
    } else if (targetC && (targetC.titleHtml || targetC.title)) {
      explainParts.push("<div>" + (targetC.titleHtml || escapeHtml(targetC.title)) + "</div>");
    }

    return {
      id: nextId("pick_f"),
      key: cid + ":pick_formula:" + problem.id,
      courseId: cid,
      secIdx: Number(problem.secIdx || (targetC && targetC.secIdx) || 1),
      kind: "pick_formula",
      refId: problem.id,
      type: "mcq",
      badge: "📐 КАКОЙ ФОРМУЛОЙ РЕШАТЬ?",
      promptHtml: "Какой формулой решается эта задача?",
      subHtml:
        formatSourceBadgeHtml(problem) +
        "<div class=\"ex-condition\">" +
        (problem.conditionHtml || escapeHtml(problem.conditionPlain || "")) +
        "</div>",
      hintHtml: legendary ? "" : hintParts.join("<br>"),
      explainHtml: explainParts.join(""),
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx,
      isExamSlip: !!problem.isExamSlip,
      sourceLabel: problem.sourceLabel || ""
    };
  }

  function makeSolveStepsEx(problem, constructions, courseId, opts) {
    if (!problem || !problem.substitution || typeof problem.substitution !== "object") return null;
    const sub = problem.substitution;
    const o = opts && typeof opts === "object" ? opts : {};
    const legendary = !!o.legendary;
    const cList = Array.isArray(constructions) ? constructions : [];
    const cid = courseId || "tasks_typical";

    const targetC =
      cList.find(function (c) {
        return c.id === problem.cid;
      }) || null;

    const cleanSlots = Array.isArray(sub.slots)
      ? sub.slots
          .filter(function (sl) {
            return sl && sl.varHtml && sl.correctHtml;
          })
          .map(function (sl) {
            return {
              varHtml: sl.varHtml,
              hint: sl.hint || "",
              correctHtml: sl.correctHtml
            };
          })
      : [];
    if (!cleanSlots.length) return null;

    let mcq = null;
    if (Array.isArray(sub.formulaOptionsHtml) && sub.formulaOptionsHtml.length >= 2) {
      mcq = prepareMcqOptions(sub.formulaOptionsHtml, sub.correctFormulaIdx);
    }
    if (!mcq) {
      mcq = buildFallbackFormulaOptions(problem, cList, targetC);
    }

    const tilesPayload = buildTilesPayload(
      sub.formulaTokensHtml || (targetC && targetC.formulaTokensHtml),
      sub.formulaDistractorTokensHtml || (targetC && targetC.distractorTokensHtml)
    );

    if (!mcq && !tilesPayload) return null;

    let step1Mode = o.step1Mode === "tiles" ? "tiles" : "pick";
    if (step1Mode === "tiles" && !tilesPayload) step1Mode = "pick";
    if (step1Mode === "pick" && !mcq) step1Mode = "tiles";

    const bankValuesHtml = prepareSubstitutionBank(cleanSlots, sub.bankValuesHtml);
    const formulaHtml =
      sub.formulaHtml ||
      (mcq ? mcq.optionsHtml[mcq.correctIdx] : "") ||
      getConstructionPrimaryFormula(targetC) ||
      "";

    const subParts = [];
    const srcBadge = formatSourceBadgeHtml(problem);
    if (srcBadge) subParts.push(srcBadge);
    subParts.push(
      "<div class=\"ex-condition\">" +
        (problem.conditionHtml || escapeHtml(problem.conditionPlain || "")) +
        "</div>"
    );
    if (problem.givenHtml) {
      subParts.push("<div class=\"ex-given\"><strong>Дано:</strong> " + problem.givenHtml + "</div>");
    }

    const explainParts = [];
    if (sub.substitutedExprHtml) {
      explainParts.push(
        "<div class=\"ex-explain-formula\"><strong>Подстановка:</strong> " + sub.substitutedExprHtml + "</div>"
      );
    }
    if (problem.answerHtml) {
      explainParts.push("<div class=\"ex-answer-line\"><strong>Ответ:</strong> " + problem.answerHtml + "</div>");
    }
    if (problem.solutionHtml) {
      explainParts.push("<div class=\"ex-solution\">" + problem.solutionHtml + "</div>");
    }

    const defaultHint = "Обрати внимание на единицы СИ в Дано и степени свободы i!";
    const hintHtml = legendary
      ? ""
      : targetC && targetC.trapHtml
      ? "Обрати внимание на единицы СИ в Дано! " + targetC.trapHtml
      : defaultHint;

    return {
      id: nextId("solve"),
      key: cid + ":solve_steps:" + problem.id,
      courseId: cid,
      secIdx: Number(problem.secIdx || (targetC && targetC.secIdx) || 1),
      kind: "solve_steps",
      refId: problem.id,
      type: "solve_steps",
      badge: problem.isExamSlip ? "★ ФОРМУЛА → ЧИСЛА" : "🧮 ФОРМУЛА → ЧИСЛА",
      promptHtml: "Шаг 1: выбери или собери формулу → Шаг 2: подставь числа (считать не нужно!)",
      subHtml: subParts.join(""),
      sourceLabel: problem.sourceLabel || "",
      isExamSlip: !!problem.isExamSlip,
      step1Mode: step1Mode,
      formulaHtml: formulaHtml,
      formulaOptionsHtml: mcq ? mcq.optionsHtml : [],
      correctFormulaIdx: mcq ? mcq.correctIdx : 0,
      targetTokensHtml: tilesPayload ? tilesPayload.targetTokensHtml : [],
      bankTokensHtml: tilesPayload ? tilesPayload.bankTokensHtml : [],
      answerIndices: tilesPayload ? tilesPayload.answerIndices : [],
      slots: cleanSlots,
      bankValuesHtml: bankValuesHtml,
      substitutedExprHtml: sub.substitutedExprHtml || "",
      answerHtml: problem.answerHtml || "",
      hintHtml: hintHtml,
      explainHtml: explainParts.join("")
    };
  }

  function makeConstructionTilesEx(courseData, construction, legendary) {
    if (!courseData || !construction) return null;
    const payload = buildTilesPayload(construction.formulaTokensHtml, construction.distractorTokensHtml);
    if (!payload) return null;

    const courseId = courseData.courseId || "tasks_typical";
    const titleLabel = construction.titleHtml || escapeHtml(construction.title || "");
    const hintHtml = legendary
      ? ""
      : Array.isArray(construction.triggersHtml) && construction.triggersHtml.length
      ? "Применяется, когда: " + construction.triggersHtml[0]
      : "Обрати внимание на размерности и знаки в формуле.";

    const explainParts = [];
    const primaryFm = getConstructionPrimaryFormula(construction);
    if (primaryFm) {
      explainParts.push("<div class=\"ex-explain-formula\">" + primaryFm + "</div>");
    } else if (Array.isArray(construction.formulasHtml) && construction.formulasHtml.length) {
      explainParts.push("<div class=\"ex-explain-formula\">" + construction.formulasHtml.join("<br>") + "</div>");
    }
    if (construction.trapHtml) {
      explainParts.push("<div class=\"ex-explain-trap\">⚠️ " + construction.trapHtml + "</div>");
    }

    return {
      id: nextId("tiles_c"),
      key: courseId + ":tiles:" + construction.id,
      courseId: courseId,
      secIdx: Number(construction.secIdx || 1),
      kind: "formula_tiles",
      refId: construction.id,
      type: "tiles",
      badge: "🧱 СОБЕРИ ФОРМУЛУ",
      promptHtml: construction.formulaPrompt || "Собери рабочую формулу: " + titleLabel,
      subHtml: titleLabel ? "<div class=\"ex-const-title\">" + titleLabel + "</div>" : "",
      hintHtml: hintHtml,
      explainHtml: explainParts.join("") || titleLabel,
      targetTokensHtml: payload.targetTokensHtml,
      bankTokensHtml: payload.bankTokensHtml,
      answerIndices: payload.answerIndices
    };
  }

  function makeCatchTrapEx(courseData, construction, legendary) {
    if (!courseData || !construction || !construction.trapQuiz) return null;
    const tq = construction.trapQuiz;
    const mcq = prepareMcqOptions(tq.optionsHtml, tq.correctIdx);
    if (!mcq) return null;

    const courseId = courseData.courseId || "tasks_typical";
    const titleLabel = construction.titleHtml || escapeHtml(construction.title || "");
    const primaryFm = getConstructionPrimaryFormula(construction);
    return {
      id: nextId("trap"),
      key: courseId + ":trap:" + construction.id,
      courseId: courseId,
      secIdx: Number(construction.secIdx || 1),
      kind: "catch_trap",
      refId: construction.id,
      type: "mcq",
      badge: "⚠️ Поймай ловушку",
      promptHtml: tq.promptHtml,
      subHtml: titleLabel ? "<div class=\"ex-const-title\">" + titleLabel + "</div>" : "",
      hintHtml: legendary ? "" : primaryFm ? "Вспомни формулу: " + primaryFm : "",
      explainHtml: tq.explainHtml || construction.trapHtml || "",
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx
    };
  }

  // Match Madness for Tasks: trigger (признак/задача) <-> real KaTeX formula (primaryFormulaHtml)
  function makeTasksMatchEx(courseData, constructionsPool, secIdx, legendary) {
    if (!courseData || !Array.isArray(constructionsPool) || !constructionsPool.length) return null;
    const allConstructions = Array.isArray(courseData.constructions) ? courseData.constructions : [];

    const picked = [];
    const usedIds = new Set();
    const addFrom = function (list) {
      for (let i = 0; i < list.length && picked.length < 4; i += 1) {
        const c = list[i];
        if (!c || usedIds.has(c.id)) continue;
        const left =
          (Array.isArray(c.triggersHtml) && c.triggersHtml[0]) ||
          c.titleHtml ||
          escapeHtml(c.title || "");
        const right = getConstructionPrimaryFormula(c);
        if (!dedupKey(left) || !dedupKey(right)) continue;
        usedIds.add(c.id);
        picked.push({ id: "c_" + c.id, leftHtml: left, rightHtml: right, cid: c.id });
      }
    };

    addFrom(shuffle(constructionsPool));
    if (picked.length < 4) {
      addFrom(
        shuffle(
          allConstructions.filter(function (c) {
            return Number(c.secIdx) === Number(secIdx);
          })
        )
      );
    }
    if (picked.length < 4) {
      addFrom(shuffle(allConstructions));
    }

    const match = buildMatchPayload(picked);
    if (!match) return null;

    const courseId = courseData.courseId || "tasks_typical";
    const refIds = match.pairs
      .map(function (p) {
        return p.id.replace(/^c_/, "");
      })
      .sort()
      .join(",");

    return {
      id: nextId("m_form"),
      key: courseId + ":match_formula:s" + secIdx + ":" + refIds,
      courseId: courseId,
      secIdx: Number(secIdx || 1),
      kind: "match_formula",
      refId: refIds,
      type: "match",
      badge: "🔗 ПРИЗНАК ↔ ФОРМУЛА",
      promptHtml: "Соедини признак в условии задачи с нужной рабочей формулой:",
      subHtml: "",
      hintHtml: legendary ? "" : "Ищи ключевое слово из условия слева и подбирай соответствующую формулу справа.",
      explainHtml: match.pairs
        .map(function (p) {
          return "<div>" + p.leftHtml + " → " + p.rightHtml + "</div>";
        })
        .join(""),
      pairs: match.pairs,
      leftOrder: match.leftOrder,
      rightOrder: match.rightOrder,
      leftItems: match.leftItems,
      rightItems: match.rightItems
    };
  }

  // =========================================================================
  // 54 CORE FORMULAS MEMORIZATION FACTORIES (5 DRILL MODES!)
  // =========================================================================

  function buildFormulaExplainHtml(f) {
    const parts = [];
    if (f.titleHtml || f.titlePlain) {
      parts.push("<div><strong>" + (f.titleHtml || escapeHtml(f.titlePlain)) + "</strong></div>");
    }
    if (f.texHtml || f.primaryTexHtml) {
      parts.push("<div class=\"ex-explain-formula\">" + (f.texHtml || f.primaryTexHtml) + "</div>");
    }
    if (f.varsHtml) parts.push("<div class=\"ex-vars\">" + f.varsHtml + "</div>");
    if (f.tipHtml) parts.push("<div class=\"ex-tip\">💡 " + f.tipHtml + "</div>");
    return parts.join("");
  }

  function makeFormulaClozeEx(courseData, formula, legendary) {
    // Support both (courseData, formula, legendary) and direct (formula, opts)
    let f = formula;
    let cid = "formulas_54";
    let isLeg = !!legendary;
    if (courseData && courseData.clozeFormula && !formula) {
      f = courseData;
    } else if (courseData && courseData.clozeFormula && formula && typeof formula === "object" && !formula.clozeFormula) {
      f = courseData;
      isLeg = !!formula.legendary;
      cid = formula.courseId || "formulas_54";
    } else if (courseData && courseData.courseId) {
      cid = courseData.courseId;
    }

    if (!f || !f.clozeFormula || !f.clozeFormula.maskedFormulaHtml) return null;
    const cf = f.clozeFormula;
    const mcq = prepareMcqOptions(cf.optionsHtml, cf.correctIdx);
    if (!mcq) return null;

    const titleText = f.titleHtml || escapeHtml(f.titlePlain || "");
    const sourceLine =
      "<div class=\"ex-source\">Формула #" +
      escapeHtml(f.id) +
      (f.tickets ? " · " + escapeHtml(f.tickets) : "") +
      "</div>";

    return {
      id: nextId("f_cloze"),
      key: "formula:" + f.id + ":cloze",
      courseId: cid,
      secIdx: Number(f.secIdx || 1),
      kind: "formula_cloze",
      refId: f.id,
      type: "mcq",
      badge: "🧩 ДОБЕЙ ФОРМУЛУ",
      promptHtml: (cf.promptHtml || "Какой элемент пропущен в формуле?") + (titleText ? " — " + titleText : ""),
      subHtml: sourceLine + "<div class=\"ex-cloze-formula\">" + cf.maskedFormulaHtml + "</div>",
      hintHtml: isLeg ? "" : f.tipHtml || f.varsHtml || "",
      explainHtml: cf.explainHtml || buildFormulaExplainHtml(f),
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx,
      sourceLabel: "Формула #" + f.id
    };
  }

  function makeFormulaTilesEx(courseData, formula, legendary) {
    let f = formula;
    let cid = "formulas_54";
    let isLeg = !!legendary;
    if (courseData && Array.isArray(courseData.tokensHtml) && !formula) {
      f = courseData;
    } else if (courseData && Array.isArray(courseData.tokensHtml) && formula && typeof formula === "object" && !Array.isArray(formula.tokensHtml)) {
      f = courseData;
      isLeg = !!formula.legendary;
      cid = formula.courseId || "formulas_54";
    } else if (courseData && courseData.courseId) {
      cid = courseData.courseId;
    }

    if (!f) return null;
    const payload = buildTilesPayload(f.tokensHtml, f.distractorTokensHtml);
    if (!payload) return null;

    return {
      id: nextId("f54_tiles"),
      key: "formula:" + f.id + ":tiles",
      courseId: cid,
      secIdx: Number(f.secIdx || 1),
      kind: "formula_tiles",
      refId: f.id,
      type: "tiles",
      badge: "🧱 СОБЕРИ ФОРМУЛУ",
      promptHtml: "Собери формулу: " + (f.titleHtml || escapeHtml(f.titlePlain || "")),
      subHtml:
        "<div class=\"ex-source\">Формула #" +
        escapeHtml(f.id) +
        (f.tickets ? " · " + escapeHtml(f.tickets) : "") +
        "</div>",
      hintHtml: isLeg ? "" : f.tipHtml || f.varsHtml || "",
      explainHtml: buildFormulaExplainHtml(f),
      targetTokensHtml: payload.targetTokensHtml,
      bankTokensHtml: payload.bankTokensHtml,
      answerIndices: payload.answerIndices
    };
  }

  function makeNameToFormulaEx(courseData, formula, poolFormulas, legendary) {
    let f = formula;
    let pool = poolFormulas;
    let cid = "formulas_54";
    let isLeg = !!legendary;
    if (courseData && (courseData.primaryTexHtml || courseData.texHtml) && Array.isArray(formula)) {
      f = courseData;
      pool = formula;
      isLeg = !!(poolFormulas && typeof poolFormulas === "object" ? poolFormulas.legendary : poolFormulas);
    } else if (courseData && courseData.courseId) {
      cid = courseData.courseId;
    }

    if (!f) return null;
    const targetExpr = f.primaryTexHtml || f.texHtml;
    if (!targetExpr) return null;

    const allF =
      Array.isArray(pool) && pool.length >= 4
        ? pool
        : getFormulasList(courseData);

    const targetKey = dedupKey(targetExpr);
    const sameSec = shuffle(
      allF.filter(function (item) {
        const expr = item && (item.primaryTexHtml || item.texHtml);
        return item && item.id !== f.id && Number(item.secIdx) === Number(f.secIdx) && expr && dedupKey(expr) !== targetKey;
      })
    );
    const otherSec = shuffle(
      allF.filter(function (item) {
        const expr = item && (item.primaryTexHtml || item.texHtml);
        return item && item.id !== f.id && Number(item.secIdx) !== Number(f.secIdx) && expr && dedupKey(expr) !== targetKey;
      })
    );

    const distractors = [];
    const seen = new Set([targetKey]);
    const candidates = sameSec.concat(otherSec);
    for (let i = 0; i < candidates.length && distractors.length < 3; i += 1) {
      const expr = candidates[i].primaryTexHtml || candidates[i].texHtml;
      const dk = dedupKey(expr);
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      distractors.push(expr);
    }
    if (distractors.length < 2) return null;

    const mcq = prepareMcqOptions([targetExpr].concat(distractors), 0);
    if (!mcq) return null;

    return {
      id: nextId("n2f"),
      key: "formula:" + f.id + ":name_to_formula",
      courseId: cid,
      secIdx: Number(f.secIdx || 1),
      kind: "name_to_formula",
      refId: f.id,
      type: "mcq",
      badge: "📐 ВЫБЕРИ ФОРМУЛУ",
      promptHtml: "Выбери формулу: " + (f.titleHtml || escapeHtml(f.titlePlain || "")),
      subHtml:
        "<div class=\"ex-source\">Формула #" +
        escapeHtml(f.id) +
        (f.tickets ? " · " + escapeHtml(f.tickets) : "") +
        "</div>",
      hintHtml: isLeg ? "" : f.varsHtml || f.tipHtml || "",
      explainHtml: buildFormulaExplainHtml(f),
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx
    };
  }

  function makeFormulaToNameEx(courseData, formula, poolFormulas, legendary) {
    let f = formula;
    let pool = poolFormulas;
    let cid = "formulas_54";
    let isLeg = !!legendary;
    if (courseData && (courseData.primaryTexHtml || courseData.texHtml) && Array.isArray(formula)) {
      f = courseData;
      pool = formula;
      isLeg = !!(poolFormulas && typeof poolFormulas === "object" ? poolFormulas.legendary : poolFormulas);
    } else if (courseData && courseData.courseId) {
      cid = courseData.courseId;
    }

    if (!f) return null;
    const exprHtml = f.primaryTexHtml || f.texHtml;
    const targetTitle = f.titleHtml || escapeHtml(f.titlePlain || "");
    if (!exprHtml || !dedupKey(targetTitle)) return null;

    const allF =
      Array.isArray(pool) && pool.length >= 4
        ? pool
        : getFormulasList(courseData);

    const targetKey = dedupKey(targetTitle);
    const sameSec = shuffle(
      allF.filter(function (item) {
        const title = item && (item.titleHtml || escapeHtml(item.titlePlain || ""));
        return item && item.id !== f.id && Number(item.secIdx) === Number(f.secIdx) && title && dedupKey(title) !== targetKey;
      })
    );
    const otherSec = shuffle(
      allF.filter(function (item) {
        const title = item && (item.titleHtml || escapeHtml(item.titlePlain || ""));
        return item && item.id !== f.id && Number(item.secIdx) !== Number(f.secIdx) && title && dedupKey(title) !== targetKey;
      })
    );

    const distractors = [];
    const seen = new Set([targetKey]);
    const candidates = sameSec.concat(otherSec);
    for (let i = 0; i < candidates.length && distractors.length < 3; i += 1) {
      const title = candidates[i].titleHtml || escapeHtml(candidates[i].titlePlain || "");
      const dk = dedupKey(title);
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      distractors.push(title);
    }
    if (distractors.length < 2) return null;

    const mcq = prepareMcqOptions([targetTitle].concat(distractors), 0);
    if (!mcq) return null;

    return {
      id: nextId("f2n"),
      key: "formula:" + f.id + ":formula_to_name",
      courseId: cid,
      secIdx: Number(f.secIdx || 1),
      kind: "formula_to_name",
      refId: f.id,
      type: "mcq",
      badge: "🔍 УЗНАЙ ЗАКОН",
      promptHtml: "Какой закон или формула записаны ниже?",
      subHtml:
        (f.tickets ? "<div class=\"ex-source\">" + escapeHtml(f.tickets) + "</div>" : "") +
        "<div class=\"ex-formula-hero\">" +
        exprHtml +
        "</div>",
      hintHtml: isLeg ? "" : f.varsHtml || f.tipHtml || "",
      explainHtml: buildFormulaExplainHtml(f),
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx
    };
  }

  function makeFormulaVarsMatchEx(courseData, formula, poolFormulas, legendary) {
    let f = formula;
    let pool = poolFormulas;
    let cid = "formulas_54";
    let isLeg = !!legendary;
    if (courseData && Array.isArray(courseData.varPairs) && !formula) {
      f = courseData;
      pool = [];
    } else if (courseData && Array.isArray(courseData.varPairs) && Array.isArray(formula)) {
      f = courseData;
      pool = formula;
      isLeg = !!(poolFormulas && typeof poolFormulas === "object" ? poolFormulas.legendary : poolFormulas);
    } else if (courseData && courseData.courseId) {
      cid = courseData.courseId;
    }

    const allF = getFormulasList(courseData);
    const rawPairs = [];
    let onlyPrimary = true;

    const pushFromFormula = function (item, isPrimary) {
      if (!item || !Array.isArray(item.varPairs)) return;
      for (let j = 0; j < item.varPairs.length; j += 1) {
        const vp = item.varPairs[j];
        if (!vp || !vp.symHtml || !vp.descHtml) continue;
        if (!isPrimary) onlyPrimary = false;
        rawPairs.push({
          id: "fv_" + item.id + "_" + j,
          leftHtml: vp.symHtml,
          rightHtml: vp.descHtml
        });
      }
    };

    if (f) {
      pushFromFormula(f, true);
    }

    // Top up to 4 pairs using sibling formulas from pool (sub-lesson), then same section, then all formulas
    const secIdx = Number((f && f.secIdx) || 1);
    const checkCount = function () {
      const m = buildMatchPayload(rawPairs);
      return m ? m.pairs.length : 0;
    };

    if (checkCount() < 4 && Array.isArray(pool) && pool.length) {
      const extras = shuffle(
        pool.filter(function (item) {
          return item && (!f || item.id !== f.id);
        })
      );
      for (let i = 0; i < extras.length && checkCount() < 4; i += 1) {
        pushFromFormula(extras[i], false);
      }
    }
    if (checkCount() < 4 && allF.length) {
      const sameSec = shuffle(
        allF.filter(function (item) {
          return item && (!f || item.id !== f.id) && Number(item.secIdx) === secIdx;
        })
      );
      for (let i = 0; i < sameSec.length && checkCount() < 4; i += 1) {
        pushFromFormula(sameSec[i], false);
      }
    }
    if (checkCount() < 4 && allF.length) {
      const others = shuffle(allF);
      for (let i = 0; i < others.length && checkCount() < 4; i += 1) {
        pushFromFormula(others[i], false);
      }
    }

    const match = buildMatchPayload(rawPairs);
    if (!match) return null;

    let subHtml = "";
    if (f) {
      const fTitle = f.titleHtml || escapeHtml(f.titlePlain || "");
      const fExpr = f.primaryTexHtml || f.texHtml || "";
      if (onlyPrimary && fExpr) {
        subHtml =
          "<div class=\"ex-const-title\">" +
          fTitle +
          "</div><div class=\"ex-formula-mini\">" +
          fExpr +
          "</div>";
      } else if (fTitle) {
        subHtml = "<div class=\"ex-source\">Обозначения темы (вкл. " + fTitle + ")</div>";
      }
    }

    const primaryId = f ? f.id : "s" + secIdx;
    return {
      id: nextId("f_vars"),
      key: f ? "formula:" + f.id + ":vars_match" : cid + ":vars_match:s" + secIdx,
      courseId: cid,
      secIdx: secIdx,
      kind: "formula_vars_match",
      refId: primaryId,
      type: "match",
      badge: "🔗 ЧТО ЗНАЧАТ БУКВЫ (где:)",
      promptHtml: "Соедини обозначения величин из формулы с их физическим смыслом:",
      subHtml: subHtml,
      hintHtml: isLeg ? "" : "Сопоставляй сначала самые знакомые символы и единицы измерения.",
      explainHtml: match.pairs
        .map(function (p) {
          return "<div>" + p.leftHtml + " — " + p.rightHtml + "</div>";
        })
        .join(""),
      pairs: match.pairs,
      leftOrder: match.leftOrder,
      rightOrder: match.rightOrder,
      leftItems: match.leftItems,
      rightItems: match.rightItems
    };
  }

  // =========================================================================
  // THEORY EXERCISE FACTORIES
  // =========================================================================

  function makeClozeTheoryEx(courseData, ticket, legendary) {
    if (!courseData || !ticket || !ticket.clozeQuiz) return null;
    const cq = ticket.clozeQuiz;
    const mcq = prepareMcqOptions(cq.optionsHtml, cq.correctIdx);
    if (!mcq) return null;

    const courseId = courseData.courseId || "theory_short";
    return {
      id: nextId("cloze"),
      key: courseId + ":ticket:" + ticket.n + ":cloze",
      courseId: courseId,
      secIdx: Number(ticket.secIdx || 1),
      kind: "cloze_theory",
      refId: ticket.n,
      type: "mcq",
      badge: "✍️ Вставь термин",
      promptHtml: "Заполни пропуск в определении:",
      subHtml:
        "<div class=\"ex-ticket-hdr\">Билет №" +
        escapeHtml(ticket.n) +
        " · " +
        escapeHtml(ticket.title) +
        "</div><div class=\"ex-cloze-sentence\">" +
        cq.sentenceHtml +
        "</div>",
      hintHtml: legendary ? "" : ticket.sourceHtml ? "Источник: " + ticket.sourceHtml : "",
      explainHtml: cq.explainHtml || "",
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx,
      sourceLabel: "Билет №" + ticket.n
    };
  }

  function makeOrderPlanEx(courseData, ticket, legendary) {
    if (!courseData || !ticket || !Array.isArray(ticket.structureStepsHtml)) return null;
    const steps = ticket.structureStepsHtml
      .filter(function (s) {
        return typeof s === "string" && normKey(s).length > 0;
      })
      .slice(0, 5);
    if (steps.length < 3) return null;

    const courseId = courseData.courseId || "theory_short";
    return {
      id: nextId("order"),
      key: courseId + ":ticket:" + ticket.n + ":order",
      courseId: courseId,
      secIdx: Number(ticket.secIdx || 1),
      kind: "order_plan",
      refId: ticket.n,
      type: "order",
      badge: "📝 План ответа",
      promptHtml: "Расставь пункты ответа по билету в правильной логической последовательности:",
      subHtml:
        "<div class=\"ex-ticket-hdr\">Билет №" +
        escapeHtml(ticket.n) +
        " · " +
        escapeHtml(ticket.title) +
        "</div>",
      hintHtml: legendary ? "" : "Начни с определения явления или постановки задачи, закончи выводом или следствием.",
      explainHtml:
        "<ol class=\"ex-order-list\">" +
        steps
          .map(function (st) {
            return "<li>" + st + "</li>";
          })
          .join("") +
        "</ol>",
      stepsHtml: steps,
      shuffledIndices: nonIdentityShuffleIndices(steps.length)
    };
  }

  function makeFigureQuizEx(courseData, ticket, legendary) {
    if (!courseData || !ticket || !Array.isArray(ticket.figures) || !ticket.figures.length) return null;
    const fig = pickRandom(ticket.figures);
    if (!fig || !fig.src) return null;

    const allTickets = Array.isArray(courseData.tickets) ? courseData.tickets : [];
    const sameSec = shuffle(
      allTickets.filter(function (t) {
        return t.n !== ticket.n && Number(t.secIdx) === Number(ticket.secIdx);
      })
    );
    const otherSec = shuffle(
      allTickets.filter(function (t) {
        return t.n !== ticket.n && Number(t.secIdx) !== Number(ticket.secIdx);
      })
    );
    const distractors = sameSec.concat(otherSec).slice(0, 3);
    if (distractors.length < 2) return null;

    const formatT = function (t) {
      return "<strong>Билет №" + escapeHtml(t.n) + "</strong> · " + escapeHtml(t.title);
    };

    const mcq = prepareMcqOptions([formatT(ticket)].concat(distractors.map(formatT)), 0);
    if (!mcq) return null;

    const courseId = courseData.courseId || "theory_short";
    return {
      id: nextId("fig"),
      key: courseId + ":ticket:" + ticket.n + ":figure",
      courseId: courseId,
      secIdx: Number(ticket.secIdx || 1),
      kind: "figure_quiz",
      refId: ticket.n,
      type: "mcq",
      badge: "🖼️ Узнай по схеме",
      promptHtml: "К какому экзаменационному билету относится этот рисунок/график?",
      subHtml: "",
      hintHtml: legendary ? "" : ticket.sourceHtml ? "Раздел: " + ticket.sourceHtml : "",
      explainHtml:
        "<div><strong>Билет №" +
        escapeHtml(ticket.n) +
        ":</strong> " +
        escapeHtml(ticket.title) +
        "</div>" +
        (fig.labelHtml ? "<div class=\"ex-fig-caption\">" + fig.labelHtml + "</div>" : ""),
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx,
      figureSrc: fig.src
    };
  }

  function makeQaBlitzEx(courseData, ticket, legendary, specificQaIdx) {
    if (!courseData || !ticket || !Array.isArray(ticket.qa) || !ticket.qa.length) return null;
    const qaIdx =
      typeof specificQaIdx === "number" && specificQaIdx >= 0 && specificQaIdx < ticket.qa.length
        ? specificQaIdx
        : Math.floor(Math.random() * ticket.qa.length);
    const targetQa = ticket.qa[qaIdx];
    if (!targetQa || !targetQa.qHtml || !targetQa.aHtml) return null;

    const allTickets = Array.isArray(courseData.tickets) ? courseData.tickets : [];
    const sameSecAnswers = [];
    const otherSecAnswers = [];

    allTickets.forEach(function (t) {
      if (t.n === ticket.n || !Array.isArray(t.qa)) return;
      t.qa.forEach(function (item) {
        if (!item || !item.aHtml) return;
        if (Number(t.secIdx) === Number(ticket.secIdx)) {
          sameSecAnswers.push(item.aHtml);
        } else {
          otherSecAnswers.push(item.aHtml);
        }
      });
    });

    const targetKey = dedupKey(targetQa.aHtml);
    const distractors = [];
    const seen = new Set([targetKey]);
    const candidates = shuffle(sameSecAnswers).concat(shuffle(otherSecAnswers));
    for (let i = 0; i < candidates.length && distractors.length < 3; i += 1) {
      const a = candidates[i];
      const dk = dedupKey(a);
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      distractors.push(a);
    }

    if (distractors.length < 2) return null;
    const mcq = prepareMcqOptions([targetQa.aHtml].concat(distractors), 0);
    if (!mcq) return null;

    const courseId = courseData.courseId || "theory_short";
    return {
      id: nextId("qa"),
      key: courseId + ":ticket:" + ticket.n + ":qa:" + qaIdx,
      courseId: courseId,
      secIdx: Number(ticket.secIdx || 1),
      kind: "qa_blitz",
      refId: ticket.n + ":" + qaIdx,
      type: "mcq",
      badge: "💬 Вопрос преподавателя",
      promptHtml: targetQa.qHtml,
      subHtml:
        "<div class=\"ex-ticket-hdr\">Билет №" +
        escapeHtml(ticket.n) +
        " · " +
        escapeHtml(ticket.title) +
        "</div>",
      hintHtml:
        legendary
          ? ""
          : Array.isArray(ticket.formulas) && ticket.formulas[0] && ticket.formulas[0].texHtml
          ? "Опорная формула: " + ticket.formulas[0].texHtml
          : "",
      explainHtml: "<div><strong>Верный ответ:</strong> " + targetQa.aHtml + "</div>",
      optionsHtml: mcq.optionsHtml,
      correctIdx: mcq.correctIdx,
      sourceLabel: "Билет №" + ticket.n
    };
  }

  function makeMatchVarsEx(theoryData, formulasPool, ticketsPool, secIdx, legendary) {
    const courseId = (theoryData && theoryData.courseId) || "theory_short";
    const allFormulas = getFormulasList(theoryData);
    const rawPairs = [];

    const fSource = (Array.isArray(formulasPool) && formulasPool.length ? shuffle(formulasPool) : []).concat(
      shuffle(
        allFormulas.filter(function (f) {
          return Number(f.secIdx) === Number(secIdx);
        })
      )
    );

    const usedFormulaIds = [];
    for (let i = 0; i < fSource.length && rawPairs.length < 12; i += 1) {
      const f = fSource[i];
      if (!f || !Array.isArray(f.varPairs)) continue;
      for (let j = 0; j < f.varPairs.length; j += 1) {
        const vp = f.varPairs[j];
        if (!vp || !vp.symHtml || !vp.descHtml) continue;
        rawPairs.push({
          id: "v_" + f.id + "_" + j,
          leftHtml: vp.symHtml,
          rightHtml: vp.descHtml
        });
        if (usedFormulaIds.indexOf(f.id) < 0) usedFormulaIds.push(f.id);
      }
    }

    let match = buildMatchPayload(rawPairs);
    let badge = "🔗 ЧТО ЗНАЧАТ БУКВЫ (где:)";
    let promptHtml = "Соедини обозначение из формул с его физическим смыслом:";

    if (!match || match.pairs.length < 3) {
      const fallbackPairs = [];
      fSource.forEach(function (f) {
        if (f && f.titleHtml && (f.primaryTexHtml || f.texHtml)) {
          fallbackPairs.push({
            id: "ft_" + f.id,
            leftHtml: f.titleHtml,
            rightHtml: f.primaryTexHtml || f.texHtml
          });
        }
      });
      if (fallbackPairs.length < 4 && Array.isArray(ticketsPool)) {
        const allTickets = (theoryData && Array.isArray(theoryData.tickets) && theoryData.tickets) || [];
        const tSource = shuffle(ticketsPool).concat(
          shuffle(
            allTickets.filter(function (t) {
              return Number(t.secIdx) === Number(secIdx);
            })
          )
        );
        tSource.forEach(function (t) {
          if (t && Array.isArray(t.formulas) && t.formulas[0] && t.formulas[0].texHtml) {
            fallbackPairs.push({
              id: "tf_" + t.n,
              leftHtml: "<strong>Б. " + escapeHtml(t.n) + "</strong> · " + escapeHtml(t.title),
              rightHtml: t.formulas[0].texHtml
            });
          }
        });
      }
      match = buildMatchPayload(fallbackPairs);
      badge = "🔗 Билет и формула";
      promptHtml = "Соедини тему с её ключевой формулой:";
    }

    if (!match) return null;
    const primaryRef = usedFormulaIds[0] || "s" + secIdx;

    return {
      id: nextId("m_vars"),
      key: usedFormulaIds.length ? "formula:" + usedFormulaIds[0] + ":vars_match" : courseId + ":match_vars:s" + secIdx,
      courseId: courseId,
      secIdx: Number(secIdx || 1),
      kind: "match_vars",
      refId: primaryRef,
      type: "match",
      badge: badge,
      promptHtml: promptHtml,
      subHtml: "",
      hintHtml: legendary ? "" : "Сопоставляй по очереди самые очевидные обозначения, оставляя сложные на конец.",
      explainHtml: match.pairs
        .map(function (p) {
          return "<div>" + p.leftHtml + " — " + p.rightHtml + "</div>";
        })
        .join(""),
      pairs: match.pairs,
      leftOrder: match.leftOrder,
      rightOrder: match.rightOrder,
      leftItems: match.leftItems,
      rightItems: match.rightItems
    };
  }

  function makeSelfCheckTicketEx(courseData, ticket) {
    if (!courseData || !ticket) return null;
    const courseId = courseData.courseId || "theory_short";

    const formulasHtml =
      Array.isArray(ticket.formulas) && ticket.formulas.length
        ? ticket.formulas
            .map(function (f) {
              return (
                "<div class=\"sc-formula-item\">" +
                "<div class=\"sc-formula-tex\">" +
                (f.texHtml || "") +
                "</div>" +
                (f.noteHtml ? "<div class=\"sc-formula-note\">" + f.noteHtml + "</div>" : "") +
                (f.varsHtml ? "<div class=\"sc-formula-vars\">" + f.varsHtml + "</div>" : "") +
                "</div>"
              );
            })
            .join("")
        : "";

    const qaHtml =
      Array.isArray(ticket.qa) && ticket.qa.length
        ? ticket.qa
            .map(function (item) {
              return (
                "<div class=\"sc-qa-item\">" +
                "<div class=\"sc-qa-q\"><strong>В:</strong> " +
                (item.qHtml || "") +
                "</div>" +
                "<div class=\"sc-qa-a\"><strong>О:</strong> " +
                (item.aHtml || "") +
                "</div>" +
                "</div>"
              );
            })
            .join("")
        : "";

    const firstFig = Array.isArray(ticket.figures) && ticket.figures.length ? ticket.figures[0] : null;
    const planHtml =
      Array.isArray(ticket.structureStepsHtml) && ticket.structureStepsHtml.length
        ? "<div class=\"sc-plan-hint\"><strong>План ответа:</strong> " + ticket.structureStepsHtml.join(" → ") + "</div>"
        : "";

    return {
      id: nextId("sc"),
      key: courseId + ":ticket:" + ticket.n + ":selfcheck",
      courseId: courseId,
      secIdx: Number(ticket.secIdx || 1),
      kind: "selfcheck_ticket",
      refId: ticket.n,
      type: "selfcheck",
      badge: "🗣️ Устная проверка",
      promptHtml: "Проговори определение, логику вывода и ключевые формулы вслух, затем проверь себя:",
      subHtml: ticket.sourceHtml || "",
      hintHtml: "",
      explainHtml: "Отлично! Если какой-то шаг забылся — нажми «Повторить», билет попадёт в «Разбор ошибок».",
      cardTitleHtml: "Билет №" + escapeHtml(ticket.n) + " · " + escapeHtml(ticket.title),
      frontHtml:
        "<div class=\"sc-front-title\">Билет №" +
        escapeHtml(ticket.n) +
        ": " +
        escapeHtml(ticket.title) +
        "</div>" +
        (ticket.sourceHtml ? "<div class=\"sc-front-source\">" + ticket.sourceHtml + "</div>" : "") +
        planHtml,
      backHtml: ticket.bodyHtml || "",
      formulasHtml: formulasHtml,
      figureSrc: firstFig ? firstFig.src : "",
      figureLabelHtml: firstFig ? firstFig.labelHtml || "" : "",
      figures: Array.isArray(ticket.figures) ? ticket.figures : [],
      qaHtml: qaHtml
    };
  }

  // =========================================================================
  // MAIN LESSON BUILDERS
  // =========================================================================

  // Tasks micro-lesson (7-9 exercises):
  // 3x solve_steps (alternating pick/tiles), 2x pick_formula, 2x formula_tiles, 1x match_formula, 1x catch_trap
  function buildTasksMicroLesson(courseData, secIdx, subLessonId, legendary) {
    const sec = findSection(courseData, secIdx);
    const sub =
      sec && Array.isArray(sec.subLessons)
        ? sec.subLessons.find(function (u) {
            return u.id === subLessonId;
          }) || sec.subLessons[0]
        : null;

    const cids = sub && Array.isArray(sub.cids) && sub.cids.length ? sub.cids : [];
    const allConstructions = Array.isArray(courseData.constructions) ? courseData.constructions : [];
    const allProblems = Array.isArray(courseData.problems) ? courseData.problems : [];

    let cPool = cids.length
      ? allConstructions.filter(function (c) {
          return cids.indexOf(c.id) >= 0;
        })
      : allConstructions.filter(function (c) {
          return Number(c.secIdx) === Number(secIdx);
        });
    if (!cPool.length) cPool = allConstructions.slice(0, 3);

    let pPool = cids.length
      ? allProblems.filter(function (p) {
          return cids.indexOf(p.cid) >= 0;
        })
      : allProblems.filter(function (p) {
          return Number(p.secIdx) === Number(secIdx);
        });
    if (!pPool.length) pPool = allProblems.slice(0, 5);

    const courseId = courseData.courseId || "tasks_typical";
    const sortedProblems = sortBySrsPriority(pPool, function (p) {
      return courseId + ":solve_steps:" + p.id;
    }).sort(function (a, b) {
      return (b.isExamSlip ? 1 : 0) - (a.isExamSlip ? 1 : 0);
    });
    const sortedConstructions = sortBySrsPriority(cPool, function (c) {
      return courseId + ":tiles:" + c.id;
    });

    const exercises = [];
    const usedSolveIds = new Set();
    const usedPickIds = new Set();
    let step1Counter = 0;
    const nextStep1Mode = function () {
      const mode = step1Counter % 2 === 0 ? "pick" : "tiles";
      step1Counter += 1;
      return mode;
    };

    // 1. 3x solve_steps (alternating pick & tiles; always prioritizing exam slips!)
    const solveTarget = Math.min(3, sortedProblems.length);
    for (let i = 0; i < sortedProblems.length && usedSolveIds.size < solveTarget; i += 1) {
      const p = sortedProblems[i];
      if (usedSolveIds.has(p.id)) continue;
      const ex = makeSolveStepsEx(p, allConstructions, courseId, {
        legendary: legendary,
        step1Mode: nextStep1Mode()
      });
      if (ex) {
        exercises.push(ex);
        usedSolveIds.add(p.id);
      }
    }

    // 2. 2x pick_formula (prefer problems not already used in solve_steps)
    const pickCandidates = sortedProblems
      .filter(function (p) {
        return !usedSolveIds.has(p.id);
      })
      .concat(sortedProblems);
    for (let i = 0; i < pickCandidates.length && usedPickIds.size < 2; i += 1) {
      const p = pickCandidates[i];
      if (usedPickIds.has(p.id)) continue;
      const ex = makePickFormulaEx(p, allConstructions, courseId, { legendary: legendary });
      if (ex) {
        exercises.push(ex);
        usedPickIds.add(p.id);
      }
    }

    // 3. 2x formula tiles assembly
    const tileTarget = Math.min(2, sortedConstructions.length);
    for (let i = 0; i < tileTarget; i += 1) {
      const ex = makeConstructionTilesEx(courseData, sortedConstructions[i], legendary);
      if (ex) exercises.push(ex);
    }

    // 4. 1x formula Match Madness (trigger <-> primaryFormulaHtml)
    const matchEx = makeTasksMatchEx(courseData, cPool, secIdx, legendary);
    if (matchEx) exercises.push(matchEx);

    // 5. 1x catch_trap
    const trapCandidates = shuffle(sortedConstructions);
    for (let i = 0; i < trapCandidates.length; i += 1) {
      const ex = makeCatchTrapEx(courseData, trapCandidates[i], legendary);
      if (ex) {
        exercises.push(ex);
        break;
      }
    }

    // Top up to at least 7 exercises if sub-lesson had only 1 construction (e.g. Sec IV u1)
    let extraIdx = 0;
    while (exercises.length < 7 && extraIdx < sortedProblems.length) {
      const p = sortedProblems[extraIdx];
      extraIdx += 1;
      if (!usedSolveIds.has(p.id)) {
        const sEx = makeSolveStepsEx(p, allConstructions, courseId, {
          legendary: legendary,
          step1Mode: nextStep1Mode()
        });
        if (sEx) {
          exercises.push(sEx);
          usedSolveIds.add(p.id);
          continue;
        }
      }
      if (!usedPickIds.has(p.id)) {
        const pEx = makePickFormulaEx(p, allConstructions, courseId, { legendary: legendary });
        if (pEx) {
          exercises.push(pEx);
          usedPickIds.add(p.id);
        }
      }
    }

    return interleaveExercises(exercises).slice(0, 9);
  }

  // Tasks full-section sprint (12-16 exercises): covers EVERY construction in the section, ZERO mental math!
  function buildTasksFullSectionLesson(courseData, secIdx, legendary) {
    const idx = Number(secIdx);
    const allConstructions = Array.isArray(courseData.constructions) ? courseData.constructions : [];
    const allProblems = Array.isArray(courseData.problems) ? courseData.problems : [];
    const courseId = courseData.courseId || "tasks_typical";

    const secConstructions = allConstructions.filter(function (c) {
      return Number(c.secIdx) === idx;
    });
    const secProblems = allProblems.filter(function (p) {
      return Number(p.secIdx) === idx;
    });

    if (!secConstructions.length) return [];

    const problemsByCid = {};
    secProblems.forEach(function (p) {
      if (!problemsByCid[p.cid]) problemsByCid[p.cid] = [];
      problemsByCid[p.cid].push(p);
    });
    Object.keys(problemsByCid).forEach(function (cid) {
      problemsByCid[cid] = shuffle(problemsByCid[cid]).sort(function (a, b) {
        return (b.isExamSlip ? 1 : 0) - (a.isExamSlip ? 1 : 0);
      });
    });

    const exercises = [];
    const usedSolveIds = new Set();
    const usedPickIds = new Set();
    let step1Counter = 0;
    const nextStep1Mode = function () {
      const mode = step1Counter % 2 === 0 ? "pick" : "tiles";
      step1Counter += 1;
      return mode;
    };

    // Always include every exam slip problem in this section as a solve_steps drill!
    secProblems
      .filter(function (p) {
        return p.isExamSlip;
      })
      .forEach(function (slip) {
        const ex = makeSolveStepsEx(slip, allConstructions, courseId, {
          legendary: legendary,
          step1Mode: nextStep1Mode()
        });
        if (ex) {
          exercises.push(ex);
          usedSolveIds.add(slip.id);
        }
      });

    // Cover EVERY SINGLE construction in the section:
    // Sec I (11) & Sec II (11): 1 primary drill per construction + 2 Match Madness -> 13-14 exercises
    // Sec III (6): 2 distinct drills per construction + 1 exam slip + 1-2 Match -> 14-15 exercises
    // Sec IV (3): 4 drills per construction + 1 Match -> 13 exercises
    const drillsPerConst = secConstructions.length >= 10 ? 1 : secConstructions.length >= 5 ? 2 : 4;
    const modes = ["solve_steps", "pick_formula", "formula_tiles", "catch_trap"];

    secConstructions.forEach(function (c, cIdx) {
      const cProbs = problemsByCid[c.id] || [];
      let addedForC = 0;

      for (let m = 0; m < modes.length && addedForC < drillsPerConst; m += 1) {
        const mode = modes[(cIdx + m) % modes.length];
        let ex = null;

        if (mode === "solve_steps") {
          const unusedP = cProbs.find(function (p) {
            return !usedSolveIds.has(p.id);
          }) || cProbs[0];
          if (unusedP) {
            ex = makeSolveStepsEx(unusedP, allConstructions, courseId, {
              legendary: legendary,
              step1Mode: nextStep1Mode()
            });
            if (ex) usedSolveIds.add(unusedP.id);
          }
        } else if (mode === "pick_formula") {
          const p =
            cProbs.find(function (item) {
              return !usedPickIds.has(item.id) && !usedSolveIds.has(item.id);
            }) ||
            cProbs.find(function (item) {
              return !usedPickIds.has(item.id);
            }) ||
            cProbs[0];
          if (p) {
            ex = makePickFormulaEx(p, allConstructions, courseId, { legendary: legendary });
            if (ex) usedPickIds.add(p.id);
          }
        } else if (mode === "formula_tiles") {
          ex = makeConstructionTilesEx(courseData, c, legendary);
        } else if (mode === "catch_trap") {
          ex = makeCatchTrapEx(courseData, c, legendary);
        }

        if (ex) {
          exercises.push(ex);
          addedForC += 1;
        }
      }
    });

    // Add 1-2 formula Match Madness cards covering constructions across the section
    const matchGroups = secConstructions.length >= 8 ? 2 : 1;
    const shuffledC = shuffle(secConstructions);
    for (let g = 0; g < matchGroups; g += 1) {
      const slice = shuffledC.slice(g * 4, g * 4 + 4);
      const mEx = makeTasksMatchEx(courseData, slice, idx, legendary);
      if (mEx) exercises.push(mEx);
    }

    // Top up to at least 12 exercises with solve_steps / pick_formula
    const remainingProbs = shuffle(
      secProblems.filter(function (p) {
        return !usedSolveIds.has(p.id);
      })
    );
    let rIdx = 0;
    while (exercises.length < 12 && rIdx < remainingProbs.length) {
      const p = remainingProbs[rIdx];
      rIdx += 1;
      const ex =
        exercises.length % 2 === 0
          ? makeSolveStepsEx(p, allConstructions, courseId, {
              legendary: legendary,
              step1Mode: nextStep1Mode()
            })
          : makePickFormulaEx(p, allConstructions, courseId, { legendary: legendary });
      if (ex) exercises.push(ex);
    }

    return interleaveExercises(exercises).slice(0, 16);
  }

  // Dedicated 54 Core Formulas course: Micro-lesson (8-10 exercises covering ALL subLesson.formulaIds & ALL 5 modes!)
  function buildFormulasMicroLesson(courseData, secIdx, subLessonId, legendary) {
    const sec = findSection(courseData, secIdx);
    const sub =
      sec && Array.isArray(sec.subLessons)
        ? sec.subLessons.find(function (u) {
            return u.id === subLessonId;
          }) || sec.subLessons[0]
        : null;

    const allFormulas = getFormulasList(courseData);
    if (!allFormulas.length) return [];

    const formulaIds = sub && Array.isArray(sub.formulaIds) ? sub.formulaIds : [];
    let subFormulas = formulaIds.length
      ? allFormulas.filter(function (f) {
          return formulaIds.indexOf(f.id) >= 0;
        })
      : allFormulas.filter(function (f) {
          return Number(f.secIdx) === Number(secIdx);
        });
    if (!subFormulas.length) subFormulas = allFormulas.slice(0, 4);

    const ordered = sortBySrsPriority(subFormulas, function (f) {
      return "formula:" + f.id + ":cloze";
    });
    const k = ordered.length;
    const singleModes = ["formula_cloze", "formula_tiles", "name_to_formula", "formula_to_name"];
    const makeByMode = function (mode, f) {
      if (mode === "formula_cloze") return makeFormulaClozeEx(courseData, f, legendary);
      if (mode === "formula_tiles") return makeFormulaTilesEx(courseData, f, legendary);
      if (mode === "name_to_formula") return makeNameToFormulaEx(courseData, f, allFormulas, legendary);
      if (mode === "formula_to_name") return makeFormulaToNameEx(courseData, f, allFormulas, legendary);
      return null;
    };

    const exercises = [];
    const usedPairs = new Set(); // "formulaId:mode"

    const tryAdd = function (f, mode) {
      const tag = f.id + ":" + mode;
      if (usedPairs.has(tag)) return false;
      const ex = makeByMode(mode, f);
      if (!ex) return false;
      exercises.push(ex);
      usedPairs.add(tag);
      return true;
    };

    // Pass 1: Cover EVERY single formula in subLesson.formulaIds across the 4 single-formula modes
    for (let i = 0; i < k; i += 1) {
      const f = ordered[i];
      const primaryMode = singleModes[i % singleModes.length];
      if (!tryAdd(f, primaryMode)) {
        for (let alt = 1; alt < singleModes.length; alt += 1) {
          if (tryAdd(f, singleModes[(i + alt) % singleModes.length])) break;
        }
      }
    }

    // Guarantee all 4 single-formula modes appear at least once even if k === 3
    for (let m = 0; m < singleModes.length; m += 1) {
      const mode = singleModes[m];
      const hasMode = exercises.some(function (ex) {
        return ex.kind === mode;
      });
      if (!hasMode) {
        for (let i = 0; i < k; i += 1) {
          if (tryAdd(ordered[i], mode)) break;
        }
      }
    }

    // Pass 2: Reinforce each formula with a SECOND distinct mode (up to 8 single-formula drills; 9 if k === 5)
    const singleTarget = k >= 5 ? 9 : 8;
    for (let round = 1; round <= 3 && exercises.length < singleTarget; round += 1) {
      for (let i = 0; i < k && exercises.length < singleTarget; i += 1) {
        const f = ordered[i];
        const mode = singleModes[(i + round) % singleModes.length];
        tryAdd(f, mode);
      }
    }

    // Mode 5: `где:` Match Madness (4 pairs of symHtml <-> descHtml)
    const richestVarFormula = ordered
      .slice()
      .sort(function (a, b) {
        const la = Array.isArray(a.varPairs) ? a.varPairs.length : 0;
        const lb = Array.isArray(b.varPairs) ? b.varPairs.length : 0;
        return lb - la;
      })[0];
    const varsEx = makeFormulaVarsMatchEx(courseData, richestVarFormula, ordered, legendary);
    if (varsEx) exercises.push(varsEx);

    return interleaveExercises(exercises).slice(0, 10);
  }

  // Dedicated 54 Core Formulas course: Full-section sprint (14-18 exercises covering ALL formulas in section!)
  function buildFormulasFullSectionLesson(courseData, secIdx, legendary) {
    const idx = Number(secIdx);
    const allFormulas = getFormulasList(courseData);
    const secFormulas = allFormulas.filter(function (f) {
      return Number(f.secIdx) === idx;
    });
    if (!secFormulas.length) return [];

    const ordered = sortBySrsPriority(secFormulas, function (f) {
      return "formula:" + f.id + ":cloze";
    });
    const singleModes = ["formula_cloze", "formula_tiles", "name_to_formula", "formula_to_name"];
    const makeByMode = function (mode, f) {
      if (mode === "formula_cloze") return makeFormulaClozeEx(courseData, f, legendary);
      if (mode === "formula_tiles") return makeFormulaTilesEx(courseData, f, legendary);
      if (mode === "name_to_formula") return makeNameToFormulaEx(courseData, f, allFormulas, legendary);
      if (mode === "formula_to_name") return makeFormulaToNameEx(courseData, f, allFormulas, legendary);
      return null;
    };

    const exercises = [];
    const usedPairs = new Set();

    // 1. Drill EVERY single formula in the section (10..16 formulas), rotating across all 4 modes
    ordered.forEach(function (f, i) {
      const mode = singleModes[i % singleModes.length];
      let ex = makeByMode(mode, f);
      if (!ex) {
        for (let alt = 1; alt < singleModes.length && !ex; alt += 1) {
          ex = makeByMode(singleModes[(i + alt) % singleModes.length], f);
        }
      }
      if (ex) {
        exercises.push(ex);
        usedPairs.add(f.id + ":" + ex.kind);
      }
    });

    // 2. Add 2 `где:` Match Madness cards covering both halves of the section
    const half = Math.ceil(ordered.length / 2);
    const firstHalf = ordered.slice(0, half);
    const secondHalf = ordered.slice(half);
    const m1 = makeFormulaVarsMatchEx(courseData, firstHalf[0], firstHalf, legendary);
    if (m1) exercises.push(m1);
    if (secondHalf.length) {
      const m2 = makeFormulaVarsMatchEx(courseData, secondHalf[0], secondHalf, legendary);
      if (m2) exercises.push(m2);
    }

    // 3. Top up smaller sections (e.g. Sec IV with 10 formulas) to 15-16 exercises with bonus cloze/tiles
    let extraIdx = 0;
    while (exercises.length < 15 && extraIdx < ordered.length * 2) {
      const f = ordered[extraIdx % ordered.length];
      const mode = extraIdx % 2 === 0 ? "formula_cloze" : "formula_tiles";
      extraIdx += 1;
      const tag = f.id + ":" + mode;
      if (usedPairs.has(tag)) continue;
      const ex = makeByMode(mode, f);
      if (ex) {
        exercises.push(ex);
        usedPairs.add(tag);
      }
    }

    return interleaveExercises(exercises).slice(0, 18);
  }

  function buildTheoryMicroLesson(courseData, secIdx, subLessonId, legendary) {
    const sec = findSection(courseData, secIdx);
    const sub =
      sec && Array.isArray(sec.subLessons)
        ? sec.subLessons.find(function (u) {
            return u.id === subLessonId;
          }) || sec.subLessons[0]
        : null;

    const ticketNums = sub && Array.isArray(sub.tickets) ? sub.tickets : [];
    const formulaIds = sub && Array.isArray(sub.formulaIds) ? sub.formulaIds : [];
    const allTickets = Array.isArray(courseData.tickets) ? courseData.tickets : [];
    const allFormulas = getFormulasList(courseData);
    const isFullTheory = courseData.courseId === "theory_full" || allFormulas.length === 0;

    let tPool = ticketNums.length
      ? allTickets.filter(function (t) {
          return ticketNums.indexOf(t.n) >= 0;
        })
      : allTickets.filter(function (t) {
          return Number(t.secIdx) === Number(secIdx);
        });
    if (!tPool.length) tPool = allTickets.slice(0, 3);

    const fPool = formulaIds.length
      ? allFormulas.filter(function (f) {
          return formulaIds.indexOf(f.id) >= 0;
        })
      : allFormulas.filter(function (f) {
          return Number(f.secIdx) === Number(secIdx);
        });

    const courseId = courseData.courseId || "theory_short";
    const sortedTickets = sortBySrsPriority(tPool, function (t) {
      return courseId + ":ticket:" + t.n + ":cloze";
    });
    const sortedFormulas = sortBySrsPriority(fPool, function (f) {
      return "formula:" + f.id + ":tiles";
    });

    const exercises = [];

    // 1. Cloze definitions (2)
    for (let i = 0; i < sortedTickets.length && i < 2; i += 1) {
      const ex = makeClozeTheoryEx(courseData, sortedTickets[i], legendary);
      if (ex) exercises.push(ex);
    }

    // 2. Formula cloze + tiles in theory_short
    if (!isFullTheory && sortedFormulas.length) {
      const clozeF = makeFormulaClozeEx(courseData, sortedFormulas[0], legendary);
      if (clozeF) exercises.push(clozeF);
      const tileF = makeFormulaTilesEx(courseData, sortedFormulas[1] || sortedFormulas[0], legendary);
      if (tileF) exercises.push(tileF);
    }

    // 3. Order the ticket plan (1-2)
    const orderable = shuffle(sortedTickets).filter(function (t) {
      return Array.isArray(t.structureStepsHtml) && t.structureStepsHtml.length >= 3;
    });
    const orderTarget = isFullTheory ? 2 : 1;
    for (let i = 0; i < orderable.length && i < orderTarget; i += 1) {
      const ex = makeOrderPlanEx(courseData, orderable[i], legendary);
      if (ex) exercises.push(ex);
    }

    // 4. Figure quiz (1 if any ticket in subLesson has a figure)
    const withFigs = shuffle(sortedTickets).filter(function (t) {
      return Array.isArray(t.figures) && t.figures.length > 0;
    });
    if (withFigs.length) {
      const figEx = makeFigureQuizEx(courseData, withFigs[0], legendary);
      if (figEx) exercises.push(figEx);
    }

    // 5. Match vars / ticket-formula (1)
    const matchEx = makeMatchVarsEx(courseData, fPool, tPool, secIdx, legendary);
    if (matchEx) exercises.push(matchEx);

    // 6. QA blitz (1-2)
    const withQa = shuffle(sortedTickets).filter(function (t) {
      return Array.isArray(t.qa) && t.qa.length > 0;
    });
    const qaTarget = isFullTheory || legendary ? 2 : 1;
    for (let i = 0; i < withQa.length && i < qaTarget; i += 1) {
      const qaEx = makeQaBlitzEx(courseData, withQa[i], legendary);
      if (qaEx) exercises.push(qaEx);
    }

    // 7. Self-check oral recall card (non-legendary)
    if (!legendary && sortedTickets.length) {
      const scCount = isFullTheory ? Math.min(2, sortedTickets.length) : 1;
      for (let i = 0; i < scCount; i += 1) {
        const scEx = makeSelfCheckTicketEx(courseData, sortedTickets[i]);
        if (scEx) exercises.push(scEx);
      }
    } else if (legendary && sortedFormulas.length) {
      const n2f = makeNameToFormulaEx(courseData, sortedFormulas[0], allFormulas, true);
      if (n2f) exercises.push(n2f);
    }

    // Top up to at least 6 if needed
    for (let i = 0; i < sortedTickets.length && exercises.length < 6; i += 1) {
      const extraQa = makeQaBlitzEx(courseData, sortedTickets[i], legendary, 1);
      if (extraQa) exercises.push(extraQa);
    }
    if (exercises.length < 6 && sortedFormulas.length) {
      for (let i = 0; i < sortedFormulas.length && exercises.length < 6; i += 1) {
        const n2f = makeNameToFormulaEx(courseData, sortedFormulas[i], allFormulas, legendary);
        if (n2f) exercises.push(n2f);
      }
    }

    return interleaveExercises(exercises).slice(0, 9);
  }

  function buildTheoryFullSectionLesson(courseData, secIdx, legendary) {
    const idx = Number(secIdx);
    const sec = findSection(courseData, idx);
    const subLessons = (sec && Array.isArray(sec.subLessons) && sec.subLessons) || [];
    const allTickets = Array.isArray(courseData.tickets) ? courseData.tickets : [];
    const allFormulas = getFormulasList(courseData);
    const isFullTheory = courseData.courseId === "theory_full" || allFormulas.length === 0;

    const secTickets = allTickets.filter(function (t) {
      return Number(t.secIdx) === idx;
    });
    const secFormulas = allFormulas.filter(function (f) {
      return Number(f.secIdx) === idx;
    });

    if (!secTickets.length) return [];

    const exercises = [];
    const usedClozeTickets = new Set();

    subLessons.forEach(function (sub, sIdx) {
      const subTickets = shuffle(
        secTickets.filter(function (t) {
          return Array.isArray(sub.tickets) && sub.tickets.indexOf(t.n) >= 0;
        })
      );
      const subFormulas = shuffle(
        secFormulas.filter(function (f) {
          return Array.isArray(sub.formulaIds) && sub.formulaIds.indexOf(f.id) >= 0;
        })
      );

      if (subTickets[0]) {
        const cEx = makeClozeTheoryEx(courseData, subTickets[0], legendary);
        if (cEx) {
          exercises.push(cEx);
          usedClozeTickets.add(subTickets[0].n);
        }
      }
      if (!isFullTheory && subFormulas[0]) {
        const fEx =
          sIdx % 2 === 0
            ? makeFormulaTilesEx(courseData, subFormulas[0], legendary)
            : makeFormulaClozeEx(courseData, subFormulas[0], legendary) ||
              makeFormulaTilesEx(courseData, subFormulas[0], legendary);
        if (fEx) exercises.push(fEx);
      } else if (subTickets[1] || subTickets[0]) {
        const qaEx = makeQaBlitzEx(courseData, subTickets[1] || subTickets[0], legendary);
        if (qaEx) exercises.push(qaEx);
      }

      if (sIdx % 2 === 0) {
        const orderT = subTickets.find(function (t) {
          return Array.isArray(t.structureStepsHtml) && t.structureStepsHtml.length >= 3;
        });
        if (orderT) {
          const oEx = makeOrderPlanEx(courseData, orderT, legendary);
          if (oEx) exercises.push(oEx);
        }
      } else {
        const figT = subTickets.find(function (t) {
          return Array.isArray(t.figures) && t.figures.length > 0;
        });
        if (figT) {
          const figEx = makeFigureQuizEx(courseData, figT, legendary);
          if (figEx) exercises.push(figEx);
        }
      }
    });

    const half = Math.ceil(secFormulas.length / 2);
    const m1 = makeMatchVarsEx(courseData, secFormulas.slice(0, half), secTickets.slice(0, 5), idx, legendary);
    if (m1) exercises.push(m1);
    if (subLessons.length < 4 || isFullTheory) {
      const m2 = makeMatchVarsEx(courseData, secFormulas.slice(half), secTickets.slice(5), idx, legendary);
      if (m2) exercises.push(m2);
    }

    if (!isFullTheory && secFormulas.length >= 2) {
      const n2fCount = subLessons.length < 4 ? 2 : 1;
      sampleUnique(secFormulas, n2fCount).forEach(function (f) {
        const ex = makeNameToFormulaEx(courseData, f, allFormulas, legendary);
        if (ex) exercises.push(ex);
      });
      const qaTicket = pickRandom(
        secTickets.filter(function (t) {
          return Array.isArray(t.qa) && t.qa.length > 0;
        })
      );
      if (qaTicket) {
        const qaEx = makeQaBlitzEx(courseData, qaTicket, legendary);
        if (qaEx) exercises.push(qaEx);
      }
    } else {
      sampleUnique(
        secTickets.filter(function (t) {
          return Array.isArray(t.qa) && t.qa.length > 0;
        }),
        2
      ).forEach(function (t) {
        const ex = makeQaBlitzEx(courseData, t, legendary);
        if (ex) exercises.push(ex);
      });
    }

    if (!legendary) {
      sampleUnique(secTickets, isFullTheory ? 2 : 1).forEach(function (t) {
        const sc = makeSelfCheckTicketEx(courseData, t);
        if (sc) exercises.push(sc);
      });
    }

    const extraTickets = shuffle(
      secTickets.filter(function (t) {
        return !usedClozeTickets.has(t.n);
      })
    );
    let eIdx = 0;
    while (exercises.length < 12 && eIdx < extraTickets.length) {
      const t = extraTickets[eIdx];
      eIdx += 1;
      const ex = makeClozeTheoryEx(courseData, t, legendary) || makeQaBlitzEx(courseData, t, legendary);
      if (ex) exercises.push(ex);
    }

    return interleaveExercises(exercises).slice(0, 16);
  }

  function makeConstantsRoundEx(constantsSlice, roundNum, totalRounds) {
    const rawPairs = constantsSlice.map(function (c) {
      return {
        id: String(c.id),
        leftHtml: c.labelHtml,
        rightHtml: c.valueHtml
      };
    });
    const match = buildMatchPayload(rawPairs);
    if (!match) return null;

    const ids = match.pairs
      .map(function (p) {
        return p.id;
      })
      .join(",");

    return {
      id: nextId("const_m"),
      key: "const:round:" + ids,
      courseId: "tasks_typical",
      secIdx: 1,
      kind: "match_constants",
      refId: ids,
      type: "match",
      badge: "🔢 Константы и СИ · " + roundNum + "/" + totalRounds,
      promptHtml: "Соедини физическую константу / приставку с её значением:",
      subHtml: "",
      hintHtml: "Эти значения нужны на экзамене наизусть!",
      explainHtml: match.pairs
        .map(function (p) {
          return "<div>" + p.leftHtml + " = " + p.rightHtml + "</div>";
        })
        .join(""),
      pairs: match.pairs,
      leftOrder: match.leftOrder,
      rightOrder: match.rightOrder,
      leftItems: match.leftItems,
      rightItems: match.rightItems
    };
  }

  // Reconstruct a specific exercise from a logged mistake object (supports all v2 + legacy kinds!)
  function rebuildMistakeExercise(mistake, datasetsMap) {
    if (!mistake || !datasetsMap) return null;
    const ds = datasetsMap[mistake.courseId] || null;
    const tasksDs =
      (ds && isTasksCourse(ds) ? ds : null) || datasetsMap.tasks_all || datasetsMap.tasks_typical || null;
    const formulasDs =
      (ds && getFormulasList(ds).length ? ds : null) || datasetsMap.formulas_54 || datasetsMap.theory_short || null;
    const theoryDs =
      (ds && isTheoryCourse(ds) ? ds : null) || datasetsMap.theory_short || datasetsMap.theory_full || null;

    const allFormulas = getFormulasList(formulasDs);
    const findFormulaById = function (id) {
      return allFormulas.find(function (x) {
        return Number(x.id) === Number(id);
      });
    };

    let ex = null;
    const kind = mistake.kind;
    const refId = mistake.refId;
    const secIdx = Number(mistake.secIdx) || 1;
    const taskCourseId = (tasksDs && tasksDs.courseId) || mistake.courseId || "tasks_typical";

    if ((kind === "pick_formula" || kind === "identify_construction") && tasksDs) {
      const p = (tasksDs.problems || []).find(function (x) {
        return String(x.id) === String(refId);
      });
      if (p) ex = makePickFormulaEx(p, tasksDs.constructions, taskCourseId, { legendary: false });
    } else if ((kind === "solve_steps" || kind === "solve_numeric") && tasksDs) {
      const p = (tasksDs.problems || []).find(function (x) {
        return String(x.id) === String(refId);
      });
      if (p) {
        ex = makeSolveStepsEx(p, tasksDs.constructions, taskCourseId, {
          legendary: false,
          step1Mode: Math.random() < 0.5 ? "pick" : "tiles"
        });
      }
    } else if (kind === "catch_trap" && tasksDs) {
      const c = (tasksDs.constructions || []).find(function (x) {
        return String(x.id) === String(refId);
      });
      if (c) ex = makeCatchTrapEx(tasksDs, c, false);
    } else if ((kind === "match_formula" || kind === "match_triggers") && tasksDs) {
      const cids = String(refId).split(",");
      const pool = (tasksDs.constructions || []).filter(function (c) {
        return cids.indexOf(c.id) >= 0;
      });
      ex = makeTasksMatchEx(tasksDs, pool.length ? pool : tasksDs.constructions || [], secIdx, false);
    } else if (kind === "formula_cloze" && formulasDs) {
      const f = findFormulaById(refId);
      if (f) ex = makeFormulaClozeEx(formulasDs, f, false);
    } else if (kind === "formula_tiles") {
      if (
        (String(mistake.key || "").indexOf("formula:") === 0 || mistake.courseId === "formulas_54") &&
        formulasDs
      ) {
        const f = findFormulaById(refId);
        if (f) ex = makeFormulaTilesEx(formulasDs, f, false);
      } else if (tasksDs) {
        const c = (tasksDs.constructions || []).find(function (x) {
          return String(x.id) === String(refId);
        });
        if (c) ex = makeConstructionTilesEx(tasksDs, c, false);
      }
    } else if ((kind === "name_to_formula" || kind === "title_to_formula") && formulasDs) {
      const f = findFormulaById(refId);
      if (f) ex = makeNameToFormulaEx(formulasDs, f, allFormulas, false);
    } else if (kind === "formula_to_name" && formulasDs) {
      const f = findFormulaById(refId);
      if (f) ex = makeFormulaToNameEx(formulasDs, f, allFormulas, false);
    } else if (kind === "formula_vars_match" && formulasDs) {
      const f = findFormulaById(refId);
      const sameSecPool = allFormulas.filter(function (x) {
        return Number(x.secIdx) === secIdx;
      });
      ex = makeFormulaVarsMatchEx(formulasDs, f || sameSecPool[0], sameSecPool, false);
    } else if (kind === "cloze_theory" && theoryDs) {
      const t = (theoryDs.tickets || []).find(function (x) {
        return Number(x.n) === Number(refId);
      });
      if (t) ex = makeClozeTheoryEx(theoryDs, t, false);
    } else if (kind === "order_plan" && theoryDs) {
      const t = (theoryDs.tickets || []).find(function (x) {
        return Number(x.n) === Number(refId);
      });
      if (t) ex = makeOrderPlanEx(theoryDs, t, false);
    } else if (kind === "figure_quiz" && theoryDs) {
      const t = (theoryDs.tickets || []).find(function (x) {
        return Number(x.n) === Number(refId);
      });
      if (t) ex = makeFigureQuizEx(theoryDs, t, false);
    } else if (kind === "qa_blitz" && theoryDs) {
      const parts = String(refId).split(":");
      const tNum = Number(parts[0]);
      const qaIdx = parts.length > 1 ? Number(parts[1]) : 0;
      const t = (theoryDs.tickets || []).find(function (x) {
        return Number(x.n) === tNum;
      });
      if (t) ex = makeQaBlitzEx(theoryDs, t, false, qaIdx);
    } else if ((kind === "selfcheck_ticket" || kind === "selfcheck") && theoryDs) {
      const t = (theoryDs.tickets || []).find(function (x) {
        return Number(x.n) === Number(refId);
      });
      if (t) ex = makeSelfCheckTicketEx(theoryDs, t);
    } else if (kind === "match_vars" && formulasDs) {
      const f = findFormulaById(refId);
      ex = makeMatchVarsEx(formulasDs, f ? [f] : [], [], secIdx, false);
    } else if (kind === "match_constants" && tasksDs && Array.isArray(tasksDs.constants)) {
      const ids = String(refId).split(",");
      const picked = tasksDs.constants.filter(function (c) {
        return ids.indexOf(String(c.id)) >= 0;
      });
      ex = makeConstantsRoundEx(picked.length >= 2 ? picked : sampleUnique(tasksDs.constants, 4), 1, 1);
    }

    if (ex) {
      ex.key = mistake.key;
      ex.courseId = mistake.courseId || ex.courseId;
      ex.secIdx = secIdx;
      ex.badge = "🔴 Разбор ошибки · " + ex.badge;
    }
    return ex;
  }

  // =========================================================================
  // PUBLIC API
  // =========================================================================

  const PhysExercises = {
    buildMicroLesson: function (courseData, secIdx, subLessonId, opts) {
      if (!courseData) return [];
      const legendary = !!(opts && opts.legendary);
      if (isTasksCourse(courseData)) {
        return buildTasksMicroLesson(courseData, secIdx, subLessonId, legendary);
      }
      if (isFormulasCourse(courseData)) {
        return buildFormulasMicroLesson(courseData, secIdx, subLessonId, legendary);
      }
      if (isTheoryCourse(courseData)) {
        return buildTheoryMicroLesson(courseData, secIdx, subLessonId, legendary);
      }
      return [];
    },

    buildFullSectionLesson: function (courseData, secIdx, opts) {
      if (!courseData) return [];
      const legendary = !!(opts && opts.legendary);
      if (isTasksCourse(courseData)) {
        return buildTasksFullSectionLesson(courseData, secIdx, legendary);
      }
      if (isFormulasCourse(courseData)) {
        return buildFormulasFullSectionLesson(courseData, secIdx, legendary);
      }
      if (isTheoryCourse(courseData)) {
        return buildTheoryFullSectionLesson(courseData, secIdx, legendary);
      }
      return [];
    },

    buildMistakesLesson: function (datasetsMap, maxCount) {
      const limit = maxCount || 10;
      const state = global.PhysState && typeof global.PhysState.get === "function" ? global.PhysState.get() : null;
      const mistakes = state && Array.isArray(state.mistakes) ? state.mistakes : [];
      if (!mistakes.length || !datasetsMap) return [];

      const exercises = [];
      for (let i = 0; i < mistakes.length && exercises.length < limit; i += 1) {
        const ex = rebuildMistakeExercise(mistakes[i], datasetsMap);
        if (ex) exercises.push(ex);
      }
      return interleaveExercises(exercises);
    },

    // Works with EITHER formulas_54.json OR theory_short.json! Mixes all 5 memorization modes (10 exercises).
    buildFormulaBlitzLesson: function (formulasOrTheoryData, secIdxOrAll) {
      const allFormulas = getFormulasList(formulasOrTheoryData);
      if (!allFormulas.length) return [];

      const secNum = Number(secIdxOrAll);
      const filterBySec = secNum >= 1 && secNum <= 4;
      const pool = filterBySec
        ? allFormulas.filter(function (f) {
            return Number(f.secIdx) === secNum;
          })
        : allFormulas.slice();
      if (!pool.length) return [];

      const prioritized = sortBySrsPriority(pool, function (f) {
        return "formula:" + f.id + ":cloze";
      });

      const exercises = [];
      const usedCount = { cloze: 0, tiles: 0, n2f: 0, f2n: 0 };

      // 2x formula_cloze
      for (let i = 0; i < prioritized.length && usedCount.cloze < 2; i += 1) {
        const ex = makeFormulaClozeEx(formulasOrTheoryData, prioritized[i], false);
        if (ex) {
          exercises.push(ex);
          usedCount.cloze += 1;
        }
      }

      // 2x formula_tiles
      const tilesPool = prioritized.slice(2).concat(prioritized.slice(0, 2));
      for (let i = 0; i < tilesPool.length && usedCount.tiles < 2; i += 1) {
        const ex = makeFormulaTilesEx(formulasOrTheoryData, tilesPool[i], false);
        if (ex) {
          exercises.push(ex);
          usedCount.tiles += 1;
        }
      }

      // 2x name_to_formula
      const n2fPool = prioritized.slice(4).concat(prioritized.slice(0, 4));
      for (let i = 0; i < n2fPool.length && usedCount.n2f < 2; i += 1) {
        const ex = makeNameToFormulaEx(formulasOrTheoryData, n2fPool[i], allFormulas, false);
        if (ex) {
          exercises.push(ex);
          usedCount.n2f += 1;
        }
      }

      // 2x formula_to_name
      const f2nPool = prioritized.slice(6).concat(prioritized.slice(0, 6));
      for (let i = 0; i < f2nPool.length && usedCount.f2n < 2; i += 1) {
        const ex = makeFormulaToNameEx(formulasOrTheoryData, f2nPool[i], allFormulas, false);
        if (ex) {
          exercises.push(ex);
          usedCount.f2n += 1;
        }
      }

      // 2x `где:` Match Madness
      const m1 = makeFormulaVarsMatchEx(formulasOrTheoryData, prioritized[0], prioritized.slice(0, 6), false);
      if (m1) exercises.push(m1);
      const shuffledPool = shuffle(pool);
      const m2 = makeFormulaVarsMatchEx(
        formulasOrTheoryData,
        shuffledPool[0],
        shuffledPool.slice(0, 6),
        false
      );
      if (m2) exercises.push(m2);

      // Top up to 10 if needed
      let fillIdx = 0;
      while (exercises.length < 10 && fillIdx < prioritized.length) {
        const ex =
          makeFormulaClozeEx(formulasOrTheoryData, prioritized[fillIdx], false) ||
          makeNameToFormulaEx(formulasOrTheoryData, prioritized[fillIdx], allFormulas, false);
        fillIdx += 1;
        if (ex) exercises.push(ex);
      }

      return interleaveExercises(exercises).slice(0, 10);
    },

    buildConstantsMatchLesson: function (tasksTypicalData) {
      if (!tasksTypicalData || !Array.isArray(tasksTypicalData.constants) || tasksTypicalData.constants.length < 4) {
        return [];
      }
      const prioritized = sortBySrsPriority(tasksTypicalData.constants, function (c) {
        return "const:" + c.id;
      });
      const ordered = shuffle(prioritized.slice(0, 12)).concat(shuffle(prioritized.slice(12)));
      const rounds = [];
      const totalRounds = Math.min(3, Math.floor(ordered.length / 4));

      for (let r = 0; r < totalRounds; r += 1) {
        const slice = ordered.slice(r * 4, r * 4 + 4);
        const ex = makeConstantsRoundEx(slice, r + 1, totalRounds);
        if (ex) rounds.push(ex);
      }
      return rounds;
    },

    buildExamSimulator: function (tasksTypicalData, theoryShortData, secIdxOrAll) {
      const secNum = Number(secIdxOrAll);
      const filterBySec = secNum >= 1 && secNum <= 4;

      const allTickets = (theoryShortData && Array.isArray(theoryShortData.tickets) && theoryShortData.tickets) || [];
      const allProblems = (tasksTypicalData && Array.isArray(tasksTypicalData.problems) && tasksTypicalData.problems) || [];
      const allConstructions =
        (tasksTypicalData && Array.isArray(tasksTypicalData.constructions) && tasksTypicalData.constructions) || [];

      const ticketPool = filterBySec
        ? allTickets.filter(function (t) {
            return Number(t.secIdx) === secNum;
          })
        : allTickets;
      const problemPool = filterBySec
        ? allProblems.filter(function (p) {
            return Number(p.secIdx) === secNum;
          })
        : allProblems;

      const ticket = pickRandom(ticketPool.length ? ticketPool : allTickets);
      const problem = pickRandom(problemPool.length ? problemPool : allProblems);
      const construction = problem
        ? allConstructions.find(function (c) {
            return c.id === problem.cid;
          }) || null
        : null;

      return {
        ticket: ticket,
        problem: problem,
        construction: construction,
        ticketSection: ticket ? findSection(theoryShortData, ticket.secIdx) : null,
        problemSection: problem ? findSection(tasksTypicalData, problem.secIdx) : null,
        durationSec: 900
      };
    },

    // Duplicate-token-safe grading helpers for lesson_ui.js
    checkTilesAnswer: function (exercise, pickedBankIndices) {
      if (!exercise || !Array.isArray(exercise.targetTokensHtml) || !Array.isArray(exercise.bankTokensHtml)) {
        return false;
      }
      if (!Array.isArray(pickedBankIndices) || pickedBankIndices.length !== exercise.targetTokensHtml.length) {
        return false;
      }
      const used = new Set();
      for (let i = 0; i < pickedBankIndices.length; i += 1) {
        const bankIdx = pickedBankIndices[i];
        if (
          typeof bankIdx !== "number" ||
          bankIdx < 0 ||
          bankIdx >= exercise.bankTokensHtml.length ||
          used.has(bankIdx)
        ) {
          return false;
        }
        used.add(bankIdx);
        if (!sameNormalizedMathHtml(exercise.bankTokensHtml[bankIdx], exercise.targetTokensHtml[i])) {
          return false;
        }
      }
      return true;
    },

    checkOrderAnswer: function (exercise, pickedStepIndices) {
      if (!exercise || !Array.isArray(exercise.stepsHtml)) return false;
      if (!Array.isArray(pickedStepIndices) || pickedStepIndices.length !== exercise.stepsHtml.length) {
        return false;
      }
      const used = new Set();
      for (let i = 0; i < pickedStepIndices.length; i += 1) {
        const stepIdx = pickedStepIndices[i];
        if (
          typeof stepIdx !== "number" ||
          stepIdx < 0 ||
          stepIdx >= exercise.stepsHtml.length ||
          used.has(stepIdx)
        ) {
          return false;
        }
        used.add(stepIdx);
        if (collapseWs(exercise.stepsHtml[stepIdx]) !== collapseWs(exercise.stepsHtml[i])) {
          return false;
        }
      }
      return true;
    },

    // Slot-by-slot validator for 2-step `solve_steps` Stage 2 (accepts HTML strings or bank indices)
    checkSubstitutionSlots: function (exercise, pickedValuesHtml) {
      if (!exercise || !Array.isArray(exercise.slots) || !exercise.slots.length) {
        return false;
      }
      if (!Array.isArray(pickedValuesHtml) || pickedValuesHtml.length !== exercise.slots.length) {
        return false;
      }
      const bank = Array.isArray(exercise.bankValuesHtml) ? exercise.bankValuesHtml : [];
      for (let i = 0; i < exercise.slots.length; i += 1) {
        const slot = exercise.slots[i];
        if (!slot || !slot.correctHtml) return false;
        let picked = pickedValuesHtml[i];
        if (typeof picked === "number") {
          if (picked < 0 || picked >= bank.length) return false;
          picked = bank[picked];
        }
        if (typeof picked !== "string" || !picked.trim()) return false;
        if (!sameNormalizedMathHtml(picked, slot.correctHtml)) {
          return false;
        }
      }
      return true;
    },

    // Exported exercise factories
    makePickFormulaEx: makePickFormulaEx,
    makeSolveStepsEx: makeSolveStepsEx,
    makeTasksMatchEx: makeTasksMatchEx,
    makeFormulaClozeEx: makeFormulaClozeEx,
    makeFormulaTilesEx: makeFormulaTilesEx,
    makeNameToFormulaEx: makeNameToFormulaEx,
    makeFormulaToNameEx: makeFormulaToNameEx,
    makeFormulaVarsMatchEx: makeFormulaVarsMatchEx,

    stripHtml: stripHtml,
    escapeHtml: escapeHtml
  };

  global.PhysExercises = PhysExercises;
})(typeof window !== "undefined" ? window : globalThis);

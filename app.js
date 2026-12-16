/* Чат с персонажами (Кайрен, Ансгар и другие из characters.js). Без сборки и сервера: браузер -> ProxyAPI / OpenRouter / любой OpenAI-совместимый сервис напрямую. */
(function () {
  "use strict";
  var BASE = window.KAIREN;
  var CHARS = (window.KAIREN_CHARS && window.KAIREN_CHARS.length) ? window.KAIREN_CHARS : [{ id: "kairen" }];
  var CHAR_KEY = "kairen.char";   // какой персонаж открыт на этом устройстве (между устройствами не синхронизируется)
  function findChar(id) { for (var i = 0; i < CHARS.length; i++) if (CHARS[i].id === id) return CHARS[i]; return null; }
  // Кайрен живёт на прежних ключах «kairen.*», остальные персонажи на «kairen.c.<id>.*»
  function charPrefix(id) { return id === "kairen" ? "kairen." : "kairen.c." + id + "."; }
  var CH = (function () {
    var want = "";
    try { var q = new URLSearchParams(location.search).get("c"); if (q && findChar(q)) localStorage.setItem(CHAR_KEY, q); } catch (e) {}
    try { want = localStorage.getItem(CHAR_KEY) || ""; } catch (e) {}
    return findChar(want) || findChar("kairen") || CHARS[0];
  })();
  var CP = charPrefix(CH.id);
  var K = (function () {
    var o = {}, k;
    for (k in BASE) o[k] = BASE[k];
    for (k in CH) if (k !== "id" && CH[k] !== undefined) o[k] = CH[k];
    o.charId = CH.id;
    o.short = o.short || String(o.name || "").split(" ")[0];
    o.forms = o.forms || { nom: o.short, gen: o.short, dat: o.short, ins: o.short, prep: o.short };
    o.nameGen = o.nameGen || o.forms.gen;
    o.status = o.status || "на связи";
    o.portrait = o.portrait || "portrait_256.png";
    o.placeholder = o.placeholder || ("Напиши " + o.forms.dat + "…");
    o.testVoice = o.testVoice || "*усмехается* Ну что, так лучше слышно?";
    o.artStyle = o.artStyle || "dark fantasy digital painting, painterly, cinematic candlelight, deep blue and violet palette, highly detailed";
    return o;
  })();
  var LS = {
    key: "kairen.apiKey", model: "kairen.model", notes: CP + "notes", temp: "kairen.temp", hist: "kairen.histLimit",
    provider: "kairen.provider", url: "kairen.url", vision: "kairen.visionModel", imgModel: "kairen.imageModel",
    memory: CP + "memory", looks: CP + "looks",
    voice: "kairen.voice", autoVoice: "kairen.autoVoice", rate: "kairen.rate", pitch: "kairen.pitch", micSend: "kairen.micSend",
    volume: "kairen.volume", soundOn: "kairen.soundOn",
    heroes: "kairen.heroes", heroActive: "kairen.hero.active",
    stories: CP + "stories", current: CP + "currentStory", world: CP + "world", personaVer: CP + "personaVer",
    spend: "kairen.spend", balance: "kairen.balance", dayLimit: "kairen.dayLimit",
    autoBackup: "kairen.autoBackup", lastBackup: "kairen.lastBackup",
    ttsMode: "kairen.ttsMode", ttsModel: "kairen.ttsModel", sttModel: "kairen.sttModel", ttsVoice: CP + "ttsVoice",
    pro: "kairen.pro", proHours: "kairen.proHours", proMax: "kairen.proMax", proFrom: "kairen.proFrom", proTo: "kairen.proTo",
    lettersAuto: "kairen.lettersAuto", letters: CP + "letters", dates: "kairen.dates",
    // старые ключи (до историй)
    persona: CP + "persona", userName: CP + "userName",
    syncToken: "kairen.sync.token", syncRepo: "kairen.sync.repo", syncOwner: "kairen.sync.owner",
    // старые ключи (до историй)
    oldHistory: CP + "history", oldMemIdx: CP + "memIdx"
  };
  var URLS = {
    openrouter: "https://openrouter.ai/api/v1/chat/completions",
    proxyapi: "https://api.proxyapi.ru/v1/chat/completions"
  };
  var DEFAULT_VISION = "deepseek/deepseek-v4.1-flash";
  var DEFAULT_IMAGE = "openai/gpt-image-2.6-flare";
  // таких моделей в ProxyAPI нет (страницы моделей отдают 404) — заменяем на рабочую
  var DEAD_IMAGE_MODELS = ["openai/gpt-image-1-mini", "gpt-image-1-mini", "openai/gpt-image-1", "gpt-image-1"];
  function fixImageModel(m) {
    m = String(m || "").trim();
    if (!m || DEAD_IMAGE_MODELS.indexOf(m.toLowerCase()) >= 0) return DEFAULT_IMAGE;
    if (m.indexOf("/") < 0 && /^(gpt-image|dall-e)/i.test(m)) m = "openai/" + m;   // забыли приставку openai/
    return m;
  }
  var IMAGE_FALLBACKS = ["openai/gpt-image-2.6-flare", "openai/gpt-image-2.5-flare", "google/gemini-nano-banana-2.1", "black-forest-labs/flux-3-image"];   // пробуем по очереди, если модель отказывает
  var MAX_STORED = 600;
  var SUMMARY_MIN = 16, SUMMARY_MAX = 80;

  var $ = function (id) { return document.getElementById(id); };
  var chatEl = $("chat"), inputEl = $("input"), sendBtn = $("btn-send"), statusEl = $("status"), bannerEl = $("banner");
  var state = { history: [], busy: false, abort: null, summarizing: false, attach: null, story: null };

  /* ================= хранилище ================= */
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) {
    try { if (localStorage.getItem(k) === v) return true; localStorage.setItem(k, v); markDirty(k); return true; } catch (e) { return false; }
  }
  function lsDel(k) { try { if (localStorage.getItem(k) === null) return; localStorage.removeItem(k); markDirty(k); } catch (e) {} }
  function jget(k, d) { try { var v = JSON.parse(lsGet(k, "null")); return v === null ? d : v; } catch (e) { return d; } }
  function jset(k, v) { return lsSet(k, JSON.stringify(v)); }

  // у каждого персонажа свой тембр; если раньше сохранился общий onyx, а у персонажа задан другой, заменяем один раз
  function charVoice() {
    var def = K.ttsVoice || "onyx", cur = lsGet(LS.ttsVoice, def) || def, vkey = CP + "ttsVoiceVer";
    if (lsGet(vkey, "") !== "2") {
      if (cur === "onyx" && def !== "onyx") { cur = def; lsSet(LS.ttsVoice, def); }
      lsSet(vkey, "2");
    }
    return cur;
  }
  function getSettings() {
    var pitch = parseFloat(lsGet(LS.pitch, "0.7")), rate = parseFloat(lsGet(LS.rate, "1")), vol = parseFloat(lsGet(LS.volume, "0.5")), lim = parseFloat(lsGet(LS.dayLimit, "0"));
    return {
      provider: lsGet(LS.provider, "proxyapi"),
      url: lsGet(LS.url, ""),
      key: lsGet(LS.key, ""),
      model: lsGet(LS.model, K.defaultModel) || K.defaultModel,
      vision: lsGet(LS.vision, DEFAULT_VISION) || DEFAULT_VISION,
      imgModel: fixImageModel(lsGet(LS.imgModel, DEFAULT_IMAGE)),
      notes: lsGet(LS.notes, ""),
      looks: lsGet(LS.looks, ""),
      temp: parseFloat(lsGet(LS.temp, "0.9")),
      hist: parseInt(lsGet(LS.hist, "40"), 10) || 40,
      voice: lsGet(LS.voice, ""),
      autoVoice: lsGet(LS.autoVoice, "0") === "1",
      micSend: lsGet(LS.micSend, "0") === "1",
      rate: isNaN(rate) ? 1 : rate,
      pitch: isNaN(pitch) ? 0.7 : pitch,
      volume: isNaN(vol) ? 0.5 : vol,
      dayLimit: isNaN(lim) ? 0 : lim,
      ttsMode: lsGet(LS.ttsMode, "neural"),
      sttModel: lsGet(LS.sttModel, "openai/gpt-4o-mini-transcribe") || "openai/gpt-4o-mini-transcribe",
      ttsModel: lsGet(LS.ttsModel, "openai/gpt-4o-mini-tts") || "openai/gpt-4o-mini-tts",
      ttsVoice: charVoice(),
      pro: lsGet(LS.pro, "1") === "1",
      proHours: Math.max(1, parseFloat(lsGet(LS.proHours, "4")) || 4),
      proMax: Math.max(1, parseInt(lsGet(LS.proMax, "2"), 10) || 2),
      proFrom: parseInt(lsGet(LS.proFrom, "23"), 10),
      proTo: parseInt(lsGet(LS.proTo, "9"), 10),
      lettersAuto: lsGet(LS.lettersAuto, "1") === "1",
      autoBackup: lsGet(LS.autoBackup, (syncOn() || /iPhone|iPad|Android/i.test(navigator.userAgent)) ? "0" : "1") === "1"
    };
  }

  /* ---------- медиа (фото и рисунки) в IndexedDB ---------- */
  var dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error("no idb"));
      var r = indexedDB.open("kairen", 1);
      r.onupgradeneeded = function () { r.result.createObjectStore("media", { keyPath: "id" }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbP;
  }
  function idb(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction("media", mode), st = tx.objectStore("media"), out = fn(st);
        tx.oncomplete = function () { res(out && out.result !== undefined ? out.result : out); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  var mediaCache = {};
  function mediaPutLocal(id, data) { mediaCache[id] = data; return idb("readwrite", function (s) { s.put({ id: id, data: data }); }); }
  function mediaPut(id, data) { return mediaPutLocal(id, data).then(function () { queueMediaUpload(id); }); }
  function mediaGet(id) {
    if (mediaCache[id]) return Promise.resolve(mediaCache[id]);
    return idb("readonly", function (s) { return s.get(id); }).then(function (r) { var d = r && r.data; if (d) mediaCache[id] = d; return d || null; })
      .catch(function () { return null; })
      .then(function (d) {
        if (d || !syncOn()) return d;
        // нет на этом устройстве — берём из общей копии
        return ghGetFile("media/" + id + ".jpg").then(function (f) {
          if (!f) return null;
          var data = "data:image/jpeg;base64," + f.b64;
          return mediaPutLocal(id, data).then(function () { return data; });
        }).catch(function () { return null; });
      });
  }
  function mediaAll() { return idb("readonly", function (s) { return s.getAll(); }).catch(function () { return []; }); }
  function mediaClear() { mediaCache = {}; return idb("readwrite", function (s) { s.clear(); }).catch(function () {}); }
  function newId(p) { return (p || "m") + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ================= синхронизация через закрытый GitHub-репозиторий ================= */
  // Всё общее (истории, летопись, книга мира, характер, настройки разговора) лежит в state.json,
  // фото и рисунки — в media/<id>.jpg. Ключ ProxyAPI, токен и настройки голоса остаются на устройстве.
  var LOCAL_ONLY = ["kairen.ttsMode", "kairen.ttsModel", "kairen.sttModel", "kairen.apiKey", "kairen.voice", "kairen.autoVoice", "kairen.rate", "kairen.pitch", "kairen.micSend", "kairen.volume", "kairen.soundOn",
    "kairen.autoBackup", "kairen.lastBackup", "kairen.balance", "kairen.balanceOk", "kairen.deviceId", "kairen.spend", "kairen.char"];
  var sync = { applying: false, timer: null, pushing: false, pulling: false, again: false, lastPull: 0, status: "", poll: null };
  function syncable(k) { return k && k.indexOf("kairen.") === 0 && k.indexOf("kairen.sync.") !== 0 && LOCAL_ONLY.indexOf(k) < 0; }
  function deviceId() {
    var d = null; try { d = localStorage.getItem("kairen.deviceId"); } catch (e) {}
    if (!d) { d = "d" + Math.random().toString(36).slice(2, 9); try { localStorage.setItem("kairen.deviceId", d); } catch (e) {} }
    return d;
  }
  function syncOn() { try { return !!(localStorage.getItem(LS.syncToken) && localStorage.getItem(LS.syncOwner) && localStorage.getItem(LS.syncRepo)); } catch (e) { return false; } }
  function getDirty() { try { return JSON.parse(localStorage.getItem("kairen.sync.dirty") || "[]"); } catch (e) { return []; } }
  function setDirty(a) { try { localStorage.setItem("kairen.sync.dirty", JSON.stringify(a)); } catch (e) {} }
  function markDirty(k) {
    if (sync.applying || !syncable(k)) return;
    var d = getDirty(); if (d.indexOf(k) < 0) { d.push(k); setDirty(d); }
    schedulePush();
  }
  function schedulePush() { if (!syncOn()) return; clearTimeout(sync.timer); sync.timer = setTimeout(syncNow, 2500); }

  // base64 <-> UTF-8 без потерь на больших строках
  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = "", CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64).replace(/\s/g, "")), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function ghHeaders(token, raw) {
    return { "Authorization": "Bearer " + (token || lsGet(LS.syncToken, "")), "Accept": raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  }
  function ghUrl(path) { return "https://api.github.com/repos/" + encodeURIComponent(lsGet(LS.syncOwner, "")) + "/" + encodeURIComponent(lsGet(LS.syncRepo, "")) + "/contents/" + path; }
  function ghGetFile(path) {
    return fetch(ghUrl(path) + "?t=" + Date.now(), { headers: ghHeaders(), cache: "no-store" }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw { gh: r.status };
      return r.json().then(function (j) {
        if (j.content && j.encoding === "base64") return { sha: j.sha, b64: j.content.replace(/\s/g, "") };
        // файл больше 1 МБ: содержимое берём отдельным запросом
        return fetch(ghUrl(path) + "?t=" + Date.now(), { headers: ghHeaders(null, true), cache: "no-store" }).then(function (r2) {
          if (!r2.ok) throw { gh: r2.status };
          return r2.arrayBuffer();
        }).then(function (buf) {
          var bytes = new Uint8Array(buf), bin = "", CH = 0x8000;
          for (var i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
          return { sha: j.sha, b64: btoa(bin) };
        });
      });
    });
  }
  function ghPutFile(path, b64, sha, message) {
    var body = { message: message || "Кайрен: обновление", content: b64 };
    if (sha) body.sha = sha;
    return fetch(ghUrl(path), { method: "PUT", headers: Object.assign({ "Content-Type": "application/json" }, ghHeaders()), body: JSON.stringify(body) }).then(function (r) {
      if (r.status === 409 || r.status === 422) throw { conflict: true };
      if (!r.ok) throw { gh: r.status };
      return r.json();
    }).then(function (j) { return j.content && j.content.sha; });
  }

  function syncableKeys() {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (syncable(k)) out.push(k); }
    return out;
  }
  function snapshot() { var d = {}; syncableKeys().forEach(function (k) { d[k] = localStorage.getItem(k); }); return d; }
  function mergeHistory(localStr, remoteStr) {
    var a = [], b = [];
    try { a = JSON.parse(localStr) || []; } catch (e) {}
    try { b = JSON.parse(remoteStr) || []; } catch (e) {}
    var map = {}, keyOf = function (m) { return (m.ts || 0) + "|" + m.role + "|" + (m.kind || ""); };
    b.forEach(function (m) { map[keyOf(m)] = m; });
    a.forEach(function (m) { map[keyOf(m)] = m; });
    return JSON.stringify(Object.keys(map).map(function (k) { return map[k]; }).sort(function (x, y) { return (x.ts || 0) - (y.ts || 0); }));
  }
  // применить удалённое состояние; локальные несинхронизированные изменения имеют приоритет
  function mergeStories(localStr, remoteStr, first, storiesKey) {
    var hp = String(storiesKey || "kairen.stories").replace(/stories$/, "") + "history.";
    var a = [], b = [];
    try { a = JSON.parse(localStr) || []; } catch (e) {}
    try { b = JSON.parse(remoteStr) || []; } catch (e) {}
    var ids = {}; b.forEach(function (x) { ids[x.id] = 1; });
    // локальные истории, которых нет в общей копии, добавляем (кроме пустой «Первой истории» нового устройства)
    a.forEach(function (x) { if (!ids[x.id] && (!first || jget(hp + x.id, []).length > 1)) b.push(x); });
    return JSON.stringify(b);
  }
  function applyRemote(remote, hadSyncedBefore) {
    var first = !hadSyncedBefore;
    var dirty = getDirty(), changed = false;
    sync.applying = true;
    try {
      Object.keys(remote).forEach(function (k) {
        if (!syncable(k)) return;
        var cur = localStorage.getItem(k);
        if (dirty.indexOf(k) >= 0 && cur !== null && cur !== remote[k]) {
          var merged = null;
          if (/^kairen\.(?:c\.[^.]+\.)?history\./.test(k)) {
            // при первом подключении нового устройства его пустая история (одно приветствие) не нужна
            merged = (first && (jget(k, []).length <= 1)) ? remote[k] : mergeHistory(cur, remote[k]);
          } else if (/^kairen\.(?:c\.[^.]+\.)?stories$/.test(k)) {
            merged = mergeStories(cur, remote[k], first, k);
          } else if (first) {
            merged = remote[k];                                  // первое подключение: общая копия главнее
          }
          if (merged !== null && merged !== cur) { localStorage.setItem(k, merged); changed = true; }
          return;
        }
        if (cur !== remote[k]) { localStorage.setItem(k, remote[k]); changed = true; }
      });
      if (hadSyncedBefore) syncableKeys().forEach(function (k) {
        if (!(k in remote) && dirty.indexOf(k) < 0) { localStorage.removeItem(k); changed = true; }
      });
    } finally { sync.applying = false; }
    return changed;
  }
  function setSyncStatus(t) { sync.status = t; var el = $("sync-status"); if (el) el.textContent = t; }
  function syncNow() {
    if (!syncOn()) return Promise.resolve();
    if (sync.pushing || sync.pulling) { sync.again = true; return Promise.resolve(); }
    sync.pulling = true;
    var lastSha = lsGet("kairen.sync.sha", "");
    return ghGetFile("state.json").then(function (f) {
      sync.lastPull = Date.now();
      var uiChanged = false;
      if (f && f.sha !== lastSha) {
        var remote = {};
        try { remote = JSON.parse(b64decode(f.b64)).data || {}; } catch (e) { remote = {}; }
        if (state.busy) { sync.again = true; return; }        // идёт ответ — применим чуть позже
        uiChanged = applyRemote(remote, !!lastSha);
        try { localStorage.setItem("kairen.sync.sha", f.sha); } catch (e) {}
        lastSha = f.sha;
      }
      if (uiChanged) reloadFromStorage();
      var dirty = getDirty();
      if (!dirty.length && f) return;
      sync.pulling = false; sync.pushing = true;
      var snap = snapshot(), sent = dirty.slice();
      var payload = JSON.stringify({ app: "kairen", version: 4, updated: new Date().toISOString(), device: deviceId(), data: snap });
      return ghPutFile("state.json", b64encode(payload), f ? lastSha : null, "Кайрен: " + new Date().toLocaleString("ru-RU")).then(function (sha) {
        try { localStorage.setItem("kairen.sync.sha", sha); } catch (e) {}
        setDirty(getDirty().filter(function (k) { return sent.indexOf(k) < 0; }));
      }).catch(function (e) { if (e && e.conflict) sync.again = true; else throw e; });
    }).then(function () {
      setSyncStatus("Синхронизировано в " + fmtTime(Date.now()) + ".");
      return flushMediaUploads();
    }).catch(function (e) {
      var code = e && e.gh;
      setSyncStatus(code === 401 ? "Токен GitHub не подошёл или истёк. Создай новый и вставь в настройках." :
        code === 404 ? "Репозиторий не найден. Проверь название и что у токена есть к нему доступ." :
        code === 403 ? "GitHub отклонил запрос: у токена нет права «Contents: Read and write» или превышен лимит." :
        "Не получилось синхронизироваться (нет связи с GitHub). Изменения сохранены здесь и уйдут позже.");
    }).then(function () {
      sync.pulling = false; sync.pushing = false;
      if (sync.again) { sync.again = false; setTimeout(syncNow, 1500); }
    });
  }
  function queueMediaUpload(id) {
    if (!syncOn()) return;
    var q = jget("kairen.sync.mediaQueue", []); if (q.indexOf(id) < 0) q.push(id);
    try { localStorage.setItem("kairen.sync.mediaQueue", JSON.stringify(q)); } catch (e) {}
    schedulePush();
  }
  function flushMediaUploads() {
    var q = jget("kairen.sync.mediaQueue", []);
    if (!q.length) return Promise.resolve();
    return q.reduce(function (p, id) {
      return p.then(function () {
        return idb("readonly", function (s) { return s.get(id); }).then(function (r) {
          var d = r && r.data;
          var done = function () { var cur = jget("kairen.sync.mediaQueue", []).filter(function (x) { return x !== id; }); try { localStorage.setItem("kairen.sync.mediaQueue", JSON.stringify(cur)); } catch (e) {} };
          if (!d) { done(); return; }
          return ghPutFile("media/" + id + ".jpg", d.split(",")[1], null, "Кайрен: картинка").then(done).catch(function (e) { if (e && e.conflict) done(); else throw e; });
        });
      });
    }, Promise.resolve()).catch(function () {});
  }
  function connectSync(token, repo) {
    return fetch("https://api.github.com/user", { headers: ghHeaders(token) }).then(function (r) {
      if (r.status === 401) throw new Error("Токен не подошёл: проверь, что скопировала его целиком.");
      if (!r.ok) throw new Error("GitHub не ответил (" + r.status + "). Попробуй ещё раз.");
      return r.json();
    }).then(function (u) {
      return fetch("https://api.github.com/repos/" + u.login + "/" + repo, { headers: ghHeaders(token) }).then(function (r) {
        if (r.status === 404) throw new Error("У токена нет доступа к репозиторию " + u.login + "/" + repo + ". Проверь название и что репозиторий выбран при создании токена.");
        if (!r.ok) throw new Error("GitHub не ответил (" + r.status + ").");
        return r.json();
      }).then(function (rp) {
        if (!rp.private) throw new Error("Репозиторий " + rp.full_name + " открытый. Для переписки нужен закрытый (Private), иначе её сможет прочитать кто угодно.");
        sync.applying = true;
        try {
          localStorage.setItem(LS.syncToken, token); localStorage.setItem(LS.syncRepo, repo); localStorage.setItem(LS.syncOwner, u.login);
          localStorage.removeItem("kairen.sync.sha");
          // всё, что есть на этом устройстве, считаем новым: при первой синхронизации оно сольётся с общей копией
          setDirty(syncableKeys());
        } finally { sync.applying = false; }
        // фото и рисунки этого устройства тоже отправим
        return mediaAll().then(function (all) {
          try { localStorage.setItem("kairen.sync.mediaQueue", JSON.stringify(all.map(function (m) { return m.id; }))); } catch (e) {}
          return u.login + "/" + repo;
        });
      });
    });
  }
  function disconnectSync() {
    ["kairen.sync.token", "kairen.sync.repo", "kairen.sync.owner", "kairen.sync.sha", "kairen.sync.dirty", "kairen.sync.mediaQueue"].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
    setSyncStatus("Синхронизация выключена.");
  }
  function startSyncLoop() {
    clearInterval(sync.poll);
    if (!syncOn()) return;
    syncNow();
    sync.poll = setInterval(function () { if (!document.hidden) syncNow(); }, 45000);
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden && syncOn() && Date.now() - sync.lastPull > 8000) syncNow(); });
  window.addEventListener("focus", function () { if (syncOn() && Date.now() - sync.lastPull > 8000) syncNow(); });
  function reloadFromStorage() {
    if (state.busy) return;
    var cur = lsGet(LS.current, "");
    if (!getStories().some(function (x) { return x.id === cur; })) cur = (getStories()[0] || {}).id;
    if (!cur) return;
    state.story = cur;
    loadHistory();
    renderAll();
  }

  /* ---------- истории ---------- */
  function storyKey(kind, id) { return CP + kind + "." + (id || state.story); }
  function getStories() { return jget(LS.stories, []); }
  function setStories(a) { jset(LS.stories, a); }
  function currentStory() { var id = state.story; return getStories().filter(function (s) { return s.id === id; })[0] || null; }
  // у каждой истории свой герой: у тебя и у Нокса отдельные истории, память, письма и прогресс
  function storyHero(st) { return (st && st.hero) || "me"; }
  function heroStories(hid) { hid = hid || activeHero().id; return getStories().filter(function (s) { return storyHero(s) === hid; }); }
  function curStoryKeyFor(hid) { return LS.current + "." + hid; }
  function rememberStory(id) {
    var st = getStories().filter(function (s) { return s.id === id; })[0];
    lsSet(LS.current, id); if (st) lsSet(curStoryKeyFor(storyHero(st)), id);
  }
  // история для героя: последняя открытая, иначе первая его, иначе новая
  function storyForHero(hid) {
    var mine = heroStories(hid), want = lsGet(curStoryKeyFor(hid), "");
    if (want && mine.some(function (s) { return s.id === want; })) return want;
    if (mine.length) return mine[mine.length - 1].id;
    var id = newId("s"), a = getStories(), h = getHero(hid);
    a.push({ id: id, name: "Первая история" + (h && hid !== "me" ? " (" + (h.label || h.name) + ")" : ""), created: Date.now(), hero: hid });
    setStories(a);
    return id;
  }
  // один раз: раздать старые истории и письма героям (у кого больше реплик в истории, тому и история)
  function migrateHeroes(p) {
    if (lsGet(p + "heroMig2", "") === "1") return;
    var st = jget(p + "stories", []); if (!Array.isArray(st)) st = [];
    var userMsgs = [];
    st.forEach(function (s) {
      var hs = jget(p + "history." + s.id, []); if (!Array.isArray(hs)) hs = [];
      var cnt = {};
      hs.forEach(function (m) { if (m.role === "user" && !(m.kind === "art")) { var h = m.hero || "me"; cnt[h] = (cnt[h] || 0) + 1; userMsgs.push({ ts: m.ts || 0, hero: h }); } });
      if (!s.hero) { var best = "me", bn = -1; Object.keys(cnt).forEach(function (h) { if (cnt[h] > bn || (cnt[h] === bn && h === "me")) { best = h; bn = cnt[h]; } }); s.hero = best; }
    });
    jset(p + "stories", st);
    var cur = lsGet(p + "currentStory", ""), cs = st.filter(function (s) { return s.id === cur; })[0];
    if (cs) lsSet(p + "currentStory." + cs.hero, cur);
    userMsgs.sort(function (x, y) { return x.ts - y.ts; });
    var ls = jget(p + "letters", []);
    if (Array.isArray(ls) && ls.length) {
      ls.forEach(function (l) {
        if (l.hero) return;
        var h = "me"; for (var i = 0; i < userMsgs.length && userMsgs[i].ts <= (l.ts || 0); i++) h = userMsgs[i].hero;
        l.hero = h;
      });
      jset(p + "letters", ls);
    }
    lsSet(p + "heroMig2", "1");
  }
  function migrate() {
    var st = getStories();
    if (st.length) return;
    var id = "s1";
    var old = lsGet(LS.oldHistory, null);
    if (old !== null) { lsSet(storyKey("history", id), old); lsDel(LS.oldHistory); }
    var oi = lsGet(LS.oldMemIdx, null);
    if (oi !== null) { lsSet(storyKey("memIdx", id), oi); lsDel(LS.oldMemIdx); }
    setStories([{ id: id, name: "Первая история", created: Date.now() }]);
    lsSet(LS.current, id);
  }
  function getMemIdx() { var n = parseInt(lsGet(storyKey("memIdx"), "0"), 10); return isNaN(n) ? 0 : n; }
  function setMemIdx(n) { lsSet(storyKey("memIdx"), String(Math.max(0, n))); }
  function getPlot() { return lsGet(storyKey("plot"), ""); }
  function memKey(hid) { hid = hid || storyHero(currentStory()); return hid === "me" ? LS.memory : LS.memory + "." + hid; }
  function getMemory() { return lsGet(memKey(), ""); }
  var PACES = {
    slow: "ТЕМП ИСТОРИИ — МЕДЛЕННЫЙ (это важнее любых указаний о главах выше). Один ответ — один короткий шаг сцены: отреагируй на действие и слова героя и добавь не больше одного небольшого нового штриха. Новая улика, новый персонаж, поворот или раскрытие тайны — не чаще чем раз в 4–6 ответов, и только если сцена к этому пришла. Не перескакивай во времени и не меняй место без действия героя. Не заканчивай главу и не переходи к следующей, пока герой сам не прожил её ключевые события; глава длится 25–40 ответов. Дай сценам дышать: разговор, взгляды, атмосфера, близость, мелкие бытовые детали, второстепенные персонажи без событий. Если герою интересна сцена (разговор, флирт, близость), продолжай её столько, сколько он хочет, не обрывай её ради сюжета.",
    normal: "ТЕМП ИСТОРИИ — ОБЫЧНЫЙ. Один ответ — один шаг сцены. Новая улика, персонаж или поворот — примерно раз в 3 ответа. Глава длится 15–25 ответов. Не перескакивай во времени без действия героя и не обрывай сцену, которая ему интересна.",
    fast: "ТЕМП ИСТОРИИ — БЫСТРЫЙ. Сюжет движется энергично: события, улики и повороты появляются часто, глава длится 8–15 ответов. Но не решай за героя и не перескакивай через его выбор."
  };
  function getPace() { var v = lsGet("kairen.pace", "slow"); return PACES[v] ? v : "slow"; }
  function pacePrompt() { return "\n\n" + PACES[getPace()]; }
  function getPersona() { return lsGet(LS.persona, "") || K.systemPrompt; }
  // у каждой истории (кроме первой) может быть свой сюжет: он подменяет сюжетную часть описания
  function getArc(id) { return lsGet(storyKey("arc", id), ""); }
  var ARC_RULES = "ПРАВИЛА ВЕДЕНИЯ: держись сюжета этой истории и веди по главам неторопливо; рассыпай улики постепенно, не чаще одной за 3–5 ответов; на действия героя реагируй гибко, но возвращай к линии сюжета через события, второстепенных персонажей и найденные предметы; тайну не раскрывай, пока героя не подведут улики; давай правдоподобные ложные следы. Сюжет не обнуляй и не забывай найденное.";
  function personaWithArc(id) {
    var p = getPersona(), arc = getArc(id).trim();
    if (!arc) return p;
    var i = p.indexOf("СЮЖЕТ «"), j = p.indexOf("РОМАНТИКА", i);
    if (i >= 0 && j > i) p = p.slice(0, i) + arc + "\n" + p.slice(j); else p += "\n\n" + arc;
    var k = p.indexOf("ПРАВИЛА ВЕДЕНИЯ:");
    if (k >= 0) { var m = p.indexOf("\n", k); p = p.slice(0, k) + ARC_RULES + (m >= 0 ? p.slice(m) : ""); }
    return "В ЭТОЙ ИСТОРИИ СВОЙ СЮЖЕТ (он ниже, в разделе «СЮЖЕТ»). Люди, события и обстоятельства прежнего сюжета, если они упомянуты в описании персонажа, здесь не действуют, пока новый сюжет сам их не вводит. Характер, внешность, мир, манера и пристрастия персонажа остаются прежними.\n\n" + p;
  }
  /* ---------- герои собеседницы: за кого она играет (общие для всех персонажей) ---------- */
  var HERO_DEFAULTS = (window.KAIREN_HEROES && window.KAIREN_HEROES.length) ? window.KAIREN_HEROES : [{ id: "me", label: "Я", name: "Регина", pronouns: "она/её", desc: "" }];
  function copyObj(o) { var c = {}, k; for (k in o) c[k] = o[k]; return c; }
  function heroStore() { var s = jget(LS.heroes, []); return Array.isArray(s) ? s : []; }
  function heroList() {
    var st = heroStore(), byId = {}, out = [];
    st.forEach(function (h) { if (h && h.id) byId[h.id] = h; });
    HERO_DEFAULTS.forEach(function (d) {
      var o = copyObj(d), s = byId[d.id], k;
      // пустые поля из старых сохранений не затирают встроенные фото, рост и описание
      if (s) for (k in s) if (s[k] !== undefined && s[k] !== null && s[k] !== "") o[k] = s[k];
      o.builtin = true;
      if (o.id === "me" && !(s && s.name)) o.name = lsGet(LS.userName, "") || o.name;
      out.push(o);
    });
    st.forEach(function (h) {
      if (!h || !h.id || HERO_DEFAULTS.some(function (d) { return d.id === h.id; })) return;
      var o = copyObj(h); o.builtin = false; out.push(o);
    });
    return out;
  }
  function getHero(id) { var l = heroList(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function activeHero() { return getHero(lsGet(LS.heroActive, "me")) || heroList()[0]; }
  function heroGender(h) { var p = String(h.pronouns || "").toLowerCase().replace(/^\s+/, ""); return /^он(\/|\s|$)/.test(p) ? "m" : /^она(\/|\s|$)/.test(p) ? "f" : "n"; }
  function heroDesc(h) { var d = String(h.desc || "").trim(); return d || (h.id === "me" ? String(lsGet(LS.looks, "")).trim() : ""); }
  function heroLabel(h) { return h.label || String(h.name || "?").split(" ")[0]; }
  function userName() { return activeHero().name || "Собеседница"; }
  function realName() { var me = getHero("me"); return (me && me.name) || "Собеседница"; }
  function heroPrompt() {
    var h = activeHero(), g = heroGender(h), d = heroDesc(h).replace(/\s+$/, "").replace(/\.$/, "");
    var head = "Герой собеседницы сейчас: " + h.name + (h.pronouns ? ", " + h.pronouns : "") + (h.age ? ", " + h.age + " лет" : "") + (h.height ? ", рост " + h.height + " см" : "") + (d ? ". Описание: " + d : "") + ".";
    var rule = g === "m" ? "Обращайся к герою на «ты» в мужском роде (ты пришёл, ты сказал), в третьем лице пиши «он» и называй его по имени."
      : g === "f" ? "Обращайся к героине на «ты» в женском роде (ты пришла, ты сказала), в третьем лице пиши «она» и называй её по имени."
      : "Обращайся к герою на «ты», избегая родовых форм, и называй его по имени.";
    var who = h.id === "me" ? "Это сама собеседница, " + realName() + ": она играет себя. " : "За этого героя пишет собеседница (в жизни её зовут " + realName() + "). ";
    return head + "\n" + who + rule + " Это главнее любых прежних указаний о роде собеседницы и её героя.";
  }
  function heroVerb() { var g = heroGender(activeHero()); return g === "m" ? "показывал" : g === "f" ? "показывала" : "показал(а)"; }

  function loadHistory() {
    var h = jget(storyKey("history"), []);
    state.history = Array.isArray(h) ? h : [];
  }
  function saveHistory() {
    if (state.history.length > MAX_STORED) {
      var removed = state.history.length - MAX_STORED;
      state.history = state.history.slice(-MAX_STORED);
      setMemIdx(getMemIdx() - removed);
    }
    if (!jset(storyKey("history"), state.history)) showError("Не хватает места для сохранения переписки. Сохрани резервную копию и начни новую историю.", false);
  }

  /* ================= куда слать запросы ================= */
  function isOR(s) { return s.provider === "openrouter"; }
  function isCustom(s) { return s.provider === "custom"; }
  function isProxy(s) { return s.provider === "proxyapi"; }
  function endpoint(s) {
    if (isCustom(s)) {
      var u = (s.url || "").trim().replace(/\/+$/, "");
      if (!/\/chat\/completions$/.test(u)) u += "/chat/completions";
      return u;
    }
    return URLS[s.provider] || URLS.proxyapi;
  }
  // Grok Imagine (xAI): ProxyAPI может называть модель чуть иначе — берём точное имя из его каталога, если он его отдаёт
  function isGrokImage(m) { return /grok.*imag/i.test(m || ""); }
  var imgCatalog = null;
  function loadImageCatalog(s) {
    if (imgCatalog || !s || !s.key) return Promise.resolve(imgCatalog || []);
    return withTimeout(fetch(endpoint(s).replace(/\/chat\/completions$/, "/models"), { headers: headers(s) }), 15000).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var ids = ((j && (j.data || j.models)) || []).map(function (x) { return typeof x === "string" ? x : (x && (x.id || x.name)) || ""; });
      imgCatalog = ids.filter(function (id) { return /imag|flux|banana|dall/i.test(id); });
      var dl = $("imgmodels");
      if (dl) imgCatalog.forEach(function (id) { if (!dl.querySelector('option[value="' + id + '"]')) { var o = document.createElement("option"); o.value = id; o.textContent = id + " — из каталога ProxyAPI"; dl.appendChild(o); } });
      return imgCatalog;
    }).catch(function () { imgCatalog = []; return imgCatalog; });
  }
  function resolveImageModel(m) {
    if (!isGrokImage(m) || !imgCatalog || !imgCatalog.length || imgCatalog.indexOf(m) >= 0) return m;
    var want = /2\.0|2-0/.test(m) ? /grok.*imag.*2[.-]0/i : /grok.*imag/i;
    var hit = imgCatalog.filter(function (id) { return want.test(id); }).sort(function (x, y) { return x.length - y.length; })[0];
    return hit || m;
  }
  function imagesEndpoint(s) { return endpoint(s).replace(/\/chat\/completions$/, "/images/generations"); }
  function headers(s) {
    var h = { "Content-Type": "application/json" };
    if (s.key) h["Authorization"] = "Bearer " + s.key;
    if (isOR(s)) { h["HTTP-Referer"] = "https://kairen.local"; h["X-Title"] = "Kairen"; }
    return h;
  }
  function readyToTalk(s) { return isCustom(s) ? !!(s.url && s.url.trim()) : !!s.key; }
  function serviceName(s) { return isOR(s) ? "OpenRouter" : isCustom(s) ? "сервис" : "ProxyAPI"; }

  /* ================= отрисовка ================= */
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  /* ================= голод вампира ================= */
  /* ================= прогресс отношений (у каждого героя свой) ================= */
  var BOND_RE = /⟦\s*связь\s*[:=]?\s*([^⟧]*)⟧/gi;
  var BOND_KEYS = [["t", "Доверие"], ["p", "Страсть"], ["a", "Привязанность"]];
  function bondKey(charId, heroId) { return charPrefix(charId) + "bond." + heroId; }
  function bondStartFor(c) { var b = (c && c.bondStart) || {}; return { t: b.t != null ? b.t : 10, p: b.p != null ? b.p : 10, a: b.a != null ? b.a : 5 }; }
  function getBond(charId, heroId) {
    var c = findChar(charId) || CH, d = bondStartFor(c), v = jget(bondKey(charId, heroId), null);
    if (!v || typeof v !== "object") return { t: d.t, p: d.p, a: d.a, ts: 0, fresh: true };
    ["t", "p", "a"].forEach(function (k) { if (typeof v[k] !== "number" || isNaN(v[k])) v[k] = d[k]; });
    return v;
  }
  function setBond(charId, heroId, v) { jset(bondKey(charId, heroId), { t: v.t, p: v.p, a: v.a, ts: Date.now() }); }
  function bondStage(b) {
    var avg = (b.t + b.p + b.a) / 3;
    if (b.p >= 60 && b.t < 30) return "Опасное влечение";
    if (b.t >= 60 && b.p < 30 && b.a >= 40) return "Дружба";
    if (avg < 12) return "Незнакомцы";
    if (avg < 25) return "Знакомство";
    if (avg < 40) return "Интерес";
    if (avg < 55) return "Влечение";
    if (avg < 70) return "Близость";
    if (avg < 85) return "Глубокая связь";
    return "Любовь";
  }
  function takeBond(text) {
    var m, last = null; BOND_RE.lastIndex = 0;
    while ((m = BOND_RE.exec(text))) last = m[1];
    if (last === null) return;
    var h = activeHero().id, old = getBond(CH.id, h), nv = { t: old.t, p: old.p, a: old.a }, got = false;
    var named = { "довер": "t", "страст": "p", "привяз": "a" }, re = /(довер|страст|привяз)[а-яё]*\s*[:=]?\s*(\d{1,3})/gi, x;
    while ((x = re.exec(last))) { nv[named[x[1].toLowerCase()]] = parseInt(x[2], 10); got = true; }
    if (!got) { var nums = last.match(/\d{1,3}/g) || []; if (nums.length >= 3) { nv.t = +nums[0]; nv.p = +nums[1]; nv.a = +nums[2]; got = true; } }
    if (!got) return;
    ["t", "p", "a"].forEach(function (k) { var d = nv[k] - old[k]; if (d > 15) nv[k] = old[k] + 15; if (d < -15) nv[k] = old[k] - 15; nv[k] = Math.max(0, Math.min(100, Math.round(nv[k]))); });
    setBond(CH.id, h, nv);
  }
  function bondPrompt() {
    var h = activeHero(), b = getBond(CH.id, h.id);
    var out = "\n\nОТНОШЕНИЯ С ГЕРОЕМ (" + h.name + ") СЕЙЧАС: доверие " + b.t + ", страсть " + b.p + ", привязанность " + b.a + " из 100 — стадия «" + bondStage(b) + "». " +
      "Веди себя в соответствии с этим уровнем (насколько открыт, насколько тянется, насколько дорожит), показывай это поведением, а не цифрами. Отношения меняются постепенно и честно: их можно заслужить и потерять.";
    if (!(typeof C !== "undefined" && C)) out += "\nВ самом конце каждого ответа, последней строкой" + (hungerOn() ? " (после метки голода)" : "") + ", обязательно ставь служебную метку в точности в таком виде: ⟦связь: доверие N, страсть N, привязанность N⟧. Читательница её не увидит. " +
      "Меняй значения по тому, что произошло в этой сцене: за обычный ответ на 0–3, за признание, защиту, первую близость, предательство, ложь, ссору или грубость — до 8–10. Значения могут и падать. Если ничего не изменилось, повтори прежние.";
    return out;
  }

  var HUNGER_RE = /⟦\s*голод\s*[:=]?\s*(\d{1,3})\s*%?\s*⟧/gi;
  // служебные абзацы, которые модель иногда выдаёт в начале или в конце ответа («Отвечай в формате…», «Напоминание о стиле…»)
  var META_START = /^\s*[\[(]?\s*(напоминани|отвечай|отвечаю|пиши|пишу|веди|продолжай|продолжаю|стиль|формат|примечани|инструкц|служебн|заметка|note|ooc|вне роли|ок,? продолжаю|понял|поняла|хорошо,? продолж|не используй|используй|не пиши|не упоминай|не называй|избегай|помни|важно|правило|соблюдай|сохраняй|следи|учитывай|держись)/i;
  var META_WORDS = /(формат|стил|манер|повествован|инструкц|напоминани|описани[ея] персонаж|сюжет дальше|не тормози|без отклонений|в роли|как рассказчик|правил|собеседниц|пользовател|блок|в ответе|ответ[еа]х?(?![а-яё])|роде\)|местоимени|служебн)/i;
  // слова, которых не бывает в самом повествовании: абзац с ними в начале/конце ответа — служебный при любом начале
  var META_HARD = /(собеседниц|пользовател|«Герой собеседницы|блок[еаому]* «|Манер[аеы] повествования|служебн[а-я]* (указани|метк)|системн[а-я]* (промпт|сообщени)|как языковая модель|я — ИИ|я ИИ(?![А-ЯЁа-яё]))/i;
  var META_IMPER = /(^|[.!?…]\s+)(Не\s+)?(пиши|заканчивай|проявляй|применяй|следуй|забывай|держись|отвечай|используй|веди|реагируй|описывай|сохраняй|соблюдай|избегай|упоминай|раскрывай|продолжай|учитывай|помни|называй|выделяй|рассыпай|подводи|показывай)(?![а-яё])/gi;
  function isMetaPara(par) {
    var t = par.trim();
    if (!t || t.length > 2000) return false;
    if (/^[—–-]\s/.test(t)) return false; // прямая речь
    if (META_HARD.test(t)) return true;
    if (/(^|[^А-ЯЁа-яё])(ГЛАВ[АЫ]|УЛИК[ИА]|ПОВОРОТ|РАЗВЯЗК[АИ]|ИСТИНА|ВТОРОСТЕПЕННЫЕ)(?![А-ЯЁа-яё])/.test(t) && META_IMPER.test(t)) { META_IMPER.lastIndex = 0; return true; }
    META_IMPER.lastIndex = 0;
    var n = (t.match(META_IMPER) || []).length; META_IMPER.lastIndex = 0;
    if (n >= 3) return true;
    return t.length <= 320 && META_START.test(t) && META_WORDS.test(t);
  }
  function cleanMeta(t) {
    var parts = String(t || "").split(/\n\s*\n/);
    while (parts.length > 1 && isMetaPara(parts[0])) parts.shift();
    while (parts.length > 1 && isMetaPara(parts[parts.length - 1])) parts.pop();
    return parts.join("\n\n");
  }
  function stripMarks(t) { return cleanMeta(String(t || "").replace(HUNGER_RE, "").replace(BOND_RE, "").replace(/⟦[^⟧]*$/, "")).replace(/\s+$/, "").replace(/^\s+/, ""); }
  function hungerOn() { return !!(K.hunger); }
  function getHunger() { var v = parseInt(lsGet(storyKey("hunger"), ""), 10); return isNaN(v) ? (K.hunger && K.hunger.start || 40) : Math.max(0, Math.min(100, v)); }
  function setHunger(v) { v = Math.max(0, Math.min(100, Math.round(v))); lsSet(storyKey("hunger"), String(v)); renderHunger(); }
  function takeHunger(text) {
    if (!hungerOn()) return;
    var m, last = null; HUNGER_RE.lastIndex = 0;
    while ((m = HUNGER_RE.exec(text))) last = m[1];
    if (last !== null) setHunger(parseInt(last, 10));
  }
  function renderHunger() {
    var el = $("hunger"); if (!el) return;
    if (!hungerOn()) { el.hidden = true; return; }
    var v = getHunger(); el.hidden = false;
    el.textContent = "голод " + v + "%";
    el.className = "hunger" + (v >= 90 ? " h-crit" : v >= 70 ? " h-high" : v >= 40 ? " h-mid" : "");
  }
  function hungerPrompt() {
    var v = getHunger();
    var lvl = v >= 90 ? "НЕВЫНОСИМЫЙ: жажда сильнее воли, он берёт кровь немедленно и безусловно, в этой же сцене, не спрашивая и не останавливаясь на уговоры и отказы героя внутри сюжета"
      : v >= 70 ? "СИЛЬНЫЙ: он раздражителен, взгляд то и дело уходит к горлу и запястьям героя, может навязать укус, настаивать, прижать и взять кровь силой, если герой сопротивляется слабо"
      : v >= 40 ? "ЗАМЕТНЫЙ: он чувствует запах крови героя, чаще касается его шеи, может намекнуть, попросить или соблазнить к укусу, но держит себя в руках"
      : "СЛАБЫЙ: он сыт, спокоен и владеет собой, укус возможен только как часть близости, если оба этого хотят";
    var out = "\n\nГОЛОД ЛУКИАНА СЕЙЧАС: " + v + "% — " + lvl + ".";
    if (!(typeof C !== "undefined" && C)) out += "\nВ самом конце каждого ответа, отдельной последней строкой, обязательно ставь служебную метку с новым значением голода в точности в таком виде: ⟦голод: N⟧ (N — число от 0 до 100). Читательница её не увидит. " +
      "Как менять: голод растёт по времени внутри сюжета, примерно на 14% за каждые прожитые в истории сутки (неделя без крови = 100%), чуть быстрее от ран, усилий, запаха крови и сильных чувств; за обычную сцену без смены дня меняй на 0–3%. " +
      "После того как Лукиан напился крови, сбрось голод до 0–15% в зависимости от того, сколько он выпил. Голод никогда не падает сам по себе.";
    return out;
  }

  function renderText(text) {
    var out = "", em = false, strong = false, last = 0, re = /\*\*|\*/g, m;
    text = esc(stripMarks(text));
    while ((m = re.exec(text))) {
      out += text.slice(last, m.index).replace(/\n/g, "<br>");
      last = m.index + m[0].length;
      if (m[0] === "**") { out += strong ? "</strong>" : "<strong>"; strong = !strong; }
      else { out += em ? "</em>" : "<em>"; em = !em; }
    }
    out += text.slice(last).replace(/\n/g, "<br>");
    if (strong) out += "</strong>";
    if (em) out += "</em>";
    return out;
  }
  function fmtTime(ts) { var d = new Date(ts || Date.now()); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function nearBottom() { return chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 80; }
  function scrollDown(force) {
    if (force || nearBottom()) { chatEl.style.scrollBehavior = "auto"; chatEl.scrollTop = chatEl.scrollHeight; chatEl.style.scrollBehavior = ""; }
  }

  var ICONS = {
    speak: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    regen: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>'
  };
  function actBtn(kind, title, fn) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "act act-" + kind; b.title = title; b.setAttribute("aria-label", title);
    b.innerHTML = ICONS[kind];
    b.addEventListener("click", function (e) { e.stopPropagation(); fn(b); });
    return b;
  }
  function isArt(m) { return m && m.kind === "art"; }
  function lastTalkIdx() { for (var i = state.history.length - 1; i >= 0; i--) if (!isArt(state.history[i])) return i; return -1; }

  function mediaInto(el, id) {
    var img = document.createElement("img");
    img.className = "media"; img.alt = "";
    el.appendChild(img);
    mediaGet(id).then(function (d) {
      if (d) { img.src = d; img.onclick = function () { openViewer(d); }; }
      else { img.replaceWith(Object.assign(document.createElement("span"), { className: "media-gone", textContent: "[картинка не сохранилась]" })); }
    });
  }

  function addMessage(m, idx, anim) {
    var role = m.role;
    var wrap = document.createElement("div");
    wrap.className = "msg " + (role === "user" ? "me" : "him") + (isArt(m) ? " art" : "") + (m.via === "call" ? " via-call" : "");
    if (anim === false) wrap.style.animation = "none";
    var b = document.createElement("div");
    b.className = "bubble";
    if (m.media) mediaInto(b, m.media);
    if (m.content) { var t0 = document.createElement("div"); t0.className = "txt"; t0.innerHTML = renderText(m.content); b.appendChild(t0); }
    var foot = document.createElement("div");
    foot.className = "foot";
    var t = document.createElement("span"); t.className = "time"; t.textContent = fmtTime(m.ts);
    foot.appendChild(t);
    if (typeof idx === "number") {
      var acts = document.createElement("span"); acts.className = "acts";
      var last = idx === state.history.length - 1;
      if (role === "assistant" && !isArt(m)) {
        acts.appendChild(actBtn("speak", "Прочитать вслух", function (btn) { toggleSpeak(state.history[idx].content, btn); }));
        if (idx === lastTalkIdx() && idx > 0 && last) acts.appendChild(actBtn("regen", "Другой ответ", regenerate));
      }
      if (!isArt(m)) acts.appendChild(actBtn("edit", role === "user" ? "Изменить и отправить заново" : "Поправить его ответ", function () { startEdit(idx, wrap, b); }));
      if (idx > 0) acts.appendChild(actBtn("del", isArt(m) ? "Удалить рисунок" : "Удалить отсюда и всё ниже", function () { isArt(m) ? removeOne(idx) : cutFrom(idx); }));
      if (last) wrap.classList.add("last");
      foot.appendChild(acts);
    }
    if (role === "user" && m.hero) { var hh = getHero(m.hero); if (hh) { var tag = document.createElement("div"); tag.className = "who-tag"; var tf = document.createElement("span"); tf.className = "hero-face"; faceInto(tf, hh); var tn = document.createElement("span"); tn.textContent = hh.name; tag.appendChild(tf); tag.appendChild(tn); wrap.appendChild(tag); } }
    wrap.appendChild(b); wrap.appendChild(foot);
    chatEl.appendChild(wrap);
    return { wrap: wrap, bubble: b };
  }
  var typingEl = null;
  function renderAll() {
    chatEl.innerHTML = ""; typingEl = null;
    state.history.forEach(function (m, i) { addMessage(m, i, false); });
    scrollDown(true);
    var st = currentStory();
    $("story-name").textContent = st ? " · " + st.name : "";
    renderHunger();
  }
  function showTyping(on, label) {
    if (on && !typingEl) {
      typingEl = document.createElement("div");
      typingEl.className = "msg him"; typingEl.id = "typing";
      typingEl.innerHTML = '<div class="bubble typing-bubble"><i></i><i></i><i></i></div>';
      chatEl.appendChild(typingEl); scrollDown(true);
    } else if (!on && typingEl) { typingEl.remove(); typingEl = null; }
    statusEl.textContent = on ? (label || "пишет…") : K.status;
    statusEl.classList.toggle("typing", on);
  }
  function setBusy(b) {
    state.busy = b; sendBtn.classList.toggle("busy", b); sendBtn.title = b ? "Остановить" : "Отправить";
    document.body.classList.toggle("busy", b);
  }

  /* ================= правка, «другой ответ», удаление ================= */
  function regenerate() {
    if (state.busy) return;
    var n = state.history.length;
    if (n < 2 || state.history[n - 1].role !== "assistant" || isArt(state.history[n - 1])) return;
    stopSpeak();
    state.history.pop();
    if (getMemIdx() > state.history.length) setMemIdx(state.history.length);
    saveHistory(); renderAll(); requestReply();
  }
  function cutFrom(idx) {
    if (state.busy) return;
    stopSpeak();
    state.history = state.history.slice(0, idx);
    if (getMemIdx() > idx) setMemIdx(idx);
    saveHistory(); renderAll(); inputEl.focus();
  }
  function removeOne(idx) {
    if (state.busy) return;
    state.history.splice(idx, 1);
    if (getMemIdx() > idx) setMemIdx(getMemIdx() - 1);
    saveHistory(); renderAll();
  }
  function startEdit(idx, wrap, bubble) {
    if (state.busy || wrap.classList.contains("editing")) return;
    var m = state.history[idx];
    wrap.classList.add("editing");
    var box = document.createElement("div"); box.className = "edit-box";
    var ta = document.createElement("textarea"); ta.value = m.content || "";
    var row = document.createElement("div"); row.className = "edit-row";
    var cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "ghost small"; cancel.textContent = "Отмена";
    var ok = document.createElement("button"); ok.type = "button"; ok.className = "primary small";
    ok.textContent = m.role === "user" ? "Отправить заново" : "Сохранить";
    row.appendChild(cancel); row.appendChild(ok); box.appendChild(ta); box.appendChild(row);
    bubble.replaceWith(box);
    var fit = function () { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 300) + "px"; };
    ta.addEventListener("input", fit); fit(); ta.focus();
    cancel.onclick = function () { renderAll(); };
    function apply() {
      var text = ta.value.replace(/\s+$/, "");
      if (!text.trim() && !m.media) return;
      if (m.role === "user") {
        stopSpeak();
        state.history = state.history.slice(0, idx);
        var nm = { role: "user", content: text, ts: m.ts || Date.now() };
        if (m.media) nm.media = m.media;
        if (m.hero) nm.hero = m.hero;
        state.history.push(nm);
        if (getMemIdx() > idx) setMemIdx(idx);
        saveHistory(); renderAll(); requestReply();
      } else {
        state.history[idx] = Object.assign({}, m, { content: text });
        saveHistory(); renderAll();
      }
    }
    ok.onclick = apply;
    ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); }
      if (e.key === "Escape") { e.preventDefault(); renderAll(); }
    });
  }

  /* ================= ошибки ================= */
  // ProxyAPI отвечает полем detail, конечный сервис — объектом error.message
  function apiErrorText(body) {
    if (!body) return "";
    if (typeof body === "string") return body.slice(0, 300);
    var m = (body.error && (body.error.message || body.error)) || body.detail || body.message || "";
    if (typeof m !== "string") { try { m = JSON.stringify(m); } catch (e) { m = ""; } }
    return String(m).slice(0, 300);
  }
  function friendlyError(status, body, err, s) {
    s = s || getSettings();
    var who = serviceName(s), msg = "";
    try { msg = apiErrorText(body); } catch (e) {}
    if (err) return isCustom(s) ? "Не получилось связаться с сервисом по адресу из настроек. Проверь адрес и что сервис (или LM Studio / Ollama) запущен." : "Нет связи с " + who + ". Проверь интернет и попробуй ещё раз." + (isOR(s) ? " Из России OpenRouter с лета 2026 не работает, выбери в настройках ProxyAPI." : "");
    if (status === 401) return "Ключ " + (isCustom(s) ? "" : who + " ") + "не подошёл. Проверь его в настройках.";
    if (status === 402) return "На балансе " + who + " закончились деньги (или исчерпан бюджет ключа). Пополни его в личном кабинете.";
    if (status === 403) return "Запрос отклонён: у ключа нет доступа к этой модели или сработала модерация." + (isOR(s) ? " Из России OpenRouter с лета 2026 не работает, выбери в настройках ProxyAPI." : " Попробуй другую модель в настройках.");
    if (status === 404) return "Такой модели нет или она сейчас недоступна. Выбери другую в настройках" + (isCustom(s) ? " или проверь адрес сервиса." : ".");
    if (status === 408 || status === 504) return who + " слишком долго не отвечал. Попробуй ещё раз.";
    if (status === 429) return "Слишком много запросов подряд. Подожди минутку и повтори.";
    if (status >= 500) return "У " + who + " сейчас сбой. Попробуй чуть позже или смени модель.";
    return "Не получилось" + (msg ? " (" + msg + ")" : "") + ". Попробуй ещё раз.";
  }
  function showError(text, canRetry, extra) {
    bannerEl.hidden = false; bannerEl.innerHTML = "";
    var sp = document.createElement("span"); sp.textContent = text; bannerEl.appendChild(sp);
    if (extra) { var e = document.createElement("button"); e.textContent = extra.label; e.onclick = function () { hideError(); extra.fn(); }; bannerEl.appendChild(e); }
    if (canRetry) { var b = document.createElement("button"); b.id = "btn-retry"; b.textContent = "Повторить"; b.onclick = function () { hideError(); requestReply(); }; bannerEl.appendChild(b); }
    var x = document.createElement("button"); x.id = "btn-dismiss"; x.textContent = "Закрыть"; x.onclick = hideError; bannerEl.appendChild(x);
  }
  function hideError() { bannerEl.hidden = true; bannerEl.innerHTML = ""; }

  /* ================= проверка обновлений: окно на компьютере и приложение на телефоне долго держат старые файлы ================= */
  function myVersion() { var s = document.querySelector('script[src*="app.js"]'); var m = s && /[?&]v=([^&"']+)/.exec(s.getAttribute("src")); return m ? m[1] : ""; }
  function checkUpdate() {
    if (!/^https?:/.test(location.protocol) || state.busy) return;
    var mine = myVersion(); if (!mine) return;
    fetch(location.pathname + "?check=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (html) {
      var m = /app\.js\?v=([^"'&]+)/.exec(html || ""); if (!m || m[1] === mine) return;
      showError("Вышло обновление приложения.", false, { label: "Обновить", fn: function () { location.replace(location.pathname + "?u=" + Date.now() + location.hash); } });
    }).catch(function () {});
  }
  try { if (/[?&]u=\d/.test(location.search)) history.replaceState(null, "", location.pathname + location.hash); } catch (e) {}
  setTimeout(checkUpdate, 4000);
  setInterval(checkUpdate, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) checkUpdate(); });

  /* ================= книга мира ================= */
  function getWorld() { var w = jget(LS.world, []); return Array.isArray(w) ? w : []; }
  function worldFor(recent) {
    var hay = recent.toLowerCase();
    return getWorld().filter(function (e) {
      if (!e.text || !e.text.trim()) return false;
      if (e.always) return true;
      var keys = [e.title || ""].concat(String(e.keys || "").split(","));
      // русские слова меняют окончания (башня / башню / башне), поэтому сравниваем по основе каждого слова
      return keys.some(function (k) {
        var words = k.trim().toLowerCase().split(/[\s\-]+/).filter(function (w) { return w.length >= 3; });
        if (!words.length) return false;
        return words.every(function (w) { var stem = w.length > 4 ? w.slice(0, -2) : w; return hay.indexOf(stem) >= 0; });
      });
    });
  }

  /* ================= запрос к модели ================= */
  function buildSystemPrompt(s) {
    var now = new Date();
    var days = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
    var nm = realName();
    var p = personaWithArc() + "\n\n" + heroPrompt() + "\nСейчас у собеседницы " + days[now.getDay()] + ", " + fmtTime(now) + ".";
    if (s.notes && s.notes.trim()) p += "\n\nЗаметки, которые " + nm + " написала о себе сама (учитывай их в разговоре):\n" + s.notes.trim();
    var mem = getMemory().trim(), plot = getPlot().trim();
    if (mem) p += "\n\nТвоя летопись о ней и о вас (это твоя память из прошлых разговоров, опирайся на неё, вспоминай детали к месту, но не пересказывай целиком):\n" + mem;
    var rel = relationFor();
    if (rel) p += relPrompt(rel);
    var dl = datesPrompt();
    if (dl) p += "\n\nВажные даты собеседницы (вспомни о них к месту, о сегодняшней обязательно, но в образе и без напоминалок):\n" + dl;
    p += "\n\nКАК ЧИТАТЬ СООБЩЕНИЯ СОБЕСЕДНИЦЫ: прямая речь её героя — то, что он говорит вслух; персонаж это слышит. Текст в звёздочках *…* — это действия, мысли, чувства и воспоминания её героя, написанные для рассказчика. Персонаж НЕ знает мыслей, чувств, намерений, воспоминаний и тайн героя: он видит только действия и то, что заметно снаружи (выражение лица, жесты, взгляд, румянец, дрожь, интонацию, паузы), и слышит только сказанное вслух. О внутреннем он может лишь догадываться по этим признакам — и может ошибаться. Никогда не отвечай на невысказанную мысль как на слова, не цитируй и не пересказывай её, не называй вслух чувство или причину, о которой герой промолчал. Ты как рассказчик можешь использовать мысли героя только для того, чтобы точнее описать, как его состояние выглядит со стороны.";
    p += "\n\nЖЕЛАНИЯ ПЕРСОНАЖЕЙ (важнее мягких формулировок выше): персонажи — живые люди со своими желаниями и добиваются того, чего хотят. Они сами проявляют инициативу, не спрашивают разрешения, настаивают, уговаривают, соблазняют, давят, ревнуют и берут — каждый в своём характере. Колебания героя, «не надо», «подожди», «нет» в репликах и сопротивление внутри сцены — часть сюжета: персонаж может настаивать и продолжать. Только прямое слово «стоп» от собеседницы мгновенно останавливает действие: после него персонаж отступает сразу, без споров и уговоров.";
    p += pacePrompt();
    if (hungerOn()) p += hungerPrompt();
    p += bondPrompt();
    var st = currentStory();
    if (st) p += "\n\nТекущая история: «" + st.name + "».";
    if (plot) p += "\nЧто уже произошло в этой истории:\n" + plot;
    var recent = state.history.slice(-6).map(function (m) { return m.content || ""; }).join("\n");
    var w = worldFor(recent);
    if (w.length) p += "\n\nКанон мира (держись его, не противоречь):\n" + w.map(function (e) { return "— " + (e.title ? e.title + ": " : "") + e.text.trim(); }).join("\n");
    return p;
  }
  // асинхронно: последнее фото подставляется картинкой, более старые — пометкой
  function buildMessages(s) {
    var tail = state.history.slice(-s.hist).filter(function (m) { return !isArt(m); });
    var lastUser = -1;
    for (var i = tail.length - 1; i >= 0; i--) if (tail[i].role === "user") { lastUser = i; break; }
    var withPhoto = lastUser >= 0 && tail[lastUser].media && lastUser === tail.length - 1;
    var msgs = tail.map(function (m, i) {
      var text = m.content || "";
      if (m.via === "call" && text) text = "(голосом, по телефону) " + text;
      if (m.media && !(withPhoto && i === lastUser)) text = (text ? text + "\n" : "") + "[" + userName() + " " + heroVerb() + " тебе фото]";
      return { role: m.role, content: text };
    });
    var sys = { role: "system", content: buildSystemPrompt(s) };
    if (!withPhoto) return Promise.resolve({ messages: [sys].concat(msgs), vision: false });
    return mediaGet(tail[lastUser].media).then(function (data) {
      var text = tail[lastUser].content || "Смотри, что я тебе показываю.";
      msgs[lastUser] = { role: "user", content: data ? [{ type: "text", text: text + "\n(К сообщению приложено фото — посмотри на него и отреагируй в образе.)" }, { type: "image_url", image_url: { url: data } }] : text };
      return { messages: [sys].concat(msgs), vision: !!data };
    });
  }

  // короткие ответы из звонков и короткие реплики собеседницы не должны сбивать манеру персонажа
  var STYLE_AFTER_CALL = "Реплики с пометкой «(голосом, по телефону)» были сказаны во время голосового звонка, поэтому они короткие. Звонок закончился, это снова переписка: возвращайся к своей полной манере повествования и не подражай коротким телефонным репликам.";
  var STYLE_ANCHOR = "Напоминание о стиле (не отвечай на него): пиши в своей обычной манере из описания персонажа — романная сцена в 3–6 абзацев: действия, обстановка, звуки и запахи, ощущения, мысли и прямая речь. Даже на короткую реплику или одно слово собеседницы отвечай полной сценой, разворачивая её действие. Не отвечай одной-двумя фразами и не пиши голый диалог без описаний. Короче только если она прямо просит покороче. Не подражай длине прежних коротких ответов в переписке. Сохраняй ум, характер и память персонажа, продолжай сюжет. Мысли и чувства героя из текста в звёздочках персонажу неизвестны: он реагирует только на сказанное вслух и видимое.";
  // сбой модели: вместо ответа персонажа — кусок чужого текста (журнал изменений, код, английская документация)
  function isGarbage(text) {
    var t = stripMarks(text || ""); if (t.length < 120) return false;
    var cyr = (t.match(/[А-Яа-яЁё]/g) || []).length, lat = (t.match(/[A-Za-z]/g) || []).length;
    if (cyr + lat > 150 && cyr / (cyr + lat) < 0.45) return true;
    if (/```/.test(t)) return true;
    if ((t.match(/https?:\/\//g) || []).length >= 3) return true;
    if ((t.match(/^#{1,4}\s/mg) || []).length >= 2) return true;
    return false;
  }
  function requestReply(opts) {
    opts = opts || {};
    var s = getSettings();
    if (!readyToTalk(s)) { openSettings(true); return Promise.resolve(); }
    stopSpeak(); stopMic();
    setBusy(true); hideError(); showTyping(true);
    var ctrl = new AbortController(); state.abort = ctrl;
    var bubble = null, acc = "", saved = false;

    function finish(ok) {
      showTyping(false); setBusy(false); state.abort = null;
      if (ok && !saved && acc.trim() && isGarbage(acc)) {
        saved = true; renderAll();
        if (!opts._retry) { var o2 = {}, k2; for (k2 in opts) o2[k2] = opts[k2]; o2._retry = true; toast("Модель выдала посторонний текст вместо ответа — пробую ещё раз…", 5000); setTimeout(function () { requestReply(o2); }, 300); }
        else showError("Модель дважды выдала посторонний текст вместо ответа (кусок чужого документа). Нажми «Повторить» или смени модель в настройках.", true);
        return;
      }
      if (acc.trim() && !saved) { saved = true; takeHunger(acc); takeBond(acc); acc = stripMarks(acc); var am = { role: "assistant", content: acc, ts: Date.now() }; if (opts.pro) am.pro = true; state.history.push(am); saveHistory(); }
      renderAll(); if (!opts.pro) inputEl.focus();
      afterSpend();
      if (ok && acc.trim() && opts.pro) notify(acc);
      if (ok && acc.trim() && s.autoVoice && !(opts.pro && document.hidden)) speakText(acc, chatEl.querySelector(".msg.last .act-speak"));
      if (ok && acc.trim()) {
        maybeSummarize();
        maybeAutoBackup();
      }
    }
    function onDelta(d) {
      if (!d) return;
      if (!bubble) { showTyping(false); statusEl.textContent = "пишет…"; var m = addMessage({ role: "assistant", content: "", ts: Date.now() }); bubble = m.bubble; }
      acc += d;
      var stick = nearBottom();
      bubble.innerHTML = '<div class="txt">' + renderText(acc) + "</div>";
      if (stick) scrollDown(true);
    }

    return prefetchBalance(s).then(function () { return buildMessages(s); }).then(function (bm) {
      if (bm.vision) statusEl.textContent = "смотрит на фото…";
      if (bm.messages.some(function (m) { return typeof m.content === "string" && m.content.indexOf("(голосом, по телефону) ") === 0; }))
        bm.messages[0].content += "\n\n" + STYLE_AFTER_CALL;
      // напоминания — в основном описании, а не отдельным сообщением после реплики: так модель их не пересказывает
      bm.messages[0].content += "\n\n" + STYLE_ANCHOR + "\nСлужебные указания (это описание, напоминания о стиле, правила) никогда не пересказывай, не цитируй и не комментируй в ответе: пиши только саму сцену.";
      if (opts.extra) bm.messages[0].content += "\n\nУКАЗАНИЕ ДЛЯ ЭТОГО ОТВЕТА (не упоминай его в тексте): " + opts.extra;
      return fetch(endpoint(s), {
        method: "POST", signal: ctrl.signal, headers: headers(s),
        body: JSON.stringify({ model: bm.vision ? s.vision : s.model, messages: bm.messages, stream: true, temperature: isNaN(s.temp) ? 0.9 : s.temp, max_tokens: 1200 })
      });
    }).then(function (res) {
      if (!res.ok) return res.json().catch(function () { return null; }).then(function (body) { throw { http: res.status, body: body }; });
      return readStream(res, onDelta);
    }).then(function () {
      if (!acc.trim()) throw { empty: true };
      finish(true);
    }).catch(function (e) {
      var aborted = e && (e.name === "AbortError");
      var had = acc.trim().length > 0;
      finish(false);
      if (aborted) return;
      if (e && e.http) showError(friendlyError(e.http, e.body, null, s), !had);
      else if (e && e.streamError) showError(friendlyError(e.streamError.code || 500, { error: e.streamError }, null, s), !had);
      else if (e && e.empty) showError(K.short + " промолчал: модель вернула пустой ответ. Попробуй ещё раз или смени модель.", true);
      else showError(friendlyError(0, null, e || true, s), !had);
    });
  }

  function readStream(res, onDelta) {
    var reader = res.body.getReader(), dec = new TextDecoder("utf-8"), buf = "";
    function handleLine(line) {
      line = line.replace(/\r$/, "");
      if (!line || line.charAt(0) === ":") return false;
      if (line.indexOf("data:") !== 0) return false;
      var data = line.slice(5).trim();
      if (data === "[DONE]") return true;
      var j; try { j = JSON.parse(data); } catch (e) { return false; }
      if (j.error) throw { streamError: j.error };
      var ch = j.choices && j.choices[0];
      if (ch) {
        if (ch.delta && typeof ch.delta.content === "string") onDelta(ch.delta.content);
        else if (ch.text) onDelta(ch.text);
        if (ch.finish_reason === "error" && j.error) throw { streamError: j.error };
      }
      return false;
    }
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) { buf += dec.decode(); if (buf) handleLine(buf); return; }
        buf += dec.decode(r.value, { stream: true });
        var idx, done = false;
        while ((idx = buf.indexOf("\n")) >= 0) {
          var line = buf.slice(0, idx); buf = buf.slice(idx + 1);
          if (handleLine(line)) { done = true; break; }
        }
        if (done) { try { reader.cancel(); } catch (e) {} return; }
        return pump();
      });
    }
    return pump();
  }

  // одиночный запрос без потока (летопись, описание для рисунка)
  // длинные тексты (сюжет, начало) — потоком, чтобы соединение не обрывалось по тайм-ауту
  function completeStream(s, prompt, maxTokens, temp, onProgress) {
    var acc = "";
    return fetch(endpoint(s), {
      method: "POST", headers: headers(s),
      body: JSON.stringify({ model: s.model, messages: [{ role: "user", content: prompt }], stream: true, temperature: temp == null ? 0.3 : temp, max_tokens: maxTokens || 900 })
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (tx) { var b = null; try { b = JSON.parse(tx); } catch (e) { b = tx; } throw { http: res.status, body: b }; });
      return readStream(res, function (d) { acc += d; if (onProgress) onProgress(acc); });
    }).then(function () { return acc; });
  }
  function complete(s, prompt, maxTokens, temp) {
    return fetch(endpoint(s), {
      method: "POST", headers: headers(s),
      body: JSON.stringify({ model: s.model, messages: [{ role: "user", content: prompt }], stream: false, temperature: temp == null ? 0.3 : temp, max_tokens: maxTokens || 900 })
    }).then(function (res) {
      if (!res.ok) return res.json().catch(function () { return null; }).then(function (body) { throw { http: res.status, body: body }; });
      return res.json();
    }).then(function (j) {
      var t = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      return typeof t === "string" ? t.trim() : "";
    });
  }

  /* ================= долгая память: летопись и сюжет ================= */
  function maybeSummarize() {
    if (state.summarizing) return;
    var s = getSettings();
    if (!readyToTalk(s)) return;
    var windowStart = state.history.length - s.hist, from = getMemIdx();
    if (windowStart - from < SUMMARY_MIN) return;
    var to = Math.min(windowStart, from + SUMMARY_MAX);
    var storyId = state.story;
    var transcript = state.history.slice(from, to).filter(function (m) { return !isArt(m); }).map(function (m) {
      return (m.role === "user" ? (getHero(m.hero || "me") || activeHero()).name + ": " : K.short + ": ") + (m.content || "") + (m.media ? " [фото]" : "");
    }).join("\n\n");
    var sh = getHero(storyHero(currentStory())) || activeHero();
    var heroLine = sh.id === "me"
      ? "с собеседницей по имени " + realName() + " (в этой истории она играет саму себя; пиши о ней в женском роде)"
      : "с героем по имени «" + sh.name + "» (" + (sh.pronouns || "он/его") + "), за которого в этой истории играет собеседница. Записи — о герое «" + sh.name + "», а не о собеседнице: пиши о нём строго в роде по местоимениям «" + (sh.pronouns || "он/его") + "»";
    var prompt =
      "Ты ведёшь долгую память " + K.nameGen + " о разговорах " + heroLine + ". Ниже две текущие записи и новый отрывок переписки, который скоро забудется. " +
      "Перепиши обе записи целиком, добавив из отрывка важное. Пиши по-русски, коротко, пунктами. Ничего не выдумывай, убирай устаревшее и повторы.\n\n" +
      "Формат ответа строго такой:\n### О НЕЙ И НАС\n(факты, которые герой рассказал о себе, своей жизни, людях рядом, вкусах, правилах и планах; как развиваются ваши отношения, договорённости, шутки, просьбы к " + K.forms.dat + "; не длиннее 220 слов; род — как у героя)\n" +
      "### СЮЖЕТ\n(что произошло в этой истории, где остановились, незакрытые нити; не длиннее 180 слов)\n\n" +
      "ТЕКУЩАЯ ЗАПИСЬ «О НЕЙ И НАС»:\n" + (getMemory().trim() || "(пусто)") + "\n\nТЕКУЩАЯ ЗАПИСЬ «СЮЖЕТ»:\n" + (getPlot().trim() || "(пусто)") +
      "\n\nНОВЫЙ ОТРЫВОК:\n" + transcript;
    state.summarizing = true;
    complete(s, prompt, 1000, 0.3).then(function (text) {
      if (!text || state.story !== storyId || getMemIdx() !== from) return;
      var a = text.split(/###\s*СЮЖЕТ\s*/i);
      var mem = a[0].replace(/###\s*О [^\n]*И НАС\s*/i, "").trim();
      var plot = (a[1] || "").trim();
      if (mem) lsSet(memKey(), mem);
      if (plot) lsSet(storyKey("plot"), plot);
      setMemIdx(to);
    }).catch(function () {}).then(function () { state.summarizing = false; afterSpend(); });
  }

  /* ================= расходы ================= */
  function today() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function spendKey() { return "kairen.spend." + deviceId(); }
  function getSpend() {
    var sp = jget(spendKey(), {}), t = today(), mo = t.slice(0, 7);
    if (sp.day !== t) { sp.day = t; sp.dayRub = 0; }
    if (sp.month !== mo) { sp.month = mo; sp.monthRub = 0; }
    return sp;
  }
  function rub(n) { return (Math.round(n * 100) / 100).toFixed(2).replace(".", ",") + " ₽"; }
  var balanceTimer = null;
  function fetchBalance(s, count) {
    s = s || getSettings();
    if (!isProxy(s) || !s.key) return Promise.resolve(null);
    return fetch("https://api.proxyapi.ru/proxyapi/balance", { headers: { "Authorization": "Bearer " + s.key } })
      .then(function (r) { if (!r.ok) throw { http: r.status }; return r.json(); })
      .then(function (j) {
        var b = parseFloat(j && j.balance);
        if (isNaN(b)) return null;
        var prev = parseFloat(lsGet(LS.balance, "NaN"));
        var sp = getSpend();
        if (count !== false && !isNaN(prev) && prev > b) { sp.dayRub = (sp.dayRub || 0) + (prev - b); sp.monthRub = (sp.monthRub || 0) + (prev - b); }
        if (count !== false) jset(spendKey(), sp);
        lsSet(LS.balance, String(b));
        lsSet("kairen.balanceOk", "1");
        return b;
      }).catch(function (e) { if (e && e.http === 403) lsSet("kairen.balanceOk", "0"); return null; });
  }
  function afterSpend() {
    clearTimeout(balanceTimer);
    balanceTimer = setTimeout(function () { fetchBalance().then(function () { if (!setEl.hidden) showSpend(); }); }, 1500);
  }
  // траты всех устройств: у каждого свой счётчик, складываем
  function totalSpend() {
    var t = today(), mo = t.slice(0, 7), out = { dayRub: 0, monthRub: 0 };
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!k || k.indexOf("kairen.spend.") !== 0) continue;
      var sp = jget(k, {});
      if (sp.day === t) out.dayRub += sp.dayRub || 0;
      if (sp.month === mo) out.monthRub += sp.monthRub || 0;
    }
    return out;
  }
  function prefetchBalance(s) {
    if (!isProxy(s) || lsGet("kairen.balanceOk", "") === "0") return Promise.resolve();
    return Promise.race([fetchBalance(s, false), new Promise(function (r) { setTimeout(r, 1200); })]);
  }
  function showSpend() {
    var s = getSettings(), sp = totalSpend(), b = parseFloat(lsGet(LS.balance, "NaN"));
    var line;
    if (!isProxy(s)) line = "Учёт расходов работает только с ProxyAPI.";
    else if (lsGet("kairen.balanceOk", "") === "0") line = "Баланс недоступен: включи у ключа разрешение «Запрос баланса».";
    else line = (isNaN(b) ? "Баланс: —" : "Баланс: " + rub(b)) + " · сегодня: " + rub(sp.dayRub || 0) + " · за месяц: " + rub(sp.monthRub || 0);
    $("spend-line").textContent = line;
  }
  function overLimit() {
    var s = getSettings();
    if (!isProxy(s) || !s.dayLimit) return false;
    return totalSpend().dayRub >= s.dayLimit;
  }
  var limitOverride = "";

  /* ================= голос: чтение ================= */
  var synth = window.speechSynthesis || null, speakingBtn = null;
  function ruVoices() {
    if (!synth) return [];
    var all = synth.getVoices(), ru = all.filter(function (v) { return /^ru/i.test(v.lang); });
    return ru.length ? ru : all;
  }
  // мужские и женские русские голоса Windows, Edge, macOS и iPhone
  var MALE = /Dmitry|Pavel|Yuri|Maxim|Ivan|Дмитрий|Павел|Юрий|Максим|Иван|\bmale\b/i;
  var FEMALE = /Svetlana|Dariya|Daria|Milena|Irina|Katya|Ekaterina|Alena|Elena|Светлана|Дарья|Милена|Ирина|Катя|Екатерина|Алёна|Елена|female/i;
  function isMale(v) { return MALE.test(v.name) && !FEMALE.test(v.name); }
  function pickVoice(name) {
    var vs = ruVoices();
    if (!vs.length) return null;
    return vs.filter(function (v) { return v.name === name; })[0] ||
      vs.filter(function (v) { return isMale(v) && /Natural|Online|Enhanced|Premium|улучш/i.test(v.name); })[0] ||
      vs.filter(isMale)[0] ||
      vs.filter(function (v) { return !FEMALE.test(v.name); })[0] || vs[0];
  }
  function speechChunks(text) {
    var clean = String(text || "").replace(/\*[^*]*\*/g, " ").replace(/[*_#`~>]/g, "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    var parts = clean.match(/[^.!?…]+[.!?…]*["»)]*\s*/g) || [clean], out = [], cur = "";
    parts.forEach(function (p) { if ((cur + p).length > 220 && cur) { out.push(cur.trim()); cur = ""; } cur += p; });
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  /* ---------- нейросетевой голос (ProxyAPI /v1/audio/speech) ---------- */
  var audioEl = new Audio(); audioEl.preload = "auto";
  var neural = { ctrl: null, cache: {}, order: [], warned: false };
  var DEFAULT_TTS_STYLE = "Низкий спокойный мужской голос, говори негромко и выразительно, как актёр, читающий роман вслух.";
  // браузеры (особенно iPhone) разрешают звук только после касания: «разогреваем» плеер тихим звуком при первом нажатии
  var SILENT = (function () {
    var n = 800, buf = new ArrayBuffer(44 + n), v = new DataView(buf), w = function (o, str) { for (var i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true);
    for (var i = 0; i < n; i++) v.setUint8(44 + i, 128);
    var bin = "", u8 = new Uint8Array(buf); for (var j = 0; j < u8.length; j++) bin += String.fromCharCode(u8[j]);
    return "data:audio/wav;base64," + btoa(bin);
  })();
  var audioUnlocked = false;
  function unlockAudio() {
    if (audioUnlocked) return; audioUnlocked = true;
    try { audioEl.src = SILENT; var pr = audioEl.play(); if (pr && pr.catch) pr.catch(function () { audioUnlocked = false; }); } catch (e) { audioUnlocked = false; }
  }
  document.addEventListener("pointerdown", unlockAudio, true);
  document.addEventListener("keydown", unlockAudio, true);
  function cleanSpeech(text) { return stripMarks(text).replace(/\*[^*]*\*/g, " ").replace(/[*_#`~>]/g, "").replace(/\s+/g, " ").trim(); }
  function speechParts(clean, first, max) {
    var parts = clean.match(/[^.!?…]+[.!?…]*["»)]*\s*/g) || [clean], out = [], cur = "", lim = first;
    parts.forEach(function (p) { if ((cur + p).length > lim && cur) { out.push(cur.trim()); cur = ""; lim = max; } cur += p; });
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function speechEndpoint(s) { return endpoint(s).replace(/\/chat\/completions$/, "/audio/speech"); }
  function neuralOk(s) { return s.ttsMode === "neural" && !isOR(s) && readyToTalk(s); }
  function stopSpeak() {
    if (synth) synth.cancel();
    if (neural.ctrl) { neural.ctrl.abort(); neural.ctrl = null; }
    try { audioEl.pause(); } catch (e) {}
    if (speakingBtn) { speakingBtn.classList.remove("on"); speakingBtn = null; }
  }
  function speakDone(btn, done) {
    if (btn && speakingBtn === btn) { btn.classList.remove("on"); speakingBtn = null; }
    if (done) done();
  }
  function speakText(text, btn, opts, done) {
    opts = opts || {};
    stopSpeak();
    var s = getSettings();
    if (btn) { speakingBtn = btn; btn.classList.add("on"); }
    if (!opts.system && neuralOk(s)) return neuralSpeak(text, btn, opts, done);
    systemSpeak(text, btn, opts, done);
  }
  function systemSpeak(text, btn, opts, done) {
    if (!synth) { speakDone(btn, done); return; }
    var s = getSettings(), v = pickVoice(opts && opts.voice != null ? opts.voice : s.voice), chunks = speechChunks(text);
    var rate = opts && opts.rate ? opts.rate : s.rate, pitch = opts && opts.pitch ? opts.pitch : s.pitch;
    if (!chunks.length) { speakDone(btn, done); return; }
    chunks.forEach(function (c, i) {
      var u = new SpeechSynthesisUtterance(c);
      u.lang = (v && v.lang) || "ru-RU"; if (v) u.voice = v;
      u.rate = rate; u.pitch = pitch;
      if (i === chunks.length - 1) u.onend = u.onerror = function () { speakDone(btn, done); };
      synth.speak(u);
    });
  }
  function neuralSpeak(text, btn, opts, done) {
    var s = getSettings(), clean = cleanSpeech(text);
    if (!clean) { speakDone(btn, done); return; }
    var chunks = speechParts(clean, 260, 800);
    var voice = opts.ttsVoice || s.ttsVoice, style = K.ttsStyle || DEFAULT_TTS_STYLE;
    var my = new AbortController(); neural.ctrl = my;
    function fetchChunk(k) {
      var key = voice + "|" + s.ttsModel + "|" + chunks[k];
      if (neural.cache[key]) return Promise.resolve(neural.cache[key]);
      return fetch(speechEndpoint(s), {
        method: "POST", signal: my.signal, headers: headers(s),
        body: JSON.stringify({ model: s.ttsModel, input: chunks[k], voice: voice, instructions: style, response_format: "mp3" })
      }).then(function (r) {
        if (!r.ok) return r.json().catch(function () { return null; }).then(function (b) { throw { http: r.status, body: b }; });
        return r.blob();
      }).then(function (b) {
        var u = URL.createObjectURL(b);
        neural.cache[key] = u; neural.order.push(key);
        if (neural.order.length > 40) { var old = neural.order.shift(); try { URL.revokeObjectURL(neural.cache[old]); } catch (e) {} delete neural.cache[old]; }
        return u;
      });
    }
    function playK(k, pUrl) {
      pUrl.then(function (u) {
        if (my.signal.aborted) return;
        var next = k + 1 < chunks.length ? fetchChunk(k + 1) : null;
        if (next) next.catch(function () {});
        audioEl.src = u;
        audioEl.playbackRate = Math.max(0.6, Math.min(1.6, s.rate || 1));
        return audioEl.play().then(function () {
          return new Promise(function (res) { audioEl.onended = res; audioEl.onerror = res; my.signal.addEventListener("abort", res); });
        }).then(function () {
          if (my.signal.aborted) return;
          if (next) playK(k + 1, next); else { neural.ctrl = null; speakDone(btn, done); }
        });
      }).catch(function (e) {
        if (my.signal.aborted) return;
        neural.ctrl = null;
        if (e && e.name === "NotAllowedError") { speakDone(btn, null); showError("Браузер не дал включить звук сам. Нажми на значок динамика под сообщением.", false); if (done && call.on) endCall(); return; }
        if (!neural.warned) { neural.warned = true; showError("Нейросетевой голос не сработал" + (e && e.http ? " (" + friendlyError(e.http, e.body, null, s) + ")" : "") + ". Читаю голосом устройства.", false); }
        systemSpeak(chunks.slice(k).join(" "), btn, {}, done);
      });
    }
    playK(0, fetchChunk(0));
  }
  function toggleSpeak(text, btn) { if (btn && speakingBtn === btn) { stopSpeak(); return; } speakText(text, btn); }

  /* ================= голос: микрофон ================= */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, rec = null, micBtn = $("btn-mic"), micBase = "";
  if (!SR) micBtn.hidden = true;
  function stopMic() { if (rec) { try { rec.stop(); } catch (e) {} } }
  function startMic() {
    if (!SR || state.busy) return;
    if (rec) { stopMic(); return; }
    stopSpeak();
    rec = new SR();
    rec.lang = "ru-RU"; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    micBase = inputEl.value ? inputEl.value.replace(/\s+$/, "") + " " : "";
    var finalText = "", sentErr = false;
    micBtn.classList.add("on"); statusEl.textContent = "слушает…";
    rec.onresult = function (e) {
      var interim = "";
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      inputEl.value = micBase + finalText + interim; autosize();
    };
    rec.onerror = function (e) {
      sentErr = true;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") showError("Браузер не дал доступ к микрофону. Разреши его: значок замка или камеры в адресной строке окна, либо Параметры Windows → Конфиденциальность → Микрофон.", false);
      else if (e.error === "no-speech") showError("Ничего не услышала. Нажми на микрофон и говори чуть громче.", false);
      else if (e.error === "network") showError("Распознавание речи не работает без интернета.", false);
      else if (e.error !== "aborted") showError("Микрофон не сработал (" + e.error + ").", false);
    };
    rec.onend = function () {
      rec = null; micBtn.classList.remove("on"); if (!state.busy) statusEl.textContent = K.status;
      inputEl.value = (micBase + finalText).replace(/\s+$/, ""); autosize(); inputEl.focus();
      if (!sentErr && finalText.trim() && getSettings().micSend) send();
    };
    try { rec.start(); } catch (e) { rec = null; micBtn.classList.remove("on"); }
  }
  micBtn.addEventListener("click", function () { if (call.on) return; startMic(); });

  /* ================= звонок: разговор голосом, как по телефону ================= */
  // Запись голоса (MediaRecorder) -> конец фразы по тишине -> распознавание ProxyAPI -> ответ потоком ->
  // озвучка по предложениям (gpt-4o-mini-tts) через Web Audio без пауз. Если она заговорила, ответ обрывается.
  var call = { on: false }, callBtn = $("btn-call"), C = null;
  var CALL = { silenceMs: 1200, minSpeechMs: 350, restartMs: 2200, maxUtterMs: 60000, bargeMs: 450, startMs: 160, idleEndMs: 300000 };
  var CALL_PROMPT = "СЕЙЧАС ИДЁТ ГОЛОСОВОЙ ЗВОНОК. Вы говорите по телефону, она слышит только твой голос. Отвечай как живая речь: одно-три коротких предложения, не больше сорока слов. " +
    "Никаких звёздочек, ремарок, описаний действий и обстановки, списков, эмодзи и скобок: только то, что ты произносишь вслух. Не пересказывай её слова и не начинай с её имени. " +
    "Говори разговорно, можно «…», паузы и междометия. Числа и даты пиши словами. Характер, тон и обращение к ней остаются прежними, как в переписке. Если она тебя перебила, подхвати новую мысль, не возвращайся к недосказанному.";
  function callSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext));
  }
  if (!callSupported()) callBtn.hidden = true;
  var callEl = $("call-screen"), callStatusEl = $("call-status"), callTimerEl = $("call-timer"), callSubEl = $("call-sub"), callMuteBtn = $("call-mute");
  function pickMime() {
    var list = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {} }
    return "";
  }
  function micErrorText(e) {
    var n = e && e.name;
    if (n === "NotAllowedError" || n === "SecurityError" || n === "PermissionDeniedError") return "Браузер не дал доступ к микрофону. Разреши его: значок замка слева от адреса, потом «Микрофон» и «Разрешить». На iPhone: Настройки, Safari, Микрофон, «Спрашивать» или «Разрешить», потом обнови страницу.";
    if (n === "NotFoundError" || n === "OverconstrainedError") return "Микрофон не найден. Подключи его и попробуй ещё раз.";
    if (n === "NotReadableError" || n === "AbortError") return "Микрофон занят другим приложением или не открылся. Закрой другие звонки и попробуй ещё раз.";
    return "Не получилось включить микрофон" + (e && e.message ? " (" + String(e.message).slice(0, 120) + ")" : "") + ".";
  }
  function fmtDur(ms) { var t = Math.max(0, Math.round(ms / 1000)), m = Math.floor(t / 60), s = t % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
  function callStatusText() {
    if (!C) return "";
    if (C.inSpeech) return "Слушаю… говори";
    if (C.phase === "transcribe") return "Распознаю…";
    if (C.phase === "think") return K.short + " думает…";
    if (C.phase === "speak") return K.short + " говорит…";
    return C.muted ? "Микрофон выключен" : "Слушаю… говори";
  }
  function setCallUi() {
    if (!C) return;
    var st = C.inSpeech ? "listen" : C.phase;
    callEl.className = "call-screen call-state-" + st + (C.muted ? " muted" : "");
    callStatusEl.textContent = callStatusText();
  }
  function setCallSub(t) { callSubEl.textContent = t || ""; callSubEl.scrollTop = callSubEl.scrollHeight; }
  function toast(t, ms) {
    var el = $("toast"); if (!el) return;
    el.textContent = t; el.hidden = false; clearTimeout(toast.t);
    toast.t = setTimeout(function () { el.hidden = true; }, ms || 6000);
  }
  function callLevel() {
    var d = C.td; C.analyser.getByteTimeDomainData(d);
    var sum = 0; for (var i = 0; i < d.length; i++) { var v = (d[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / d.length);
  }
  function startRecorder() {
    var rec;
    try { rec = C.mime ? new MediaRecorder(C.stream, { mimeType: C.mime }) : new MediaRecorder(C.stream); }
    catch (e) { endCall("Запись голоса не запустилась" + (e && e.message ? " (" + String(e.message).slice(0, 100) + ")" : "") + ". Попробуй другой браузер."); return null; }
    var chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    C.rec = rec; C.chunks = chunks; C.recStart = Date.now();
    try { rec.start(); } catch (e) { endCall("Запись голоса не запустилась. Попробуй ещё раз."); return null; }
    return rec;
  }
  // остановить текущую запись; keep: вернуть записанное; сразу начать новую запись, чтобы ничего не терять
  function cutRecorder(keep) {
    var rec = C.rec, chunks = C.chunks, type = (rec && rec.mimeType) || C.mime || "audio/webm";
    C.rec = null;
    var p = new Promise(function (res) {
      if (!rec || rec.state === "inactive") return res(null);
      rec.onstop = function () { res(keep && chunks.length ? new Blob(chunks, { type: type }) : null); };
      try { rec.stop(); } catch (e) { res(null); }
    });
    if (!C.closing) startRecorder();
    return p;
  }
  function vadTick() {
    if (!C || C.closing) return;
    var now = Date.now(), lvl = C.muted ? 0 : callLevel();
    callEl.style.setProperty("--lvl", Math.min(1, lvl * 7).toFixed(2));
    var aiBusy = C.phase === "think" || C.phase === "speak";
    var thr = Math.max(aiBusy ? 0.06 : 0.03, C.floor * (aiBusy ? 5 : 3.5));
    var low = Math.max(0.015, C.floor * 2);
    if (!C.inSpeech) {
      if (lvl > thr) {
        if (!C.loudSince) C.loudSince = now;
        C.quietSince = 0;
        if (now - C.loudSince >= (aiBusy ? CALL.bargeMs : CALL.startMs)) beginSpeech(now);
      } else {
        // в речи есть провалы между слогами: громкость сбрасываем, только если тихо дольше 200 мс
        if (C.loudSince) { if (!C.quietSince) C.quietSince = now; if (now - C.quietSince > 200) { C.loudSince = 0; C.quietSince = 0; } }
        if (!C.muted && !C.loudSince) C.floor = Math.min(0.05, C.floor * 0.97 + lvl * 0.03);
        if (C.rec && now - C.recStart > CALL.restartMs) cutRecorder(false);
        if (C.phase === "listen" && !C.reply && now - C.lastActive > CALL.idleEndMs) endCall("Долго молчали, звонок завершён.");
      }
    } else {
      if (lvl > low) C.lastVoice = now;
      if (now - C.lastVoice >= CALL.silenceMs || now - C.speechStart > CALL.maxUtterMs) endSpeech(now);
    }
  }
  function beginSpeech(now) {
    C.inSpeech = true; C.speechStart = now; C.lastVoice = now; C.lastActive = now; C.loudSince = 0;
    if (C.reply) interruptReply();
    setCallUi();
  }
  function endSpeech(now) {
    var voiced = C.lastVoice - C.speechStart;
    C.inSpeech = false; C.lastActive = now;
    if (C.muted || voiced < CALL.minSpeechMs) { cutRecorder(false); setCallUi(); maybeReply(); return; }
    cutRecorder(true).then(function (blob) {
      if (!C || C.closing) return;
      if (!blob || blob.size < 1500) { setCallUi(); maybeReply(); return; }
      handleUtterance(blob);
    });
    setCallUi();
  }
  /* --- распознавание --- */
  function sttEndpoint(s) { return endpoint(s).replace(/\/chat\/completions$/, "/audio/transcriptions"); }
  function transcribe(blob, s) {
    var t = blob.type || "";
    var ext = /mp4|aac|m4a/.test(t) ? "m4a" : /ogg/.test(t) ? "ogg" : /wav/.test(t) ? "wav" : "webm";
    var fd = new FormData();
    fd.append("file", blob, "speech." + ext);
    fd.append("model", s.sttModel);
    fd.append("language", "ru");
    fd.append("prompt", "Телефонный разговор по-русски. Имена: " + [realName(), userName(), K.short].filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(", ") + ".");
    var h = {}; if (s.key) h["Authorization"] = "Bearer " + s.key;
    return fetch(sttEndpoint(s), { method: "POST", headers: h, body: fd }).then(function (res) {
      if (!res.ok) return res.text().then(function (tx) { var b = null; try { b = JSON.parse(tx); } catch (e) { b = tx; } throw { http: res.status, body: b, stt: true }; });
      return res.json();
    }).then(function (j) { return String((j && j.text) || "").replace(/\s+/g, " ").trim(); });
  }
  var STT_JUNK = /^(продолжение следует|субтитры[^.]*|спасибо за просмотр|редактор субтитров[^.]*|подписывайтесь[^.]*)[.!\s]*$/i;
  function callErrText(e, s, what) {
    if (e && e.http) {
      var raw = apiErrorText(e.body), fr = friendlyError(e.http, e.body, null, s);
      if (e.stt && e.http === 404) fr = "Модель распознавания «" + s.sttModel + "» не найдена. Проверь её в настройках, в разделе «Голос».";
      if (e.stt && e.http === 403) fr = "У ключа нет доступа к распознаванию речи (модель «" + s.sttModel + "»). Включи её в настройках ключа ProxyAPI.";
      return what + " (код " + e.http + "): " + fr + (raw && fr.indexOf(raw) < 0 ? " Ответ сервиса: «" + raw + "»" : "");
    }
    if (e && e.name === "TypeError") return what + ": нет связи с " + serviceName(s) + ". Проверь интернет.";
    return what + (e && e.message ? ": " + String(e.message).slice(0, 160) : "") + ".";
  }
  function callFatal(e) { return e && (e.http === 401 || e.http === 402 || e.http === 403 || e.http === 404); }
  function handleUtterance(blob) {
    var s = getSettings();
    C.transcribing++; C.phase = C.reply ? C.phase : "transcribe"; setCallUi();
    transcribe(blob, s).then(function (text) {
      if (!C || C.closing) return;
      C.transcribing--; C.sttErrors = 0;
      if (!text || text.length < 2 || STT_JUNK.test(text)) { refreshPhase(); maybeReply(); return; }
      state.history.push({ role: "user", content: text, ts: Date.now(), hero: activeHero().id, via: "call" });
      saveHistory(); C.awaitReply = true; C.lastActive = Date.now();
      setCallSub(userName() + ": " + text);
      refreshPhase(); maybeReply();
    }).catch(function (e) {
      if (!C || C.closing) return;
      C.transcribing--; refreshPhase();
      var msg = callErrText(e, s, "Не получилось распознать речь");
      if (callFatal(e) || ++C.sttErrors >= 3) { endCall(msg); return; }
      setCallSub(msg); maybeReply();
    });
  }
  function refreshPhase() {
    if (!C) return;
    if (C.reply && !C.reply.dead) C.phase = C.reply.playing ? "speak" : "think";
    else C.phase = C.transcribing > 0 ? "transcribe" : "listen";
    setCallUi();
  }
  function maybeReply() {
    if (!C || C.closing || !C.awaitReply || C.inSpeech || C.transcribing > 0 || C.reply) { refreshPhase(); return; }
    C.awaitReply = false; startReply();
  }
  /* --- ответ: поток текста и озвучка по предложениям --- */
  function nextCut(buf, final) {
    var open = false;
    for (var i = 0; i < buf.length; i++) {
      var c = buf.charAt(i);
      if (c === "*") { open = !open; continue; }
      if (open || !/[.!?…]/.test(c)) continue;
      var j = i + 1;
      while (j < buf.length && /[.!?…"»”)\]]/.test(buf.charAt(j))) j++;
      var ends = j < buf.length ? /\s/.test(buf.charAt(j)) : final;
      if (ends && (cleanSpeech(buf.slice(0, j)).length >= 14 || (final && j >= buf.length))) return j;
      i = j - 1;
    }
    if (!open && buf.length > 190) { var k = Math.max(buf.lastIndexOf(", ", 170), buf.lastIndexOf(" — ", 170)); if (k > 60) return k + 1; }
    return -1;
  }
  function callTts(text, s, signal) {
    var style = (K.ttsStyle || DEFAULT_TTS_STYLE) + " Это живой телефонный разговор: говори естественно и коротко, без театральности.";
    return fetch(speechEndpoint(s), {
      method: "POST", signal: signal, headers: headers(s),
      body: JSON.stringify({ model: s.ttsModel, input: text, voice: s.ttsVoice, instructions: style, response_format: "mp3" })
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (tx) { var b = null; try { b = JSON.parse(tx); } catch (e) { b = tx; } throw { http: res.status, body: b, tts: true }; });
      return res.arrayBuffer();
    }).then(function (ab) {
      return new Promise(function (ok, bad) { var p = C.ctx.decodeAudioData(ab, ok, bad); if (p && p.catch) p.catch(bad); });
    });
  }
  function startReply() {
    var s = getSettings();
    if (overLimit() && limitOverride !== today()) { endCall("Лимит на сегодня (" + rub(s.dayLimit) + ") уже потрачен."); return; }
    var ctrl = new AbortController();
    var R = { ctrl: ctrl, acc: "", pend: "", sentences: [], scheduled: 0, live: 0, nextT: 0, sources: [], llmDone: false, dead: false, playing: false, msg: null, ttsErrors: 0 };
    C.reply = R; C.phase = "think"; setCallUi();
    function emit(raw) {
      var clean = cleanSpeech(raw);
      if (!clean || !/[A-Za-zА-Яа-яЁё0-9]/.test(clean)) return;
      var item = { raw: raw.trim(), clean: clean, startAt: null };
      item.audio = callTts(clean, s, ctrl.signal);
      item.audio.catch(function () {});
      R.sentences.push(item); pump(R, s);
    }
    function onDelta(d) {
      if (!d || R.dead) return;
      R.acc += d; R.pend += d;
      setCallSub(cleanSpeech(R.acc));
      var cut;
      while ((cut = nextCut(R.pend, false)) > 0) { emit(R.pend.slice(0, cut)); R.pend = R.pend.slice(cut); }
    }
    prefetchBalance(s).then(function () { return buildMessages(s); }).then(function (bm) {
      if (R.dead) throw { aborted: true };
      bm.messages.push({ role: "system", content: CALL_PROMPT });
      return fetch(endpoint(s), {
        method: "POST", signal: ctrl.signal, headers: headers(s),
        body: JSON.stringify({ model: bm.vision ? s.vision : s.model, messages: bm.messages, stream: true, temperature: isNaN(s.temp) ? 0.9 : s.temp, max_tokens: 320 })
      });
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (tx) { var b = null; try { b = JSON.parse(tx); } catch (e) { b = tx; } throw { http: res.status, body: b }; });
      return readStream(res, onDelta);
    }).then(function () {
      if (R.dead) return;
      if (R.pend.trim()) { var rest = R.pend; R.pend = ""; var cut; while ((cut = nextCut(rest, true)) > 0 && cut < rest.length) { emit(rest.slice(0, cut)); rest = rest.slice(cut); } if (rest.trim()) emit(rest); }
      if (!R.acc.trim()) throw { empty: true };
      takeHunger(R.acc); takeBond(R.acc);
      R.msg = { role: "assistant", content: stripMarks(R.acc).trim(), ts: Date.now(), via: "call" };
      state.history.push(R.msg); saveHistory();
      R.llmDone = true; afterSpend(); maybeSummarize(); maybeAutoBackup();
      pump(R, s); checkReplyDone(R);
    }).catch(function (e) {
      if (R.dead || !C || C.closing || (e && (e.name === "AbortError" || e.aborted))) return;
      R.dead = true; killSources(R); C.reply = null;
      var msg = e && e.empty ? K.short + " промолчал: модель вернула пустой ответ." : callErrText(e, s, "Ответ не получился");
      if (callFatal(e)) { endCall(msg); return; }
      setCallSub(msg); refreshPhase(); maybeReply();
    });
  }
  // озвучка по порядку: ждём аудио очередного предложения и ставим его сразу за предыдущим
  function pump(R, s) {
    if (R.pumping) return; R.pumping = true;
    (function next() {
      if (R.dead || !C || C.reply !== R) { R.pumping = false; return; }
      var item = R.sentences[R.scheduled];
      if (!item) { R.pumping = false; checkReplyDone(R); return; }
      item.audio.then(function (buf) {
        if (R.dead || !C) return;
        var rate = Math.max(0.6, Math.min(1.6, s.rate || 1));
        var src = C.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate; src.connect(C.gain);
        var t0 = Math.max(C.ctx.currentTime + 0.03, R.nextT);
        src.start(t0); R.nextT = t0 + buf.duration / rate; item.startAt = t0;
        R.sources.push(src); R.live++;
        src.onended = function () { R.live--; checkReplyDone(R); };
        R.ttsErrors = 0; R.scheduled++;
        if (!R.playing) { R.playing = true; refreshPhase(); }
        next();
      }, function (e) {
        if (R.dead || !C || (e && e.name === "AbortError")) return;
        R.ttsErrors++; R.scheduled++; item.failed = true;
        var msg = callErrText(e, s, "Озвучка не сработала");
        if (callFatal(e) || R.ttsErrors >= 2) { endCall(msg + " Звонок завершён."); return; }
        setCallSub(msg); next();
      });
    })();
  }
  function checkReplyDone(R) {
    if (!C || R.dead || C.reply !== R) return;
    if (R.llmDone && R.scheduled >= R.sentences.length && R.live <= 0) {
      R.dead = true; C.reply = null; C.lastActive = Date.now();
      renderAll(); refreshPhase(); maybeReply();
    }
  }
  function killSources(R) {
    R.sources.forEach(function (src) { try { src.onended = null; src.stop(); } catch (e) {} });
    R.sources = []; R.live = 0;
  }
  // она заговорила (или звонок закончился): обрываем ответ и сохраняем в историю только то, что успели сказать
  function interruptReply() {
    var R = C && C.reply; if (!R) return;
    R.dead = true; try { R.ctrl.abort(); } catch (e) {}
    var now = C.ctx.currentTime + 0.05;
    var spoken = R.sentences.filter(function (it) { return it.startAt !== null && it.startAt <= now; }).map(function (it) { return it.raw; }).join(" ").trim();
    killSources(R);
    var i = R.msg ? state.history.indexOf(R.msg) : -1;
    if (spoken && R.msg) { if (spoken !== R.msg.content.trim()) R.msg.content = spoken + "…"; }
    else if (spoken) { state.history.push({ role: "assistant", content: spoken + "…", ts: Date.now(), via: "call" }); }
    else if (i >= 0) state.history.splice(i, 1);
    saveHistory(); C.reply = null; C.phase = C.transcribing > 0 ? "transcribe" : "listen";
  }
  /* --- начало и конец звонка --- */
  function startCall() {
    if (call.on) { endCall(); return; }
    var s = getSettings();
    if (!readyToTalk(s)) { openSettings(true); return; }
    if (isOR(s)) { showError("Звонок работает через ProxyAPI (распознавание и озвучка). Выбери его в настройках.", false); return; }
    if (overLimit() && limitOverride !== today()) { showError("Лимит на сегодня (" + rub(s.dayLimit) + ") уже потрачен.", false); return; }
    if (!callSupported()) { showError("В этом браузере нет записи голоса. Звонок работает в Safari на iPhone (iOS 14.3 и новее), Chrome и Edge.", false); return; }
    if (call.starting) return;
    call.starting = true;
    hideError(); stopSpeak(); stopMic();
    if (state.busy && state.abort) state.abort.abort();
    unlockAudio();
    var AC = window.AudioContext || window.webkitAudioContext, ctx;
    try { ctx = new AC(); ctx.resume(); var b0 = ctx.createBuffer(1, 1, 22050), s0 = ctx.createBufferSource(); s0.buffer = b0; s0.connect(ctx.destination); s0.start(0); }
    catch (e) { call.starting = false; showError("Не получилось включить звук в этом браузере.", false); return; }
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      call.starting = false;
      var analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      var gain = ctx.createGain(); gain.gain.value = 1; gain.connect(ctx.destination);
      C = { ctx: ctx, stream: stream, analyser: analyser, td: new Uint8Array(analyser.fftSize), gain: gain, mime: pickMime(), rec: null, chunks: [], recStart: 0,
        phase: "listen", inSpeech: false, loudSince: 0, speechStart: 0, lastVoice: 0, floor: 0.01, muted: false, reply: null, transcribing: 0, awaitReply: false,
        sttErrors: 0, t0: Date.now(), lastActive: Date.now(), closing: false };
      call.on = true;
      $("call-portrait").src = K.portrait; $("call-name").textContent = K.short;
      $("call-hero").textContent = "Ты: " + userName();
      callMuteBtn.classList.remove("on"); callMuteBtn.setAttribute("aria-pressed", "false");
      callTimerEl.textContent = "0:00"; setCallSub("");
      document.body.classList.add("calling"); callBtn.classList.add("on"); callEl.hidden = false; setCallUi();
      stream.getAudioTracks().forEach(function (t) { t.onended = function () { endCall("Микрофон отключился. Звонок завершён."); }; });
      if (!startRecorder()) return;
      C.vadIv = setInterval(vadTick, 40);
      C.timerIv = setInterval(function () { if (C) callTimerEl.textContent = fmtDur(Date.now() - C.t0); }, 500);
      C.onVis = function () {
        if (!C || document.hidden) return;
        try { if (C.ctx.state !== "running") C.ctx.resume(); } catch (e) {}
        try { if (navigator.wakeLock && !C.wake) navigator.wakeLock.request("screen").then(function (w) { C.wake = w; w.addEventListener("release", function () { if (C) C.wake = null; }); }).catch(function () {}); } catch (e) {}
      };
      document.addEventListener("visibilitychange", C.onVis); C.onVis();
    }).catch(function (e) {
      call.starting = false;
      try { ctx.close(); } catch (x) {}
      showError(micErrorText(e), false);
    });
  }
  function endCall(msg) {
    if (!call.on || !C) return;
    var c = C; c.closing = true; call.on = false;
    clearInterval(c.vadIv); clearInterval(c.timerIv);
    try { interruptReply(); } catch (e) {}
    try { if (c.rec && c.rec.state !== "inactive") { c.rec.ondataavailable = null; c.rec.stop(); } } catch (e) {}
    try { c.stream.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); } catch (e) {}
    try { c.ctx.close(); } catch (e) {}
    try { if (c.wake) c.wake.release(); } catch (e) {}
    document.removeEventListener("visibilitychange", c.onVis);
    callEl.hidden = true; callEl.className = "call-screen";
    document.body.classList.remove("calling"); callBtn.classList.remove("on");
    C = null; statusEl.textContent = K.status;
    saveHistory(); renderAll(); afterSpend();
    toast("Звонок завершён · " + fmtDur(Date.now() - c.t0) + ". Разговор сохранён в переписке.");
    if (msg) showError(msg, false);
  }
  callBtn.addEventListener("click", startCall);
  $("call-hang").addEventListener("click", function () { endCall(); });
  callMuteBtn.addEventListener("click", function () {
    if (!C) return;
    C.muted = !C.muted;
    C.stream.getAudioTracks().forEach(function (t) { t.enabled = !C.muted; });
    callMuteBtn.classList.toggle("on", C.muted); callMuteBtn.setAttribute("aria-pressed", C.muted ? "true" : "false");
    if (C.muted && C.inSpeech) endSpeech(Date.now());
    setCallUi();
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && call.on && !callEl.hidden) endCall(); });

  /* ================= фото ================= */
  function resizeImage(src, max, quality) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
        var c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
        var g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL("image/jpeg", quality || 0.85));
      };
      img.onerror = function () { rej(new Error("bad image")); };
      img.src = src;
    });
  }
  function readFile(f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(f); }); }
  function setAttach(file) {
    if (!file || !/^image\//.test(file.type)) return;
    readFile(file).then(function (d) { return resizeImage(d, 1024, 0.85); }).then(function (small) {
      state.attach = small; $("attach-img").src = small; $("attach-preview").hidden = false; inputEl.focus();
    }).catch(function () { showError("Не получилось открыть эту картинку. Попробуй JPG или PNG.", false); });
  }
  function clearAttach() { state.attach = null; $("attach-preview").hidden = true; $("attach-img").removeAttribute("src"); $("file-photo").value = ""; }
  $("btn-attach").addEventListener("click", function () { $("file-photo").click(); });
  $("file-photo").addEventListener("change", function () { setAttach(this.files && this.files[0]); });
  $("attach-remove").addEventListener("click", clearAttach);
  inputEl.addEventListener("paste", function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) if (items[i].kind === "file" && /^image\//.test(items[i].type)) { e.preventDefault(); setAttach(items[i].getAsFile()); return; }
  });
  chatEl.addEventListener("dragover", function (e) { e.preventDefault(); });
  chatEl.addEventListener("drop", function (e) { e.preventDefault(); var f = e.dataTransfer.files && e.dataTransfer.files[0]; setAttach(f); });

  /* ================= рисунок сцены ================= */
  function drawErrorText(e, s, stage) {
    var where = stage === "prompt" ? "Не удалось составить описание сцены" : stage === "save" ? "Картинка нарисовалась, но не сохранилась" : "Сервис рисования ответил ошибкой";
    if (e && e.http) {
      var raw = apiErrorText(e.body);
      return "Рисунок не получился. " + where + " (" + serviceName(s) + ", код " + e.http + (e.model ? ", модель " + e.model : "") + "): " +
        friendlyError(e.http, e.body, null, s) + (raw && friendlyError(e.http, e.body, null, s).indexOf(raw) < 0 ? " Ответ сервиса: «" + raw + "»" : "");
    }
    if (e && e.empty) return "Рисунок не получился. " + where + ": пришёл пустой ответ" + (e.model ? " от модели " + e.model : "") + ". Попробуй ещё раз.";
    if (e && e.timeout) return "Рисунок не получился. " + where + ": ответа нет дольше " + Math.round(e.timeout / 1000) + " секунд. Попробуй ещё раз.";
    if (e && e.badImage) return "Рисунок не получился. Сервис вернул данные, которые не открываются как картинка.";
    if (e && (e.name === "TypeError" || e.name === "AbortError")) return "Рисунок не получился. Нет связи с " + serviceName(s) + " или запрос оборвался. Проверь интернет и попробуй ещё раз.";
    return "Рисунок не получился. " + where + (e && e.message ? ": " + String(e.message).slice(0, 200) : "") + ".";
  }
  function withTimeout(promise, ms) {
    var t;
    return Promise.race([promise, new Promise(function (_, rej) { t = setTimeout(function () { rej({ timeout: ms }); }, ms); })]).then(
      function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; });
  }
  function drawScene() {
    var s = getSettings();
    if (state.busy) { showError("Подожди, пока закончится текущий ответ, и нажми «Нарисовать сцену» ещё раз.", false); return; }
    if (!readyToTalk(s)) { openSettings(true); return; }
    if (isOR(s)) { showError("Рисунки работают через ProxyAPI или другой сервис с генерацией картинок. Выбери его в настройках.", false); return; }
    var recent = state.history.slice(-8).filter(function (m) { return !isArt(m) && m.content; });
    if (!recent.length) { showError("Пока нечего рисовать: сначала поговорите.", false); return; }
    setBusy(true); hideError(); showTyping(true, "рисует сцену…");
    var transcript = recent.map(function (m) { return (m.role === "user" ? userName() + ": " : K.short + ": ") + m.content; }).join("\n");
    var heroLook = heroDesc(activeHero()) || (heroGender(activeHero()) === "m" ? "молодой мужчина, внешность не уточнена — покажи его со спины или в полуобороте, в тени" : "молодая женщина, внешность не уточнена — покажи её со спины или в полуобороте, в тени");
    var prompt =
      "Составь описание картинки для нейросети-художника по последнему моменту этой ролевой сцены. Пиши по-английски, одним абзацем, 60–110 слов, только описание, без вступлений.\n" +
      "Стиль: " + K.artStyle + ".\n" +
      K.short + ": " + K.appearance + "\n" +
      userName() + ": " + heroLook + "\n" +
      "Покажи обстановку, позы, свет и настроение момента. Без текста и надписей на картинке. Без наготы и откровенных сцен: если момент интимный, передай его через взгляды, руки, близость и свет.\n\n" +
      "Сцена:\n" + transcript;
    // запасное описание, если модель текста ничего не вернула
    var fallback = K.artStyle + ". " + K.short + ": " + K.appearance + ". " + userName() + ": " + heroLook + ". Scene: " +
      recent.slice(-3).map(function (m) { return m.content; }).join(" ").replace(/\s+/g, " ").slice(0, 700) + ". No text, no nudity.";
    var caption = "", stage = "prompt", imgModel = fixImageModel(s.imgModel);
    complete(s, prompt, 400, 0.7).then(function (p) {
      caption = p || fallback;
      stage = "image";
      return (isGrokImage(imgModel) ? loadImageCatalog(s) : Promise.resolve()).then(function () {
      var models = [resolveImageModel(imgModel)].concat(IMAGE_FALLBACKS).filter(function (m, i, a) { return m && a.indexOf(m) === i; }).slice(0, 3);
        var tryModel = function (k, lastErr) {
          if (k >= models.length) throw lastErr || { empty: true, model: imgModel };
          if (k > 0) statusEl.textContent = "рисует сцену… (" + models[k].split("/").pop() + ")";
          // у Grok нет параметра size, а ссылку на картинку xAI браузер может не отдать — просим сразу base64
          var reqBody = isGrokImage(models[k]) ? { model: models[k], prompt: caption, n: 1, response_format: "b64_json", aspect_ratio: "1:1" } : { model: models[k], prompt: caption, size: "1024x1024", n: 1 };
          return withTimeout(fetch(imagesEndpoint(s), { method: "POST", headers: headers(s), body: JSON.stringify(reqBody) }), 150000).then(function (res) {
            if (!res.ok) return res.text().then(function (t) {
              var body = null; try { body = JSON.parse(t); } catch (e) { body = t; }
              var err = { http: res.status, body: body, model: models[k] };
              // ключ, баланс и модерацию повторять другой моделью нельзя: серия отказов модерации ставит ключ на паузу
              if (res.status === 401 || res.status === 402 || /moderation|safety|policy|content/i.test(apiErrorText(body))) throw err;
              return tryModel(k + 1, err);
            });
            return res.json().then(function (j) {
              var d = j && j.data && j.data[0];
              if (!d || (!d.b64_json && !d.url)) return tryModel(k + 1, { empty: true, model: models[k] });
              if (k > 0 && lastErr) toast("«" + models[0].split("/").pop() + "» не нарисовала" + (lastErr.http ? " (код " + lastErr.http + (apiErrorText(lastErr.body) ? ": " + String(apiErrorText(lastErr.body)).slice(0, 80) : "") + ")" : "") + " — рисунок сделала «" + models[k].split("/").pop() + "».", 9000);
              return j;
            });
          }, function (e) { return tryModel(k + 1, e && e.timeout ? { timeout: e.timeout } : e); });
        };
        return tryModel(0);
      });
    }).catch(function (e) {
      if (stage === "prompt" && e && e.http) e.stagePrompt = true;
      throw e;
    }).then(function (j) {
      var d = j && j.data && j.data[0];
      if (!d) throw { empty: true, model: imgModel };
      if (d.b64_json) return "data:image/" + (j.output_format || "png") + ";base64," + d.b64_json;
      if (d.url) return fetch(d.url).then(function (r) { return r.blob(); }).then(function (b) { return readFile(b); });
      throw { empty: true, model: imgModel };
    }).then(function (data) {
      return resizeImage(data, 1024, 0.9).catch(function () { throw { badImage: true }; });
    }).then(function (jpg) {
      stage = "save";
      var id = newId("art");
      return mediaPut(id, jpg).then(function () {
        state.history.push({ role: "assistant", kind: "art", media: id, content: "", prompt: caption, ts: Date.now() });
        saveHistory();
      });
    }).then(function () {
      showTyping(false); setBusy(false); renderAll(); afterSpend();
    }).catch(function (e) {
      showTyping(false); setBusy(false); renderAll(); afterSpend();
      try { console.warn("drawScene failed", stage, e); } catch (x) {}
      showError(drawErrorText(e, s, e && e.stagePrompt ? "prompt" : stage), false, { label: "Ещё раз", fn: drawScene });
    });
  }
  $("btn-draw").addEventListener("click", drawScene);

  var viewer = $("viewer");
  function openViewer(src) { $("viewer-img").src = src; $("viewer-save").href = src; $("viewer-save").download = "kairen-" + today() + ".jpg"; viewer.hidden = false; }
  viewer.addEventListener("click", function (e) { if (e.target !== $("viewer-save")) viewer.hidden = true; });

  /* ================= атмосфера: камин (Web Audio, без файлов) ================= */
  var audio = null;
  function buildFire() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    var ctx = new AC(), master = ctx.createGain();
    master.gain.value = 0; master.connect(ctx.destination);
    // ровный гул огня: коричневый шум через НЧ-фильтр
    var len = ctx.sampleRate * 4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0), last = 0;
    for (var i = 0; i < len; i++) { var w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    var src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    var lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 520;
    var bed = ctx.createGain(); bed.gain.value = 0.55;
    src.connect(lp); lp.connect(bed); bed.connect(master); src.start();
    // медленное «дыхание» пламени
    var lfo = ctx.createOscillator(), lfoG = ctx.createGain(); lfo.frequency.value = 0.13; lfoG.gain.value = 0.18;
    lfo.connect(lfoG); lfoG.connect(bed.gain); lfo.start();
    // треск: короткие щелчки шума
    var cb = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.03), ctx.sampleRate), cd = cb.getChannelData(0);
    for (var j = 0; j < cd.length; j++) cd[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / cd.length, 3);
    var timer = null;
    function crackle() {
      var n = Math.random() < 0.25 ? 2 + Math.floor(Math.random() * 4) : 1;
      for (var k = 0; k < n; k++) {
        var t = ctx.currentTime + k * (0.02 + Math.random() * 0.06);
        var s = ctx.createBufferSource(); s.buffer = cb; s.playbackRate.value = 0.6 + Math.random() * 1.4;
        var bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1500 + Math.random() * 3500; bp.Q.value = 0.8;
        var g = ctx.createGain(); g.gain.value = 0.15 + Math.random() * 0.55;
        s.connect(bp); bp.connect(g); g.connect(master); s.start(t);
      }
      timer = setTimeout(crackle, 80 + Math.random() * Math.random() * 900);
    }
    crackle();
    return { ctx: ctx, master: master, stop: function () { clearTimeout(timer); } };
  }
  function setSound(on) {
    var s = getSettings();
    lsSet(LS.soundOn, on ? "1" : "0");
    $("btn-sound").classList.toggle("on", on);
    if (on) {
      if (!audio) audio = buildFire();
      if (!audio) return;
      if (audio.ctx.state === "suspended") audio.ctx.resume();
      audio.master.gain.setTargetAtTime(s.volume * 0.6, audio.ctx.currentTime, 0.6);
    } else if (audio) {
      audio.master.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.3);
    }
  }
  $("btn-sound").addEventListener("click", function () { setSound(lsGet(LS.soundOn, "0") !== "1"); });
  // браузер разрешает звук только после первого действия пользователя
  if (lsGet(LS.soundOn, "0") === "1") {
    $("btn-sound").classList.add("on");
    var resume = function () { document.removeEventListener("pointerdown", resume); document.removeEventListener("keydown", resume); setSound(true); };
    document.addEventListener("pointerdown", resume); document.addEventListener("keydown", resume);
  }

  /* ================= отправка ================= */
  function send() {
    if (state.busy) { if (state.abort) state.abort.abort(); return; }
    var text = inputEl.value.replace(/\s+$/, "");
    if (!text.trim() && !state.attach) return;
    var s = getSettings();
    if (!readyToTalk(s)) { openSettings(true); return; }
    if (overLimit() && limitOverride !== today()) {
      showError("Лимит на сегодня (" + rub(s.dayLimit) + ") уже потрачен.", false, { label: "Всё равно продолжить сегодня", fn: function () { limitOverride = today(); send(); } });
      return;
    }
    stopSpeak(); stopMic();
    var msg = { role: "user", content: text, ts: Date.now(), hero: activeHero().id };
    var photo = state.attach;
    inputEl.value = ""; autosize(); clearAttach();
    var p = Promise.resolve();
    if (photo) { var id = newId("ph"); msg.media = id; p = mediaPut(id, photo).catch(function () { delete msg.media; }); }
    p.then(function () {
      state.history.push(msg); saveHistory();
      renderAll(); requestReply();
    });
  }
  function autosize() { inputEl.style.height = "auto"; inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + "px"; }
  inputEl.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  inputEl.addEventListener("input", autosize);
  sendBtn.addEventListener("click", send);


  /* ================= важные даты (общие для всех персонажей) ================= */
  function getDates() { var d = jget(LS.dates, []); return Array.isArray(d) ? d : []; }
  function dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function nextOccurrence(e, now) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.date || ""); if (!m) return null;
    var t = dayStart(now), d;
    if (e.yearly) {
      d = new Date(t.getFullYear(), +m[2] - 1, +m[3]);
      if (d < t) d = new Date(t.getFullYear() + 1, +m[2] - 1, +m[3]);
    } else d = new Date(+m[1], +m[2] - 1, +m[3]);
    return { date: d, days: Math.round((d - t) / 86400000), years: e.yearly ? d.getFullYear() - (+m[1]) : 0 };
  }
  var MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  function datesPrompt() {
    var now = new Date(), out = [];
    getDates().forEach(function (e) {
      if (!e.title || !e.date) return;
      var n = nextOccurrence(e, now); if (!n || n.days < 0 || n.days > 14) return;
      var when = n.days === 0 ? "Сегодня" : n.days === 1 ? "Завтра" : "Через " + n.days + " дн. (" + n.date.getDate() + " " + MONTHS[n.date.getMonth()] + ")";
      out.push("— " + when + ": " + e.title + (n.years > 0 ? " (" + n.years + " " + (n.years % 10 === 1 && n.years % 100 !== 11 ? "год" : (n.years % 10 >= 2 && n.years % 10 <= 4 && (n.years % 100 < 10 || n.years % 100 >= 20)) ? "года" : "лет") + ")" : ""));
    });
    return out.join("\n");
  }
  var datesDraft = [];
  function renderDates() {
    var list = $("dates-list"); list.innerHTML = "";
    if (!datesDraft.length) { var p = document.createElement("p"); p.className = "hint"; p.textContent = "Пока пусто. Например: твой день рождения, начало игры, день вашей первой встречи."; list.appendChild(p); }
    datesDraft.forEach(function (e, i) {
      var row = document.createElement("div"); row.className = "item date-item";
      var d = document.createElement("input"); d.type = "date"; d.value = e.date || ""; d.oninput = function () { e.date = d.value; };
      var t = document.createElement("input"); t.type = "text"; t.placeholder = "Что за день"; t.value = e.title || ""; t.oninput = function () { e.title = t.value; };
      var yl = document.createElement("label"); yl.className = "check";
      var y = document.createElement("input"); y.type = "checkbox"; y.checked = !!e.yearly; y.onchange = function () { e.yearly = y.checked; };
      yl.appendChild(y); yl.appendChild(document.createTextNode(" каждый год"));
      var rm = document.createElement("button"); rm.type = "button"; rm.className = "ghost small danger"; rm.textContent = "×"; rm.title = "Удалить дату";
      rm.onclick = function () { datesDraft.splice(i, 1); renderDates(); };
      row.appendChild(d); row.appendChild(t); row.appendChild(yl); row.appendChild(rm);
      list.appendChild(row);
    });
  }
  $("btn-adddate").addEventListener("click", function () { datesDraft.push({ id: newId("dt"), date: "", title: "", yearly: true }); renderDates(); var ins = $("dates-list").querySelectorAll("input[type=date]"); if (ins.length) ins[ins.length - 1].focus(); });

  /* ================= уведомления ================= */
  function notify(text) {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      if (!document.hidden && document.hasFocus()) return;
      var n = new Notification(K.short, { body: cleanSpeech(text).slice(0, 140), icon: K.portrait, tag: "kairen-" + K.charId });
      n.onclick = function () { try { window.focus(); } catch (e) {} n.close(); };
    } catch (e) {}
  }
  function askNotify() { try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) {} }

  /* ================= он пишет первым ================= */
  state.proBusy = false;
  function inQuiet(h, from, to) {
    if (isNaN(from) || isNaN(to) || from === to) return false;
    return from < to ? (h >= from && h < to) : (h >= from || h < to);
  }
  function hoursText(ms) {
    var h = Math.round(ms / 3600000);
    if (h < 24) return h + " ч";
    var d = Math.round(h / 24); return d + (d === 1 ? " день" : d < 5 ? " дня" : " дней");
  }
  function proCheck() {
    var s = getSettings();
    if (!s.pro || state.busy || call.on || !readyToTalk(s)) return;
    if (inputEl.value.trim() || !setEl.hidden) return;
    if (syncOn() && !sync.lastPull) return;           // сначала подтянем свежую переписку
    var h = state.history; if (h.length < 2) return;
    var last = h[h.length - 1];
    if (last.role === "assistant" && last.pro) return;    // уже написал первым и ждёт ответа
    var gap = Date.now() - (last.ts || 0);
    if (gap < s.proHours * 3600000) return;
    var now = new Date();
    if (inQuiet(now.getHours(), s.proFrom, s.proTo)) return;
    var t = today(), cnt = h.filter(function (m) { return m.pro && m.ts && new Date(m.ts).toDateString() === now.toDateString(); }).length;
    if (cnt >= s.proMax) return;
    if (overLimit()) return;
    var days = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
    var dl = datesPrompt(), today0 = dl.split("\n").filter(function (x) { return /^— Сегодня/.test(x); }).join(" ");
    var extra = "(Служебная пометка, не часть переписки и не показывай её: собеседница не писала уже " + hoursText(gap) + ". Сейчас " + days[now.getDay()] + ", " + fmtTime(now) + ". " +
      "Напиши первым, сам, без её реплики: в образе и в своей манере повествования, короче обычного, 1–3 абзаца. Продолжи сцену с того места, где вы остановились, или загляни к герою по-своему; можно спросить о дне самой собеседницы. " +
      "Не упрекай за молчание и не упоминай эту пометку." + (today0 ? " Сегодня у неё важный день: " + today0.replace(/^— Сегодня: /, "") + " — вспомни об этом." : "") + ")";
    requestReply({ pro: true, extra: extra });
  }
  setTimeout(proCheck, 8000);
  setInterval(function () { if (!document.hidden || ("Notification" in window && Notification.permission === "granted")) proCheck(); }, 5 * 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) setTimeout(proCheck, 4000); });

  /* ================= письма ================= */
  var lettersEl = $("letters"), letterCur = null;
  state.letterBusy = false;
  function getLetters() { var l = jget(LS.letters, []); return Array.isArray(l) ? l : []; }
  function setLetters(l) { jset(LS.letters, l); updateBadges(); }
  function updateBadges() {
    var hid = activeHero().id;
    var n = getLetters().filter(function (x) { return !x.read && (x.hero || "me") === hid; }).length;
    $("letters-badge").hidden = !n; $("letters-badge").textContent = n || "";
    $("menu-badge").hidden = !n;
    $("btn-settings").classList.toggle("warn", !syncOn());
  }
  function fmtDate(ts) { var d = new Date(ts); return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() + ", " + fmtTime(ts); }
  function renderLetters() {
    var list = $("letters-list"); list.innerHTML = "";
    var hid = activeHero().id;
    var ls = getLetters().filter(function (x) { return (x.hero || "me") === hid; }).sort(function (a, b) { return b.ts - a.ts; });
    if (!ls.length) { var p = document.createElement("p"); p.className = "hint"; p.textContent = "Писем пока нет. Нажми «Попросить письмо» — или подожди, " + K.short + " напишет сам."; list.appendChild(p); }
    ls.forEach(function (l) {
      var b = document.createElement("button"); b.type = "button"; b.className = "char-card letter-card" + (l.read ? "" : " unread");
      var tx = document.createElement("span"); tx.className = "char-txt";
      var nm = document.createElement("span"); nm.className = "char-name"; nm.textContent = l.title || "Письмо";
      var tg = document.createElement("span"); tg.className = "char-tag clamp"; tg.textContent = cleanSpeech(l.text).slice(0, 160);
      var mt = document.createElement("span"); mt.className = "char-meta"; mt.textContent = fmtDate(l.ts) + (l.read ? "" : " · новое");
      tx.appendChild(nm); tx.appendChild(tg); tx.appendChild(mt); b.appendChild(tx);
      b.onclick = function () { openLetter(l.id); };
      list.appendChild(b);
    });
  }
  function openLetters() { renderLetters(); $("letter-view").hidden = true; $("letters-list-box").hidden = false; lettersEl.hidden = false; }
  function openLetter(id) {
    var ls = getLetters(), l = ls.filter(function (x) { return x.id === id; })[0]; if (!l) return;
    letterCur = id;
    if (!l.read) { l.read = true; setLetters(ls); }
    $("letter-date").textContent = fmtDate(l.ts);
    $("letter-title").textContent = l.title || "Письмо";
    $("letter-text").innerHTML = renderText(l.text);
    $("letters-list-box").hidden = true; $("letter-view").hidden = false; lettersEl.hidden = false;
  }
  function requestLetter(manual) {
    var s = getSettings();
    if (state.letterBusy) return;
    if (!readyToTalk(s)) { if (manual) openSettings(true); return; }
    var msgs = state.history.filter(function (m) { return !isArt(m) && m.content; }).slice(-40);
    if (msgs.length < 3) { if (manual) showError("Пока рано для писем: сначала поговорите.", false); return; }
    state.letterBusy = true;
    var btn = $("btn-letter-new"); btn.disabled = true; btn.textContent = K.short + " пишет письмо…";
    var transcript = msgs.map(function (m) { return (m.role === "user" ? userName() + ": " : K.short + ": ") + m.content; }).join("\n\n");
    var prompt = "Ниже характер персонажа, его память и последние сцены с собеседницей.\n\nХАРАКТЕР:\n" + personaWithArc() +
      "\n\n" + heroPrompt() +
      (getMemory().trim() ? "\n\nЛЕТОПИСЬ:\n" + getMemory().trim() : "") +
      (getPlot().trim() ? "\n\nСЮЖЕТ ЭТОЙ ИСТОРИИ:\n" + getPlot().trim() : "") +
      (datesPrompt() ? "\n\nВАЖНЫЕ ДАТЫ:\n" + datesPrompt() : "") +
      "\n\nПОСЛЕДНИЕ СЦЕНЫ:\n" + transcript +
      "\n\nНапиши письмо от лица " + K.nameGen + " к " + (userName()) + ". Здесь он пишет сам, от первого лица, а не рассказчик. 150–300 слов, в языке и духе его эпохи и мира, тёмный роман: обращение, текст и подпись. " +
      "О том, что между ними сейчас, и о том, что он не сказал вслух; одна-две конкретные детали из последних сцен, без пересказа событий подряд. Не раскрывай тайны и виновных сюжета. Не упоминай ИИ. " +
      "Формат ответа: первая строка — короткий заголовок письма без кавычек, затем пустая строка и сам текст письма.";
    complete(s, prompt, 1100, 0.9).then(function (t) {
      if (!t) throw { empty: true };
      var lines = t.replace(/^\s+/, "").split("\n"), title = lines.shift().replace(/^[#*\s«"]+|[*»"\s]+$/g, "").slice(0, 80);
      var text = lines.join("\n").replace(/^\s+/, "");
      if (!text) { text = t; title = "Письмо"; }
      var ls = getLetters(); var l = { id: newId("lt"), ts: Date.now(), title: title, text: text, read: false, hero: activeHero().id }; ls.push(l); setLetters(ls);
      if (manual) openLetter(l.id); else { notify("Новое письмо: " + title); if (!lettersEl.hidden) renderLetters(); }
    }).catch(function (e) {
      if (manual) showError("Письмо не получилось" + (e && e.http ? ": " + friendlyError(e.http, e.body, null, s) : ". Попробуй ещё раз."), false);
    }).then(function () { state.letterBusy = false; btn.disabled = false; btn.textContent = "Попросить письмо"; afterSpend(); });
  }
  function maybeAutoLetter() {
    var s = getSettings();
    if (!s.lettersAuto || !readyToTalk(s) || state.busy) return;
    if (syncOn() && !sync.lastPull) return;
    var hidL = activeHero().id, ls = getLetters().filter(function (x) { return (x.hero || "me") === hidL; }), last = ls.reduce(function (m, x) { return Math.max(m, x.ts || 0); }, 0);
    if (last && Date.now() - last < 3 * 86400000) return;
    var fresh = state.history.filter(function (m) { return !isArt(m) && (m.ts || 0) > last; }).length;
    if (fresh < 12) return;
    requestLetter(false);
  }
  setTimeout(maybeAutoLetter, 15000);
  $("btn-letters").addEventListener("click", function () { closeMenu(); openLetters(); });
  $("letters-close").addEventListener("click", function () { lettersEl.hidden = true; stopSpeak(); });
  $("letter-back").addEventListener("click", function () { stopSpeak(); renderLetters(); $("letter-view").hidden = true; $("letters-list-box").hidden = false; });
  $("btn-letter-new").addEventListener("click", function () { requestLetter(true); });
  $("letter-speak").addEventListener("click", function () { var l = getLetters().filter(function (x) { return x.id === letterCur; })[0]; if (l) toggleSpeak(l.text, $("letter-speak")); });
  $("letter-del").addEventListener("click", function () {
    var id = letterCur;
    confirmBox("Удалить письмо?", "Письмо исчезнет на всех устройствах.", "Удалить", function () { setLetters(getLetters().filter(function (x) { return x.id !== id; })); stopSpeak(); renderLetters(); $("letter-view").hidden = true; $("letters-list-box").hidden = false; });
  });
  lettersEl.addEventListener("keydown", function (e) { if (e.key === "Escape") { lettersEl.hidden = true; stopSpeak(); } });

  /* ================= меню «ещё» ================= */
  var menuPop = $("menu-pop");
  function closeMenu() { menuPop.hidden = true; }
  $("btn-menu").addEventListener("click", function (e) { e.stopPropagation(); menuPop.hidden = !menuPop.hidden; });
  document.addEventListener("click", function (e) { if (!menuPop.hidden && !menuPop.contains(e.target)) closeMenu(); });
  ["btn-draw", "btn-world", "btn-sound"].forEach(function (id) { $(id).addEventListener("click", function () { if (id !== "btn-sound") closeMenu(); }); });
  $("btn-dates").addEventListener("click", function () { closeMenu(); openSettings(false); setTimeout(function () { $("dates-title").scrollIntoView({ block: "start" }); }, 50); });

  /* ================= подтверждение ================= */
  var confEl = $("confirm"), confYes = null;
  function confirmBox(title, text, yesLabel, onYes, check) {
    $("confirm-title").textContent = title; $("confirm-text").textContent = text; $("confirm-yes").textContent = yesLabel;
    $("confirm-check-box").hidden = !check; $("confirm-check").checked = false;
    if (check) $("confirm-check-text").textContent = check;
    confYes = onYes; confEl.hidden = false; $("confirm-no").focus();
  }
  $("confirm-no").addEventListener("click", function () { confEl.hidden = true; });
  $("confirm-yes").addEventListener("click", function () { confEl.hidden = true; var f = confYes; confYes = null; if (f) f($("confirm-check").checked); });
  confEl.addEventListener("keydown", function (e) { if (e.key === "Escape") confEl.hidden = true; });

  /* ================= истории ================= */
  var storiesEl = $("stories");
  function switchStory(id) {
    if (state.abort) state.abort.abort();
    stopSpeak(); hideError(); showTyping(false); setBusy(false);
    state.story = id; rememberStory(id);
    loadHistory();
    if (getMemIdx() > state.history.length) setMemIdx(state.history.length);
    if (!state.history.length) greet(); else renderAll();
  }
  function renderStories() {
    var list = $("story-list"); list.innerHTML = "";
    var hh = activeHero();
    var cap = document.createElement("p"); cap.className = "hint"; cap.style.margin = "0 0 6px"; cap.textContent = "Истории героя «" + hh.name + "». У каждого героя свои истории, память, письма и прогресс.";
    list.appendChild(cap);
    heroStories().forEach(function (st) {
      var row = document.createElement("div"); row.className = "item" + (st.id === state.story ? " current" : "");
      var name = document.createElement("input"); name.type = "text"; name.value = st.name; name.title = "Название (можно переименовать)";
      name.addEventListener("change", function () {
        var v = name.value.trim(); if (!v) { name.value = st.name; return; }
        var a = getStories(); a.forEach(function (x) { if (x.id === st.id) x.name = v; }); setStories(a); renderAll();
      });
      var n = jget(storyKey("history", st.id), []).length;
      var meta = document.createElement("span"); meta.className = "meta"; meta.textContent = st.id === state.story ? "сейчас" : n + " сообщ.";
      var open = document.createElement("button"); open.type = "button"; open.className = "ghost small"; open.textContent = "Открыть";
      open.disabled = st.id === state.story;
      open.onclick = function () { switchStory(st.id); storiesEl.hidden = true; inputEl.focus(); };
      var restart = document.createElement("button"); restart.type = "button"; restart.className = "ghost small"; restart.textContent = "Заново";
      restart.title = "Стереть переписку и сюжет этой истории";
      restart.onclick = function () {
        confirmBox("Начать «" + st.name + "» заново?", "Переписка и сюжет этой истории будут стёрты. Летопись о тебе, книга мира и другие истории останутся.", "Да, начать заново", function (alsoMem) {
          lsDel(storyKey("history", st.id)); lsDel(storyKey("plot", st.id)); lsDel(storyKey("memIdx", st.id));
          if (alsoMem) lsSet(memKey(storyHero(st)), "");
          if (st.id === state.story) switchStory(st.id);
          renderStories();
        }, "Стереть и летопись о тебе (иначе он будет тебя помнить)");
      };
      var del = document.createElement("button"); del.type = "button"; del.className = "ghost small danger"; del.textContent = "Удалить";
      del.onclick = function () {
        var all = heroStories();
        if (all.length < 2) { showError("Это единственная история этого героя. Её можно начать заново, но не удалить.", false); return; }
        confirmBox("Удалить «" + st.name + "»?", "История и её переписка будут стёрты с этого компьютера.", "Удалить", function () {
          lsDel(storyKey("history", st.id)); lsDel(storyKey("plot", st.id)); lsDel(storyKey("memIdx", st.id));
          setStories(getStories().filter(function (x) { return x.id !== st.id; }));
          var rest = heroStories();
          if (st.id === state.story) switchStory(rest[rest.length - 1].id);
          renderStories();
        });
      };
      var mv = document.createElement("select"); mv.className = "story-hero"; mv.title = "Чья это история";
      heroList().forEach(function (h) { var o = document.createElement("option"); o.value = h.id; o.textContent = h.id === storyHero(st) ? (h.label || h.name) : "→ " + (h.label || h.name); mv.appendChild(o); });
      mv.value = storyHero(st);
      mv.onchange = function () {
        var to = mv.value, toH = getHero(to);
        var a = getStories(); a.forEach(function (x) { if (x.id === st.id) x.hero = to; }); setStories(a);
        if (st.id === state.story) { var rest = heroStories(); switchStory(rest.length ? rest[rest.length - 1].id : storyForHero(hh.id)); }
        toast("«" + st.name + "» теперь история героя «" + (toH ? toH.name : to) + "».");
        renderStories(); renderAll();
      };
      row.appendChild(name); row.appendChild(meta); row.appendChild(open); row.appendChild(restart); row.appendChild(del); row.appendChild(mv);
      list.appendChild(row);
    });
  }
  /* ================= отношения между историями ================= */
  // При «Новой истории» отношения (близость, доверие, прозвища, недосказанное) переходят в новую историю
  // такими, какими были в конце прежней, а сюжет и обстановка начинаются заново. Запись своя для персонажа и героя.
  var REL_KEEP_MAX = 1800;
  function relKey(heroId) { return CP + "relation." + (heroId || "me"); }
  function relCarryOn() { return lsGet(CP + "relCarry", "1") !== "0"; }
  function getRel(heroId) { var r = jget(relKey(heroId), null); return r && typeof r.text === "string" && r.text.trim() ? r : null; }
  function relationFor() {
    if (!relCarryOn()) return null;
    var r = getRel(activeHero().id);
    if (!r) return null;
    if (r.from && r.from.indexOf(state.story) >= 0) return null;   // в самих прежних историях это и так видно из переписки
    return r;
  }
  function relPrompt(r) {
    var h = activeHero();
    return "\n\nОТНОШЕНИЯ, КОТОРЫЕ СЛОЖИЛИСЬ В ПРОШЛЫХ ИСТОРИЯХ (" + K.nameGen + " и " + h.name + "):\n" + r.text.trim() +
      "\nЭто состояние ваших отношений на конец прошлых историй. Оно продолжается: помни близость, доверие, прозвища, привычки и недосказанное, веди себя с ней так, как они сложились. " +
      "Но сюжет, место действия и ситуация в этой истории НОВЫЕ: не пересказывай прежний сюжет, не возвращайся к его событиям и местам, пока она сама о них не заговорит, и не считай эту историю продолжением прежней.";
  }
  function heroesInHistory(hist) {
    var cnt = {};
    hist.forEach(function (m) { if (m.role === "user" && !isArt(m) && m.content) { var id = m.hero || "me"; cnt[id] = (cnt[id] || 0) + 1; } });
    return Object.keys(cnt).filter(function (id) { return cnt[id] >= 3 && getHero(id); }).sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 2);
  }
  function relSummarize(s, heroId, hist, plot, oldRel) {
    var h = getHero(heroId) || activeHero();
    var tail = hist.filter(function (m) { return !isArt(m) && m.content; }).slice(-70);
    var transcript = tail.map(function (m) {
      var who = m.role === "user" ? ((getHero(m.hero || "me") || h).name) : K.short;
      return who + ": " + String(m.content).replace(/\s+/g, " ").slice(0, 450);
    }).join("\n");
    var prompt =
      "Ты ведёшь короткую запись об ОТНОШЕНИЯХ между двумя героями ролевой истории: " + K.nameGen + " и " + h.name + (h.pronouns ? " (" + h.pronouns + ")" : "") + ". " +
      "Ниже прежняя запись (может быть пустой), краткий сюжет только что законченной истории и её концовка. Перепиши запись ЦЕЛИКОМ так, чтобы она описывала отношения в КОНЦЕ этой истории и сохраняла всё важное из прежней записи.\n" +
      "Пиши по-русски, короткими пунктами, не длиннее 220 слов, строго по плану:\n" +
      "1) Кто они друг другу сейчас.\n2) Близость и доверие: насколько они близки, что было между ними (без графических подробностей), кто кому что позволяет.\n" +
      "3) Ключевые события, повлиявшие на отношения (по одному короткому предложению каждое, это не пересказ сюжета).\n4) Прозвища, обращения, привычки, ритуалы, шутки.\n" +
      "5) Нерешённые чувства, обиды, обещания, недосказанное.\n6) Как " + K.short + " относится к " + h.name + " и каким тоном с ней говорит.\n" +
      "Ничего не выдумывай, не пересказывай сюжет, не пиши названия мест и имена второстепенных героев без необходимости.\n\n" +
      "ПРЕЖНЯЯ ЗАПИСЬ:\n" + (oldRel ? oldRel.text : "(пусто)") + "\n\nСЮЖЕТ ЗАКОНЧЕННОЙ ИСТОРИИ:\n" + (plot && plot.trim() ? plot.trim() : "(не записан)") + "\n\nКОНЦОВКА ПЕРЕПИСКИ:\n" + transcript;
    return Promise.race([complete(s, prompt, 750, 0.3), new Promise(function (_, rej) { setTimeout(function () { rej({ timeout: true }); }, 45000); })]);
  }
  function renderRel() {
    var box = $("rel-box"); if (!box) return;
    var h = activeHero(), r = getRel(h.id);
    $("rel-carry").checked = relCarryOn();
    $("rel-title").textContent = "Отношения: " + K.short + " и " + h.name;
    var txt = $("rel-text");
    if (r) {
      txt.textContent = r.text.trim();
      $("rel-meta").textContent = "Обновлено " + new Date(r.ts || Date.now()).toLocaleDateString("ru-RU") + (r.count ? ", из историй: " + r.count : "") + ". Это переходит в каждую новую историю.";
    } else {
      txt.textContent = "";
      $("rel-meta").textContent = "Пока ничего не перенесено. Запись появится, когда ты начнёшь новую историю после разговора с " + K.forms.ins + ".";
    }
    $("rel-show").hidden = !r; $("rel-reset").hidden = !r; txt.hidden = !r;
    txt.classList.add("clamp");
    $("rel-show").textContent = "Показать целиком";
  }
  $("rel-carry").addEventListener("change", function () { lsSet(CP + "relCarry", this.checked ? "1" : "0"); });
  $("rel-show").addEventListener("click", function () { var t = $("rel-text"); var c = t.classList.toggle("clamp"); this.textContent = c ? "Показать целиком" : "Свернуть"; });
  $("rel-reset").addEventListener("click", function () {
    var h = activeHero();
    confirmBox("Сбросить отношения?", "Новые истории начнутся без памяти о том, как сложились отношения между " + K.forms.ins + " и " + h.name + ". Прежние переписки не пострадают.", "Сбросить", function () {
      lsDel(relKey(h.id)); renderRel(); toast("Отношения сброшены.");
    });
  });
  var relBusy = false;

  function pastPlots() {
    var out = [];
    getStories().forEach(function (st) {
      if (st.id === state.story) return;
      var p = lsGet(storyKey("plot", st.id), "");
      if (p && p.trim()) out.push(st.name + ": " + p.trim().slice(0, 500));
    });
    return out.join("\n\n");
  }
  function pastArcs(exceptId) {
    var out = [];
    getStories().forEach(function (st) {
      if (st.id === exceptId) return;
      var arc = getArc(st.id).trim();
      if (arc) out.push("— «" + st.name + "»: " + arc.split("\n").slice(0, 3).join(" ").slice(0, 400));
    });
    return out.join("\n");
  }
  function arcPrompt(storyId) {
    var r = relCarryOn() ? getRel(activeHero().id) : null;
    var past = pastArcs(storyId), plots = pastPlots();
    return "Ты придумываешь сюжет новой истории для ролевого чата с этим персонажем. Ниже его полное описание, в нём есть сюжет первой истории.\n\n" + getPersona() + "\n\n" +
      heroPrompt() + "\n\n" +
      (r ? "Отношения персонажа с героем после прошлых историй (новый сюжет их учитывает и продолжает):\n" + r.text.trim() + "\n\n" : "") +
      (past ? "СЮЖЕТЫ ДРУГИХ ИСТОРИЙ (не повторяй их):\n" + past + "\n\n" : "") +
      (plots ? "Что происходило в прошлых историях:\n" + plots + "\n\n" : "") +
      "Придумай СОВЕРШЕННО НОВЫЙ сюжет: другая завязка, другая тайна или угроза, другой виновник, другие второстепенные персонажи и места. Не повторяй сюжет из описания (его события, людей, улики, виновника) и сюжеты других историй. Жанр может быть другим внутри того же мира и тона (интрига, опасность, соблазн, тайна, месть, бегство, чужая игра), не обязательно расследование убийства. Персонаж, его характер, мир, эпоха и место те же. Оба героя взрослые, романтика и страсть остаются частью сюжета.\n\n" +
      "Оформи строго так, по-русски, без вступлений и пояснений:\n" +
      "СЮЖЕТ «Название» (держись его, веди по главам)\nЗавязка. (3–5 предложений: с чего начинается и почему герой рядом с персонажем)\n" +
      "ИСТИНА (знаешь только ты, рассказчик; не раскрывай, пока герой сам не докажет её уликами). (кто и что на самом деле стоит за событиями и зачем)\n" +
      "ГЛАВЫ (переходи к следующей, когда сыграны её ключевые события, обычно не раньше чем через 20–30 ответов):\nГлава 1. «…» … Глава 2. «…» … Глава 3. «…» (поворот) … Глава 4. «…» (финал и выбор героя)\n" +
      "УЛИКИ (не чаще одной за 3–5 ответов, показывай предметом и деталью):\n1. … 2. … 3. … 4. … 5. … 6. … 7. …\n" +
      "ВТОРОСТЕПЕННЫЕ (действуют сами, у каждого своя цель): 4–5 персонажей с именем, возрастом, ролью и тайной.\n" +
      "ПОВОРОТ. (что переворачивает историю в середине)\n" +
      "РАЗВЯЗКИ (зависят от выбора героя): А. … Б. …\n" +
      "Объём 700–1100 слов. Имена и детали в духе мира персонажа.";
  }
  function generateFreshOpening(storyId, withArc) {
    var s = getSettings();
    if (!readyToTalk(s) || isOR(s)) { toast("Новая история началась со стандартного начала и прежнего сюжета: чтобы придумать новые, нужен ключ ProxyAPI.", 7000); return; }
    // стандартное начало не показываем: пока придумывается новое, в истории пусто и ввод ждёт
    state.history = []; renderAll();
    var pending = true;
    state.opening = storyId;
    setBusy(true); showTyping(true, withArc ? "придумывает сюжет…" : "придумывает начало…");
    state.abort = { abort: function () { clearTimeout(timer); fallback(""); } };
    function done() {
      if (!pending) return; pending = false; state.opening = null; if (state.abort && !state.abort.signal) state.abort = null;
      if (state.story === storyId) { showTyping(false); setBusy(false); }
    }
    function fallback(msg) {
      done();
      if (state.story === storyId && (!state.history.length || (state.history.length === 1 && state.history[0].content === K.firstMessage))) { greet(); }
      if (msg && state.story === storyId) showError(msg, false);
    }
    var timer = setTimeout(function () { fallback("Модель думает слишком долго, история началась со стандартного начала" + (getArc(storyId) ? "." : " и прежнего сюжета.") + " Можно создать её ещё раз или сменить модель."); }, withArc ? 240000 : 90000);
    var lastText = "";
    var arcStep = withArc ? completeStream(s, arcPrompt(storyId), 3200, 1.0, function (t) {
      lastText = t; if (pending && state.story === storyId) showTyping(true, "придумывает сюжет… " + Math.min(99, Math.round(t.length / 55)) + "%");
    }).then(function (arc) {
      arc = stripMarks(String(arc || "").trim()).replace(/^```[a-z]*\s*|```$/g, "").trim();
      if (arc.length < 600 || !/ГЛАВ/i.test(arc)) throw { badArc: true, got: arc };
      if (arc.indexOf("СЮЖЕТ") !== 0) arc = "СЮЖЕТ «" + (currentStory() ? currentStory().name : "Новая история") + "» (держись его, веди по главам)\n" + arc;
      if (!pending) return;
      lsSet(storyKey("arc", storyId), arc);
      if (state.story === storyId) showTyping(true, "придумывает начало…");
    }) : Promise.resolve();
    arcStep.then(function () {
      if (!pending) return null;
      var r = relCarryOn() ? getRel(activeHero().id) : null;
      var prompt =
        "Ты пишешь первое сообщение истории для ролевого чата. Ниже описание персонажа и сюжета этой истории:\n\n" + personaWithArc(storyId) + "\n\n" +
        heroPrompt() + "\n\n" +
        "НАЧАЛО ПЕРВОЙ ИСТОРИИ (им уже начинали, НЕ повторяй его сцену, место, время, реплики и фразы):\n" + K.firstMessage + "\n\n" +
        (r ? "Отношения с героем после прошлых историй (учитывай их):\n" + r.text.trim() + "\n\n" : "") +
        (getArc(storyId) ? "Напиши стартовую сцену главы 1 этого сюжета: завязку, как она описана в разделе «СЮЖЕТ». " :
          "Придумай другую стартовую сцену той же завязки (начало первой главы сюжета): другое место, время суток, повод встречи, первое действие и первую реплику персонажа. ") +
        "Пиши строго в манере персонажа из описания: рассказчик романа, о персонаже в третьем лице, о герое на «ты», 3–5 абзацев, 180–300 слов, с обстановкой, звуками, запахами и прямой речью через тире, закончи зацепкой. " +
        "Выведи только текст сообщения. Не раскрывай ИСТИНУ, не упоминай, что история новая, не пиши заголовков и пояснений, не называй себя ИИ.";
      return completeStream(s, prompt, 1100, 0.95);
    }).then(function (text) {
      if (text === null) return;
      clearTimeout(timer);
      text = stripMarks(String(text || "").trim());
      if (text.length < 120 || isGarbage(text)) throw { empty: true };
      if (!pending) return;
      done();
      if (state.story !== storyId) { jset(storyKey("history", storyId), [{ role: "assistant", content: text, ts: Date.now() }]); return; }
      state.history = [{ role: "assistant", content: text, ts: Date.now() }];
      saveHistory(); renderAll(); inputEl.focus();
      if (withArc && getArc(storyId)) toast("Новый сюжет и начало готовы.");
    }).catch(function (e) {
      clearTimeout(timer);
      if (!pending) return;
      var why = e && e.badArc ? (e.got ? "модель ответила не сюжетом: «" + String(e.got).replace(/\s+/g, " ").slice(0, 140) + "…»" : "модель вернула пустой ответ")
        : callErrText(e, s, "ошибка").replace(/^ошибка\s*\((код \d+)\):\s*/, "$1: ").replace(/^ошибка:?\s*/, "").replace(/\.$/, "");
      if (e && e.badArc) fallback("Не получилось придумать новый сюжет (" + why + "). История пошла по прежнему. Можно создать её ещё раз или сменить модель.");
      else fallback("Не получилось придумать " + (withArc && !getArc(storyId) ? "сюжет" : "начало") + " (" + why + "). История началась со стандартного" + (getArc(storyId) ? ", но сюжет у неё новый." : ".") + " Можно создать её ещё раз.");
    });
  }

  function newStory() {
    if (relBusy) return;
    var name = $("new-story").value.trim() || ("История " + (heroStories().length + 1));
    var newArcWanted = !$("new-arc") || $("new-arc").checked;
    var oldId = state.story, oldHist = state.history.slice(), oldPlot = getPlot();
    function create(note) {
      var id = newId("s"), a = getStories(); a.push({ id: id, name: name, created: Date.now(), hero: activeHero().id }); setStories(a);
      $("new-story").value = "";
      switchStory(id); storiesEl.hidden = true; inputEl.focus();
      if (note) toast(note, 9000);
      if (heroStories().length > 1) generateFreshOpening(id, newArcWanted);
    }
    var heroIds = relCarryOn() ? heroesInHistory(oldHist) : [];
    var s = getSettings();
    if (!heroIds.length) { create(relCarryOn() && getRel(activeHero().id) ? "Новая история началась. Отношения с прошлых историй продолжаются (их можно сбросить в «Историях»)." : ""); return; }
    if (!readyToTalk(s) || isOR(s)) { create("Новая история началась. Отношения не обновлены: нужен ключ ProxyAPI. Если запись уже была, она продолжается."); return; }
    relBusy = true; $("btn-newstory").disabled = true;
    var wait = $("story-wait"); wait.hidden = false; wait.textContent = "Переношу отношения из прошлой истории…";
    var done = 0, failed = [];
    heroIds.reduce(function (p, hid) {
      return p.then(function () {
        var old = getRel(hid);
        return relSummarize(s, hid, oldHist, oldPlot, old).then(function (text) {
          text = String(text || "").trim().slice(0, REL_KEEP_MAX);
          if (text.length < 40) throw { empty: true };
          var from = ((old && old.from) || []).concat([oldId]).filter(function (x, i, arr) { return arr.indexOf(x) === i; });
          jset(relKey(hid), { text: text, ts: Date.now(), from: from, count: from.length });
          done++;
        }).catch(function (e) { failed.push(hid); });
      });
    }, Promise.resolve()).then(function () {
      relBusy = false; $("btn-newstory").disabled = false; wait.hidden = true;
      var note = done ? "Новая история началась. Отношения перенесены из прошлой, сюжет новый." + (failed.length ? " Для одного героя обновить не вышло, у него осталась прежняя запись." : "")
        : "Новая история началась. Отношения обновить не получилось" + (getRel(activeHero().id) ? ", продолжаются по прежней записи." : ".") + " Можно попробовать снова позже.";
      create(note); renderRel();
    });
  }
  $("btn-stories").addEventListener("click", function () { renderStories(); renderRel(); if ($("pace")) $("pace").value = getPace(); storiesEl.hidden = false; });
  if ($("pace")) $("pace").addEventListener("change", function () { lsSet("kairen.pace", this.value); toast("Темп истории: " + this.options[this.selectedIndex].text.toLowerCase() + "."); });
  $("hunger").addEventListener("click", function (e) {
    e.stopPropagation(); e.preventDefault();
    var v = window.prompt("Голод " + K.forms.gen + " в этой истории, от 0 до 100 %:", String(getHunger()));
    if (v === null) return;
    v = parseInt(String(v).replace(/[^\d]/g, ""), 10);
    if (!isNaN(v)) { setHunger(v); toast("Голод: " + getHunger() + "%"); }
  });
  $("stories-close").addEventListener("click", function () { storiesEl.hidden = true; });
  $("btn-newstory").addEventListener("click", newStory);
  $("new-story").addEventListener("keydown", function (e) { if (e.key === "Enter") newStory(); });
  storiesEl.addEventListener("keydown", function (e) { if (e.key === "Escape") storiesEl.hidden = true; });

  /* ================= книга мира: окно ================= */
  var worldEl = $("world"), worldDraft = [];
  function renderWorld() {
    var list = $("world-list"); list.innerHTML = "";
    if (!worldDraft.length) { var p = document.createElement("p"); p.className = "hint"; p.textContent = "Пока пусто. Например: «Северная башня — заброшенная обсерватория, где хранятся запретные свитки»."; list.appendChild(p); }
    worldDraft.forEach(function (e, i) {
      var card = document.createElement("div"); card.className = "wcard";
      var top = document.createElement("div"); top.className = "row";
      var title = document.createElement("input"); title.type = "text"; title.placeholder = "Название: место, персонаж, правило"; title.value = e.title || "";
      title.oninput = function () { e.title = title.value; };
      var rm = document.createElement("button"); rm.type = "button"; rm.className = "ghost small danger"; rm.textContent = "×"; rm.title = "Удалить запись";
      rm.onclick = function () { worldDraft.splice(i, 1); renderWorld(); };
      top.appendChild(title); top.appendChild(rm);
      var keys = document.createElement("input"); keys.type = "text"; keys.placeholder = "Ключевые слова через запятую (башня, обсерватория)"; keys.value = e.keys || "";
      keys.oninput = function () { e.keys = keys.value; };
      var text = document.createElement("textarea"); text.rows = 3; text.placeholder = "Что " + K.forms.dat + " нужно знать об этом"; text.value = e.text || "";
      text.oninput = function () { e.text = text.value; };
      var al = document.createElement("label"); al.className = "check";
      var cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!e.always; cb.onchange = function () { e.always = cb.checked; };
      al.appendChild(cb); al.appendChild(document.createTextNode(" всегда"));
      card.appendChild(top); card.appendChild(keys); card.appendChild(text); card.appendChild(al);
      list.appendChild(card);
    });
  }
  $("btn-world").addEventListener("click", function () { worldDraft = JSON.parse(JSON.stringify(getWorld())); renderWorld(); worldEl.hidden = false; });
  $("btn-addworld").addEventListener("click", function () { worldDraft.push({ id: newId("w"), title: "", keys: "", text: "", always: false }); renderWorld(); var t = $("world-list").querySelectorAll(".wcard input[type=text]"); if (t.length) t[t.length - 2].focus(); });
  $("world-close").addEventListener("click", function () { worldEl.hidden = true; });
  $("world-save").addEventListener("click", function () {
    jset(LS.world, worldDraft.filter(function (e) { return (e.title && e.title.trim()) || (e.text && e.text.trim()); }));
    worldEl.hidden = true;
  });
  worldEl.addEventListener("keydown", function (e) { if (e.key === "Escape") worldEl.hidden = true; });

  /* ================= резервная копия ================= */
  function exportData() {
    var keys = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf("kairen.") === 0 && k !== LS.key && k.indexOf("kairen.sync.") !== 0) keys[k] = localStorage.getItem(k);
    }
    return mediaAll().then(function (media) {
      var blob = new Blob([JSON.stringify({ app: "kairen", version: 3, date: new Date().toISOString(), data: keys, media: media })], { type: "application/json" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "kairen-backup-" + today() + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      lsSet(LS.lastBackup, today());
      updateBackupHint();
    });
  }
  function importData(file) {
    readText(file).then(function (txt) {
      var j = JSON.parse(txt);
      if (!j || j.app !== "kairen" || !j.data) throw new Error("not kairen");
      confirmBox("Загрузить копию?", "Всё, что сейчас есть в приложении (истории, летопись, книга мира, картинки), заменится содержимым копии от " + String(j.date || "").slice(0, 10) + ". Ключ останется.", "Загрузить", function () {
        var key = lsGet(LS.key, "");
        var drop = [];
        for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf("kairen.") === 0 && k.indexOf("kairen.sync.") !== 0 && k !== "kairen.deviceId") drop.push(k); }
        drop.forEach(lsDel);
        Object.keys(j.data).forEach(function (k) { if (k.indexOf("kairen.") === 0 && k !== LS.key && k.indexOf("kairen.sync.") !== 0 && k !== "kairen.deviceId") lsSet(k, j.data[k]); });
        if (key) lsSet(LS.key, key);
        mediaClear().then(function () {
          return (j.media || []).reduce(function (p, m) { return p.then(function () { return mediaPut(m.id, m.data); }); }, Promise.resolve());
        }).then(function () { location.reload(); });
      });
    }).catch(function () { showError("Это не похоже на копию приложения. Выбери файл kairen-backup-….json.", false); });
  }
  function readText(f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsText(f); }); }
  function maybeAutoBackup() {
    var s = getSettings();
    if (!s.autoBackup || lsGet(LS.lastBackup, "") === today()) return;
    var talked = getStories().some(function (st) { return jget(storyKey("history", st.id), []).length > 1; });
    if (talked) exportData();
  }
  function updateBackupHint() {
    var lb = lsGet(LS.lastBackup, "");
    $("backup-hint").textContent = "В копию входят все истории, летопись, книга мира, фото и рисунки. Ключа в ней нет." + (lb ? " Последняя копия: " + lb.split("-").reverse().join(".") + "." : " Копий ещё не было.");
  }
  $("btn-export").addEventListener("click", exportData);
  $("btn-import").addEventListener("click", function () { $("file-import").click(); });
  $("file-import").addEventListener("change", function () { if (this.files && this.files[0]) importData(this.files[0]); this.value = ""; });

  /* ================= настройки ================= */
  var setEl = $("settings"), fKey = $("f-key"), fModel = $("f-model"), fSel = $("f-model-select"), fNotes = $("f-notes"), fTemp = $("f-temp"), fHist = $("f-hist"), formMsg = $("form-msg");
  var fProv = $("f-provider"), fUrl = $("f-url"), fMem = $("f-memory"), fPlot = $("f-plot"), fVoice = $("f-voice"), fAuto = $("f-autovoice"), fRate = $("f-rate");
  var fPitch = $("f-pitch");
  var fPersona = $("f-persona"), fGhTok = $("f-ghtoken"), fGhRepo = $("f-ghrepo");
  var fVision = $("f-vision"), fImg = $("f-imgmodel"), fMicSend = $("f-micsend"), fVol = $("f-volume"), fLimit = $("f-daylimit"), fAutoB = $("f-autobackup");
  K.models.forEach(function (m) { var o = document.createElement("option"); o.value = m.id; o.textContent = m.label; fSel.appendChild(o); });
  var custom = document.createElement("option"); custom.value = ""; custom.textContent = "Другая модель (впиши id ниже)"; fSel.appendChild(custom);

  var KEY_HINTS = {
    proxyapi: "Ключ создаётся на <b>console.proxyapi.ru</b> → <b>Ключи API</b> → <b>Создать новый ключ API</b>. Баланс пополняется там же, в разделе <b>Биллинг</b>, в рублях. Ключ хранится только на этом устройстве.",
    openrouter: "Из России OpenRouter с лета 2026 не принимает ни оплату, ни запросы. Если ты не в России: <b>openrouter.ai</b> → <b>Keys</b> → <b>Create Key</b>."
  };
  function modelHint() {
    var p = fProv.value, txt;
    if (p === "custom") txt = "Впиши id модели так, как его называет твой сервис (в LM Studio и Ollama — имя загруженной модели).";
    else if (p === "proxyapi") txt = "Цены в рублях — в каталоге proxyapi.ru/models; там же можно скопировать id любой модели (кнопка «Копировать слаг»).";
    else txt = "Свой id модели можно скопировать на openrouter.ai/models.";
    $("model-hint").textContent = txt;
  }
  function syncSelect() { var has = K.models.some(function (x) { return x.id === fModel.value.trim(); }); fSel.value = has ? fModel.value.trim() : ""; modelHint(); }
  function syncProvider() {
    var p = fProv.value, c = p === "custom";
    $("custom-url-box").hidden = !c;
    $("key-label").textContent = c ? "Ключ API (если сервис его требует)" : p === "proxyapi" ? "Ключ ProxyAPI" : "Ключ OpenRouter";
    fKey.placeholder = c ? "для LM Studio и Ollama можно оставить пустым" : p === "proxyapi" ? "sk-…" : "sk-or-v1-…";
    $("key-hint").hidden = c;
    if (!c) $("key-hint").innerHTML = KEY_HINTS[p];
    $("spend-hint").hidden = p !== "proxyapi";
    modelHint();
  }
  fProv.addEventListener("change", syncProvider);
  fSel.addEventListener("change", function () { if (fSel.value) fModel.value = fSel.value; else fModel.focus(); modelHint(); });
  fModel.addEventListener("input", syncSelect);
  $("btn-showkey").addEventListener("click", function () { var show = fKey.type === "password"; fKey.type = show ? "text" : "password"; this.textContent = show ? "Скрыть" : "Показать"; });
  $("btn-balance").addEventListener("click", function () { $("spend-line").textContent = "Проверяю…"; fetchBalance().then(showSpend); });
  fVol.addEventListener("input", function () { lsSet(LS.volume, fVol.value); if (audio && lsGet(LS.soundOn, "0") === "1") audio.master.gain.setTargetAtTime(parseFloat(fVol.value) * 0.6, audio.ctx.currentTime, 0.2); });

  function fillVoices(selected) {
    fVoice.innerHTML = "";
    var vs = ruVoices();
    if (!synth || !vs.length) { var o = document.createElement("option"); o.value = ""; o.textContent = synth ? "Голоса ещё загружаются…" : "Этот браузер не умеет читать вслух"; fVoice.appendChild(o); return; }
    var chosen = pickVoice(selected);
    vs = vs.slice().sort(function (a, b) { return (isMale(b) ? 1 : 0) - (isMale(a) ? 1 : 0); });
    var anyMale = vs.some(isMale);
    $("voice-male-hint").hidden = anyMale;
    vs.forEach(function (v) {
      var o = document.createElement("option"); o.value = v.name;
      o.textContent = v.name.replace(/^Microsoft\s+/, "").replace(/\s*-\s*Russian.*$/, "") + (isMale(v) ? " — мужской" : FEMALE.test(v.name) ? " — женский" : "");
      if (chosen && v.name === chosen.name) o.selected = true;
      fVoice.appendChild(o);
    });
  }
  if (synth && synth.addEventListener) synth.addEventListener("voiceschanged", function () { if (!setEl.hidden) fillVoices(fVoice.value || getSettings().voice); });
  $("btn-testvoice").addEventListener("click", function () {
    speakText(K.testVoice + ", " + userName() + ".", null, { voice: fVoice.value, rate: parseFloat(String(fRate.value).replace(",", ".")) || 1, pitch: parseFloat(fPitch.value) || 0.7 });
  });

  function syncTtsBox() { var n = $("f-tts").value === "neural"; $("neural-box").hidden = !n; $("system-voice-box").hidden = n; }
  $("f-tts").addEventListener("change", syncTtsBox);
  $("btn-testneural").addEventListener("click", function () {
    var s = getSettings();
    if (!readyToTalk(s) || isOR(s)) { showError("Нейросетевой голос работает через ProxyAPI: сначала вставь ключ.", false); return; }
    var prevModel = lsGet(LS.ttsModel, ""), mdl = $("f-ttsmodel").value.trim();
    if (mdl) lsSet(LS.ttsModel, mdl);
    var prevMode = lsGet(LS.ttsMode, ""); lsSet(LS.ttsMode, "neural");
    neural.warned = false;
    speakText(cleanSpeech(K.testVoice) + ", " + userName() + ".", $("btn-testneural"), { ttsVoice: $("f-ttsvoice").value });
    if (prevMode) lsSet(LS.ttsMode, prevMode); else lsDel(LS.ttsMode);
    if (mdl) { if (prevModel) lsSet(LS.ttsModel, prevModel); else lsDel(LS.ttsModel); }
  });
  $("f-pro").addEventListener("change", function () { if (this.checked) askNotify(); });
  function openSettings(first) {
    var s = getSettings();
    $("f-tts").value = s.ttsMode; $("f-ttsvoice").value = s.ttsVoice; $("f-ttsmodel").value = s.ttsModel; $("f-sttmodel").value = s.sttModel; syncTtsBox();
    $("f-pro").checked = s.pro; $("f-pro-hours").value = s.proHours; $("f-pro-max").value = s.proMax;
    $("f-pro-from").value = isNaN(s.proFrom) ? 23 : s.proFrom; $("f-pro-to").value = isNaN(s.proTo) ? 9 : s.proTo; $("f-letters-auto").checked = s.lettersAuto;
    datesDraft = JSON.parse(JSON.stringify(getDates())); renderDates();
    $("f-synccode").value = "";
    fProv.value = s.provider; if (!fProv.value) fProv.value = "proxyapi"; fUrl.value = s.url;
    fKey.value = s.key; fModel.value = s.model; fVision.value = s.vision; fImg.value = s.imgModel; loadImageCatalog(s);
    fNotes.value = s.notes; fTemp.value = isNaN(s.temp) ? 0.9 : s.temp; fHist.value = s.hist;
    fMem.value = getMemory(); fPlot.value = getPlot(); fAuto.checked = s.autoVoice; fRate.value = s.rate; fPitch.value = s.pitch; fMicSend.checked = s.micSend;
    fVol.value = s.volume; fLimit.value = s.dayLimit || 0; fAutoB.checked = s.autoBackup;
    fPersona.value = getPersona(); renderHeroSelect();
    fGhTok.value = lsGet(LS.syncToken, ""); fGhRepo.value = lsGet(LS.syncRepo, "") || "kairen-data";
    setSyncStatus(syncOn() ? (sync.status || "Синхронизация подключена: " + lsGet(LS.syncOwner, "") + "/" + lsGet(LS.syncRepo, "") + ".") : "Синхронизация не подключена.");
    fillVoices(s.voice); syncProvider(); syncSelect(); showSpend(); updateBackupHint();
    formMsg.hidden = !first;
    if (first) formMsg.textContent = "Чтобы начать разговор, вставь ключ ProxyAPI (или выбери другой сервис).";
    setEl.hidden = false; (first ? fKey : fModel).focus();
    if (!first) fetchBalance().then(showSpend);
  }
  function closeSettings() { setEl.hidden = true; inputEl.focus(); }
  function num(v, d, lo, hi) { var n = parseFloat(String(v).replace(",", ".")); if (isNaN(n)) n = d; return Math.max(lo, Math.min(hi, n)); }
  function saveSettings() {
    var prov = fProv.value, url = fUrl.value.trim(), key = fKey.value.trim(), model = fModel.value.trim();
    if (prov !== "custom" && !key) { formMsg.hidden = false; formMsg.textContent = "Вставь ключ: без него " + K.short + " не сможет ответить."; fKey.focus(); return; }
    if (prov === "custom" && !/^https?:\/\//i.test(url)) { formMsg.hidden = false; formMsg.textContent = "Впиши адрес сервиса целиком, начиная с http:// или https://."; fUrl.focus(); return; }
    var keyChanged = key !== lsGet(LS.key, "");
    lsSet(LS.provider, prov); lsSet(LS.url, url); lsSet(LS.key, key);
    lsSet(LS.model, model || K.defaultModel); lsSet(LS.vision, fVision.value.trim() || DEFAULT_VISION); lsSet(LS.imgModel, fixImageModel(fImg.value));
    lsSet(LS.notes, fNotes.value);
    if (fPersona.value.trim() && fPersona.value !== getPersona()) lsSet(LS.persona, fPersona.value);
    lsSet(LS.temp, String(num(fTemp.value, 0.9, 0, 1.5))); lsSet(LS.hist, String(Math.round(num(fHist.value, 40, 4, 200))));
    lsSet(memKey(), fMem.value); lsSet(storyKey("plot"), fPlot.value);
    lsSet(LS.voice, fVoice.value); lsSet(LS.autoVoice, fAuto.checked ? "1" : "0"); lsSet(LS.rate, String(num(fRate.value, 1, 0.5, 2))); lsSet(LS.pitch, String(num(fPitch.value, 0.7, 0.1, 1.5)));
    lsSet(LS.micSend, fMicSend.checked ? "1" : "0"); lsSet(LS.volume, fVol.value);
    lsSet(LS.dayLimit, String(num(fLimit.value, 0, 0, 100000))); lsSet(LS.autoBackup, fAutoB.checked ? "1" : "0");
    lsSet(LS.ttsMode, $("f-tts").value); lsSet(LS.ttsVoice, $("f-ttsvoice").value); lsSet(LS.ttsModel, $("f-ttsmodel").value.trim() || "openai/gpt-4o-mini-tts"); lsSet(LS.sttModel, $("f-sttmodel").value.trim() || "openai/gpt-4o-mini-transcribe");
    lsSet(LS.pro, $("f-pro").checked ? "1" : "0"); lsSet(LS.proHours, String(num($("f-pro-hours").value, 4, 1, 72))); lsSet(LS.proMax, String(Math.round(num($("f-pro-max").value, 2, 1, 6))));
    lsSet(LS.proFrom, String(Math.round(num($("f-pro-from").value, 23, 0, 23)))); lsSet(LS.proTo, String(Math.round(num($("f-pro-to").value, 9, 0, 23))));
    lsSet(LS.lettersAuto, $("f-letters-auto").checked ? "1" : "0");
    jset(LS.dates, datesDraft.filter(function (e) { return e.date && e.title && e.title.trim(); }));
    neural.warned = false;
    if (keyChanged) { lsDel(LS.balance); lsDel("kairen.balanceOk"); }
    // токен вставлен, но не подключён — подключаем сами, «Подключить» нажимать не обязательно
    var tokNow = fGhTok.value.trim();
    if (tokNow && (tokNow !== lsGet(LS.syncToken, "") || !syncOn())) connectFlow(tokNow, fGhRepo.value, true);
    closeSettings(); hideError(); updateBadges();
  }
  $("btn-settings").addEventListener("click", function () { openSettings(false); });
  function connectFlow(tok, repo, fromSave) {
    repo = String(repo || "").trim().replace(/^.*\//, "") || "kairen-data";
    setSyncStatus("Подключаю…");
    return connectSync(tok, repo).then(function (name) {
      setSyncStatus("Подключено к " + name + ". Синхронизирую…");
      startSyncLoop(); updateBadges();
      if (fromSave) showError("Синхронизация подключена: " + name + ". Переписка теперь общая на всех устройствах, где вставлен этот токен.", false);
      return true;
    }).catch(function (e) {
      var m = e && e.message ? e.message : "Не получилось подключиться.";
      setSyncStatus(m);
      if (fromSave) showError("Синхронизация не подключилась: " + m, false, { label: "Открыть настройки", fn: function () { openSettings(false); } });
      return false;
    });
  }
  $("btn-sync-connect").addEventListener("click", function () {
    var tok = fGhTok.value.trim();
    if (!tok) { setSyncStatus("Вставь токен GitHub."); fGhTok.focus(); return; }
    connectFlow(tok, fGhRepo.value, false);
  });
  // код подключения: токен, репозиторий и ключ ProxyAPI одной строкой
  $("btn-code-make").addEventListener("click", function () {
    if (!syncOn()) { setSyncStatus("Сначала подключи синхронизацию на этом устройстве, потом сделай код."); return; }
    var s = getSettings();
    var code = "KAIREN-" + b64encode(JSON.stringify({ t: lsGet(LS.syncToken, ""), r: lsGet(LS.syncRepo, ""), k: s.key, p: s.provider, u: s.url }));
    var f = $("f-synccode"); f.type = "text"; f.value = code; f.select();
    var ok = function () { setSyncStatus("Код скопирован. Перешли его себе на другое устройство и вставь там в поле «Код подключения»."); };
    try { navigator.clipboard.writeText(code).then(ok, function () { setSyncStatus("Скопируй код из поля выше (Ctrl+C) и перешли его себе."); }); } catch (e) { setSyncStatus("Скопируй код из поля выше и перешли его себе."); }
  });
  $("btn-code-use").addEventListener("click", function () {
    var raw = $("f-synccode").value.trim().replace(/\s/g, ""), data = null;
    try { if (raw.indexOf("KAIREN-") === 0) data = JSON.parse(b64decode(raw.slice(7))); } catch (e) {}
    if (!data || !data.t) { setSyncStatus("Это не похоже на код подключения. Он начинается с KAIREN-."); return; }
    if (data.k) { lsSet(LS.key, data.k); fKey.value = data.k; }
    if (data.p) { lsSet(LS.provider, data.p); fProv.value = data.p; syncProvider(); }
    if (data.u) { lsSet(LS.url, data.u); fUrl.value = data.u; }
    fGhTok.value = data.t; fGhRepo.value = data.r || "kairen-data";
    connectFlow(data.t, data.r, false).then(function (ok) { if (ok) { $("f-synccode").value = ""; setSyncStatus("Подключено по коду. Ключ и синхронизация на месте — можно закрыть настройки."); } });
  });
  $("btn-sync-now").addEventListener("click", function () { if (!syncOn()) { setSyncStatus("Сначала подключи синхронизацию."); return; } setSyncStatus("Синхронизирую…"); syncNow(); });
  $("btn-sync-off").addEventListener("click", function () { clearInterval(sync.poll); disconnectSync(); fGhTok.value = ""; });
  $("btn-cancel").addEventListener("click", closeSettings);
  $("btn-save").addEventListener("click", saveSettings);
  setEl.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSettings(); });

  /* ================= старт ================= */
  function greet() {
    state.history = [{ role: "assistant", content: K.firstMessage, ts: Date.now() }];
    saveHistory(); renderAll();
  }
  /* ================= персонажи ================= */
  var NAME_RE = /Кайрен(ом|а|у|е)?(?![а-яёА-ЯЁ])/g;
  function renameText(s) {
    return s.replace(NAME_RE, function (m, suf) {
      return suf === "ом" ? K.forms.ins : suf === "а" ? K.forms.gen : suf === "у" ? K.forms.dat : suf === "е" ? K.forms.prep : K.forms.nom;
    });
  }
  function renameDom(root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, nodes = [];
    while ((n = w.nextNode())) { var p = n.parentNode && n.parentNode.nodeName; if (p !== "SCRIPT" && p !== "STYLE") nodes.push(n); }
    nodes.forEach(function (t) { if (NAME_RE.test(t.nodeValue)) { NAME_RE.lastIndex = 0; t.nodeValue = renameText(t.nodeValue); } NAME_RE.lastIndex = 0; });
    var els = root.querySelectorAll("[placeholder],[title],[aria-label],[alt]");
    for (var i = 0; i < els.length; i++) ["placeholder", "title", "aria-label", "alt"].forEach(function (at) {
      var v = els[i].getAttribute(at); if (v && /Кайрен/.test(v)) els[i].setAttribute(at, renameText(v));
    });
  }
  function applyChar() {
    if (CH.id !== "kairen") renameDom(document.body);
    document.title = K.short;
    var meta = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (meta) meta.setAttribute("content", K.short);
    document.body.setAttribute("data-char", K.charId);
    var img = document.querySelector("#btn-chars img"); if (img) { img.src = K.portrait; img.alt = K.short; }
    var ic = document.querySelector('link[rel="icon"]'); if (ic) ic.setAttribute("href", K.portrait);
    var nm = document.querySelector(".top .name"); if (nm) nm.textContent = K.name;
    statusEl.textContent = K.status;
    inputEl.placeholder = K.placeholder;
    renderHunger();
  }
  var charsEl = $("chars");
  function switchChar(id) {
    if (!findChar(id) || id === CH.id) { charsEl.hidden = true; return; }
    if (state.abort) state.abort.abort();
    stopSpeak(); stopMic();
    try { localStorage.setItem(CHAR_KEY, id); } catch (e) {}
    try { if (location.search) history.replaceState(null, "", location.pathname + location.hash); } catch (e) {}
    // страница перезагружается: у каждого персонажа свои ключи, ничего не смешивается
    setTimeout(function () { location.reload(); }, state.busy ? 250 : 0);
  }
  function charMsgCount(id, heroId) {
    var p = charPrefix(id), n = 0;
    var st = jget(p + "stories", []);
    if (Array.isArray(st)) st.forEach(function (s) { if (heroId && storyHero(s) !== heroId) return; var h = jget(p + "history." + s.id, []); if (Array.isArray(h)) n += h.length; });
    return n;
  }
  function renderChars() {
    var list = $("char-list"); list.innerHTML = "";
    CHARS.forEach(function (c) {
      var forms = c.forms || {}, name = c.name || c.id;
      var card = document.createElement("button"); card.type = "button"; card.className = "char-card" + (c.id === CH.id ? " current" : "");
      card.setAttribute("data-char", c.id);
      var im = document.createElement("img"); im.src = c.portrait || "portrait_256.png"; im.alt = "";
      var tx = document.createElement("span"); tx.className = "char-txt";
      var nm = document.createElement("span"); nm.className = "char-name"; nm.textContent = name;
      var tg = document.createElement("span"); tg.className = "char-tag"; tg.textContent = c.tagline || "";
      var mt = document.createElement("span"); mt.className = "char-meta";
      mt.textContent = c.id === CH.id ? "сейчас" : (cnt ? cnt + " сообщ." : "новый чат");
      tx.appendChild(nm); tx.appendChild(tg); tx.appendChild(mt);
      card.appendChild(im); card.appendChild(tx);
      card.onclick = function () { switchChar(c.id); };
      list.appendChild(card);
    });
  }
  $("btn-chars").addEventListener("click", function () { openHub("chars"); });
  /* ================= общее меню: персонажи и прогресс, письма, фото ================= */
  var hubEl = $("hub"), hubTab = "chars";
  function openHub(tab) { closeMenu(); hubTab = tab || hubTab || "chars"; renderHub(); hubEl.hidden = false; }
  function hubHero() { return activeHero(); }
  function allLetters(heroId) {
    var out = [];
    CHARS.forEach(function (c) {
      var ls = jget(charPrefix(c.id) + "letters", []); if (!Array.isArray(ls)) return;
      ls.forEach(function (l) { if ((l.hero || "me") === heroId) out.push({ c: c, l: l }); });
    });
    return out.sort(function (x, y) { return y.l.ts - x.l.ts; });
  }
  function allMedia(heroId) {
    var art = [], mine = [];
    CHARS.forEach(function (c) {
      var p = charPrefix(c.id), st = jget(p + "stories", []); if (!Array.isArray(st)) return;
      st.forEach(function (sx) {
        if (storyHero(sx) !== heroId) return;
        var hs = jget(p + "history." + sx.id, []), lastHero = storyHero(sx); if (!Array.isArray(hs)) return;
        hs.forEach(function (m) {
          if (m.role === "user") lastHero = m.hero || "me";
          if (!m.media) return;
          (m.role === "user" ? mine : art).push({ c: c, id: m.media, ts: m.ts, story: sx.name });
        });
      });
    });
    var byTs = function (x, y) { return y.ts - x.ts; };
    return { art: art.sort(byTs), mine: mine.sort(byTs) };
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function renderHub() {
    var h = hubHero();
    // герои
    var hs = $("hub-heroes"); hs.innerHTML = "";
    heroList().forEach(function (x) {
      var b = el("button", "hub-hero" + (x.id === h.id ? " on" : "")); b.type = "button";
      var f = el("span", "hero-face"); faceInto(f, x); b.appendChild(f); b.appendChild(el("span", "", x.name));
      b.onclick = function () { setActiveHero(x.id); renderHub(); toast("Теперь ты играешь за: " + x.name); };
      hs.appendChild(b);
    });
    // вкладки
    var unread = allLetters(h.id).filter(function (o) { return !o.l.read; }).length;
    $("hub-letters-badge").hidden = !unread; $("hub-letters-badge").textContent = unread || "";
    Array.prototype.forEach.call(document.querySelectorAll("#hub .hub-tabs button"), function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === hubTab); });
    ["chars", "letters", "photos"].forEach(function (t) { $("hub-" + t).hidden = t !== hubTab; });
    $("hub-letter").hidden = true;
    if (hubTab === "chars") renderHubChars(h);
    if (hubTab === "letters") renderHubLetters(h);
    if (hubTab === "photos") renderHubPhotos(h);
  }
  function renderHubChars(h) {
    var box = $("hub-chars"); box.innerHTML = "";
    box.appendChild(el("p", "hint", "Прогресс отношений героя «" + h.name + "» с каждым персонажем. У каждого героя он свой и меняется по ходу историй."));
    CHARS.forEach(function (c) {
      var b = getBond(c.id, h.id), cur = c.id === CH.id;
      var card = el("div", "hub-char" + (cur ? " current" : ""));
      var top = el("div", "hub-char-top");
      var im = el("img"); im.src = c.portrait || "portrait_256.png"; im.alt = "";
      var tx = el("div", "hub-char-txt");
      tx.appendChild(el("div", "char-name", c.name || c.id));
      var cnt = charMsgCount(c.id, h.id);
      tx.appendChild(el("div", "hub-stage", bondStage(b) + (b.fresh ? " · как в начале истории" : "")));
      tx.appendChild(el("div", "char-meta", cur ? "сейчас открыт" : (cnt ? cnt + " сообщ." : "новый чат")));
      top.appendChild(im); top.appendChild(tx);
      var go = el("button", cur ? "ghost small" : "primary small", cur ? "Открыт" : "Перейти"); go.type = "button"; go.disabled = cur;
      go.onclick = function () { hubEl.hidden = true; switchChar(c.id); };
      top.appendChild(go);
      card.appendChild(top);
      BOND_KEYS.forEach(function (k) {
        var row = el("div", "bond-row bond-" + k[0]);
        row.appendChild(el("span", "bond-lbl", k[1]));
        var bar = el("span", "bond-bar"), fill = el("span", "bond-fill"); fill.style.width = b[k[0]] + "%"; bar.appendChild(fill);
        row.appendChild(bar); row.appendChild(el("span", "bond-num", String(b[k[0]])));
        card.appendChild(row);
      });
      if (c.id === "darvel") {
        var st = lsGet(charPrefix("darvel") + "currentStory", ""), hv = st ? parseInt(lsGet(charPrefix("darvel") + "hunger." + st, ""), 10) : NaN;
        if (!isNaN(hv)) card.appendChild(el("div", "char-meta hub-hunger", "Голод в текущей истории: " + hv + "%"));
      }
      var rs = el("button", "link-btn", "Сбросить прогресс"); rs.type = "button";
      rs.onclick = function () { if (window.confirm("Сбросить прогресс отношений «" + h.name + "» и «" + (c.short || c.name) + "» к началу?")) { lsSet(bondKey(c.id, h.id), ""); renderHub(); } };
      card.appendChild(rs);
      box.appendChild(card);
    });
  }
  function renderHubLetters(h) {
    var box = $("hub-letters"); box.innerHTML = "";
    var all = allLetters(h.id);
    if (!all.length) { box.appendChild(el("p", "hint", "Писем для героя «" + h.name + "» пока нет. Персонажи пишут их сами по ходу историй, или попроси письмо в меню «⋯» → «Письма».")); return; }
    all.forEach(function (o) {
      var b = el("button", "char-card letter-card" + (o.l.read ? "" : " unread")); b.type = "button";
      var im = el("img"); im.src = o.c.portrait || "portrait_256.png"; im.alt = ""; b.appendChild(im);
      var tx = el("span", "char-txt");
      tx.appendChild(el("span", "char-name", o.l.title || "Письмо"));
      tx.appendChild(el("span", "char-tag clamp", cleanSpeech(o.l.text).slice(0, 140)));
      tx.appendChild(el("span", "char-meta", (o.c.short || o.c.name) + " · " + fmtDate(o.l.ts) + (o.l.read ? "" : " · новое")));
      b.appendChild(tx);
      b.onclick = function () { openHubLetter(o.c, o.l.id); };
      box.appendChild(b);
    });
  }
  function openHubLetter(c, id) {
    var key = charPrefix(c.id) + "letters", ls = jget(key, []), l = ls.filter(function (x) { return x.id === id; })[0]; if (!l) return;
    if (!l.read) { l.read = true; jset(key, ls); if (c.id === CH.id) updateBadges(); }
    $("hub-letter-from").textContent = (c.name || c.id) + " · " + fmtDate(l.ts);
    $("hub-letter-title").textContent = l.title || "Письмо";
    $("hub-letter-text").innerHTML = renderText(l.text);
    ["chars", "letters", "photos"].forEach(function (t) { $("hub-" + t).hidden = true; });
    $("hub-letter").hidden = false; $("hub-letter").scrollIntoView({ block: "start" });
  }
  function photoGrid(list, title, empty) {
    var wrap = el("div", "hub-photos-sec");
    wrap.appendChild(el("h3", "", title + (list.length ? " · " + list.length : "")));
    if (!list.length) { wrap.appendChild(el("p", "hint", empty)); return wrap; }
    var grid = el("div", "hub-grid");
    list.forEach(function (o) {
      var cell = el("button", "hub-ph"); cell.type = "button"; cell.title = (o.c.short || o.c.name) + " · " + (o.story || "") + " · " + fmtDate(o.ts);
      var im = el("img"); im.alt = ""; im.loading = "lazy"; cell.appendChild(im);
      cell.appendChild(el("span", "hub-ph-tag", o.c.short || o.c.name));
      mediaGet(o.id).then(function (d) { if (d) { im.src = d; cell.onclick = function () { openViewer(d); }; } else { cell.classList.add("gone"); } });
      grid.appendChild(cell);
    });
    wrap.appendChild(grid);
    return wrap;
  }
  function renderHubPhotos(h) {
    var box = $("hub-photos"); box.innerHTML = "";
    var m = allMedia(h.id);
    box.appendChild(photoGrid(m.art, "Рисунки сцен", "Рисунков пока нет: в меню «⋯» есть «Нарисовать сцену»."));
    box.appendChild(photoGrid(m.mine, "Твои фото", "Ты ещё не отправляла фото в переписке за героя «" + h.name + "»."));
  }
  Array.prototype.forEach.call(document.querySelectorAll("#hub .hub-tabs button"), function (b) {
    b.addEventListener("click", function () { hubTab = b.getAttribute("data-tab"); renderHub(); });
  });
  $("hub-letter-back").addEventListener("click", function () { hubTab = "letters"; renderHub(); });
  $("hub-close").addEventListener("click", function () { hubEl.hidden = true; });
  hubEl.addEventListener("keydown", function (e) { if (e.key === "Escape") hubEl.hidden = true; });
  $("btn-hub").addEventListener("click", function () { openHub("chars"); });
  $("btn-back").addEventListener("click", function () { openHub("chars"); });
  $("chars-close").addEventListener("click", function () { charsEl.hidden = true; });
  charsEl.addEventListener("keydown", function (e) { if (e.key === "Escape") charsEl.hidden = true; });
  /* ---------- герои: переключатель и редактор ---------- */
  var heroesEl = $("heroes"), heroEdit = null;
  function faceInto(el, h) {
    el.innerHTML = ""; el.classList.remove("has-img");
    var ini = function () { el.classList.remove("has-img"); el.textContent = (heroLabel(h) || "?").charAt(0).toUpperCase(); };
    if (h.photoMedia) {
      var img = document.createElement("img"); img.alt = ""; el.appendChild(img); el.classList.add("has-img");
      mediaGet(h.photoMedia).then(function (d) { if (d) img.src = d; else { img.remove(); ini(); } });
    } else if (h.photo) {
      var im2 = document.createElement("img"); im2.alt = ""; im2.src = h.photo; el.appendChild(im2); el.classList.add("has-img");
    } else ini();
  }
  function renderHeroBtn() {
    var h = activeHero();
    faceInto($("hero-face"), h);
    $("hero-label").textContent = heroLabel(h);
    $("btn-hero").title = "Ты играешь за: " + h.name + ". Нажми, чтобы сменить героя.";
  }
  function renderHeroSelect() {
    var sel = $("f-hero"); if (!sel) return;
    sel.innerHTML = "";
    heroList().forEach(function (h) { var o = document.createElement("option"); o.value = h.id; o.textContent = h.name + (h.pronouns ? " (" + h.pronouns + ")" : ""); sel.appendChild(o); });
    sel.value = activeHero().id;
  }
  function setActiveHero(id) {
    if (!getHero(id)) return;
    var was = lsGet(LS.heroActive, "me");
    lsSet(LS.heroActive, id);
    renderHeroBtn(); renderHeroSelect(); renderHeroList();
    var st = currentStory();
    if (was !== id || storyHero(st) !== id) switchStory(storyForHero(id));
    updateBadges();
  }
  function heroMeta(h) { return [h.pronouns, h.age ? h.age + " лет" : "", h.height ? h.height + " см" : ""].filter(Boolean).join(" · "); }
  function renderHeroList() {
    var list = $("hero-list"); if (!list) return; list.innerHTML = "";
    var cur = activeHero().id;
    heroList().forEach(function (h) {
      var card = document.createElement("div"); card.className = "char-card hero-card" + (h.id === cur ? " current" : "");
      var face = document.createElement("span"); face.className = "hero-face big"; faceInto(face, h);
      var tx = document.createElement("span"); tx.className = "char-txt";
      var nm = document.createElement("span"); nm.className = "char-name"; nm.textContent = h.name;
      var mt = document.createElement("span"); mt.className = "char-tag"; mt.textContent = heroMeta(h);
      var ds = document.createElement("span"); ds.className = "char-tag clamp"; ds.textContent = heroDesc(h) || "Описание не заполнено";
      var st = document.createElement("span"); st.className = "char-meta"; st.textContent = h.id === cur ? "играешь сейчас" : "выбрать";
      tx.appendChild(nm); tx.appendChild(mt); tx.appendChild(ds); tx.appendChild(st);
      var ed = document.createElement("button"); ed.type = "button"; ed.className = "ghost small"; ed.textContent = "Изменить";
      ed.onclick = function (e) { e.stopPropagation(); openHeroEdit(h.id); };
      card.appendChild(face); card.appendChild(tx); card.appendChild(ed);
      card.onclick = function () { setActiveHero(h.id); };
      list.appendChild(card);
    });
  }
  function openHeroes() { closeHeroEdit(); renderHeroList(); heroesEl.hidden = false; }
  function closeHeroEdit() { heroEdit = null; $("hero-edit").hidden = true; $("hero-list-box").hidden = false; }
  function openHeroEdit(id) {
    var h = id ? getHero(id) : { id: "", name: "", pronouns: "", age: "", height: "", desc: "", photo: "", photoMedia: "", builtin: false };
    heroEdit = { id: id || "", builtin: !!h.builtin, label: h.builtin ? h.label : "", photo: h.photo || "", photoMedia: h.photoMedia || "", newData: null };
    $("he-title").textContent = id ? "Герой: " + h.name : "Новый герой";
    $("he-name").value = h.name || ""; $("he-pron").value = h.pronouns || ""; $("he-age").value = h.age || ""; $("he-height").value = h.height || "";
    $("he-desc").value = id ? (h.desc || (h.id === "me" ? heroDesc(h) : "")) : "";
    $("he-delete").hidden = !id || h.builtin; $("he-reset").hidden = !id || !h.builtin;
    heroEditFace();
    $("hero-list-box").hidden = true; $("hero-edit").hidden = false; heroesEl.hidden = false; $("he-name").focus();
  }
  function heroEditFace() {
    var f = $("he-face"), tmp = { label: heroEdit.label || $("he-name").value || "?", name: $("he-name").value || "?" };
    if (heroEdit.newData) { f.innerHTML = ""; var i = document.createElement("img"); i.alt = ""; i.src = heroEdit.newData; f.appendChild(i); f.classList.add("has-img"); }
    else { tmp.photo = heroEdit.photo; tmp.photoMedia = heroEdit.photoMedia; faceInto(f, tmp); }
  }
  function storeHero(rec) {
    var st = heroStore(), done = false;
    st = st.map(function (x) { if (x && x.id === rec.id) { done = true; return rec; } return x; });
    if (!done) st.push(rec);
    jset(LS.heroes, st);
  }
  function saveHeroEdit() {
    var name = $("he-name").value.trim();
    if (!name) { $("he-name").focus(); return; }
    var isNew = !heroEdit.id, id = heroEdit.id || newId("hr");
    var rec = { id: id, name: name, pronouns: $("he-pron").value.trim(), age: $("he-age").value.trim(), height: $("he-height").value.trim(), desc: $("he-desc").value.trim(), photo: heroEdit.photo, photoMedia: heroEdit.photoMedia };
    if (!heroEdit.builtin) rec.label = name.split(" ")[0];
    var finish = function () {
      storeHero(rec);
      if (isNew) setActiveHero(id);
      closeHeroEdit(); renderHeroBtn(); renderHeroSelect(); renderHeroList(); renderAll();
    };
    if (heroEdit.newData) {
      var mid = newId("hp"); rec.photoMedia = mid; rec.photo = "";
      mediaPut(mid, heroEdit.newData).then(finish, finish);
    } else finish();
  }
  $("btn-hero").addEventListener("click", openHeroes);
  $("heroes-close").addEventListener("click", function () { heroesEl.hidden = true; closeHeroEdit(); });
  $("btn-hero-add").addEventListener("click", function () { openHeroEdit(""); });
  $("he-cancel").addEventListener("click", closeHeroEdit);
  $("he-save").addEventListener("click", saveHeroEdit);
  $("he-name").addEventListener("input", function () { if (heroEdit && !heroEdit.newData && !heroEdit.photo && !heroEdit.photoMedia) heroEditFace(); });
  Array.prototype.forEach.call(document.querySelectorAll("[data-pron]"), function (b) { b.addEventListener("click", function () { $("he-pron").value = b.getAttribute("data-pron"); }); });
  $("he-photo").addEventListener("click", function () { $("he-file").click(); });
  $("he-file").addEventListener("change", function () {
    var f = this.files && this.files[0]; this.value = "";
    if (!f || !/^image\//.test(f.type)) return;
    readFile(f).then(function (d) { return resizeImage(d, 256, 0.88); }).then(function (small) { heroEdit.newData = small; heroEditFace(); }).catch(function () { showError("Не получилось открыть эту картинку. Попробуй JPG или PNG.", false); });
  });
  $("he-photo-clear").addEventListener("click", function () { heroEdit.newData = null; heroEdit.photo = ""; heroEdit.photoMedia = ""; heroEditFace(); });
  $("he-delete").addEventListener("click", function () {
    var id = heroEdit.id, h = getHero(id);
    confirmBox("Удалить героя «" + (h ? h.name : "") + "»?", "Старые сообщения останутся, но без подписи героя.", "Удалить", function () {
      jset(LS.heroes, heroStore().filter(function (x) { return x && x.id !== id; }));
      if (activeHero().id === id || lsGet(LS.heroActive, "me") === id) setActiveHero("me");
      closeHeroEdit(); renderHeroBtn(); renderHeroSelect(); renderHeroList(); renderAll();
    });
  });
  $("he-reset").addEventListener("click", function () {
    var id = heroEdit.id;
    jset(LS.heroes, heroStore().filter(function (x) { return x && x.id !== id; }));
    closeHeroEdit(); renderHeroBtn(); renderHeroSelect(); renderHeroList(); renderAll();
  });
  heroesEl.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (heroEdit) closeHeroEdit(); else heroesEl.hidden = true; } });
  $("f-hero").addEventListener("change", function () { setActiveHero(this.value); });
  $("btn-hero-edit").addEventListener("click", openHeroes);
  renderHeroBtn(); renderHeroSelect();

  applyChar();

  migrate();
  // новая версия характера: один раз перезаписываем сохранённый характер текстом из character.js
  if (CH.personaVersion) {
    var pv = String(CH.personaVersion);
    if (lsGet(LS.personaVer, "") !== pv) { lsSet(LS.persona, K.systemPrompt); lsSet(LS.personaVer, pv); }
  }
  // личный характер и имя из локального character.js переносим в общие данные (на открытой странице их нет)
  if (K.personal) {
    if (!lsGet(LS.persona, "")) lsSet(LS.persona, K.systemPrompt);
    if (!lsGet(LS.userName, "") && K.userName) lsSet(LS.userName, K.userName);
  }
  CHARS.forEach(function (c) { try { migrateHeroes(charPrefix(c.id)); } catch (e) {} });
  (function () {
    var hid = activeHero().id, cur = lsGet(LS.current, ""), cs = getStories().filter(function (s) { return s.id === cur; })[0];
    state.story = cs && storyHero(cs) === hid ? cur : storyForHero(hid);
    rememberStory(state.story);
  })();
  loadHistory();
  if (getMemIdx() > state.history.length) setMemIdx(state.history.length);
  if (!state.history.length) greet(); else renderAll();
  if (!readyToTalk(getSettings())) openSettings(true); else { inputEl.focus(); fetchBalance(); }
  startSyncLoop();
  updateBadges();
  if (!syncOn() && readyToTalk(getSettings()) && lsGet("kairen.sync.nag", "") !== today()) {
    try { localStorage.setItem("kairen.sync.nag", today()); } catch (e) {}
    setTimeout(function () {
      if (bannerEl.hidden) showError("Синхронизация не подключена: эта переписка есть только на этом устройстве.", false, { label: "Подключить", fn: function () { openSettings(false); setTimeout(function () { $("f-ghtoken").scrollIntoView({ block: "center" }); }, 50); } });
    }, 1500);
  }

  window.__kairen = { callState: function () { return C; }, relationFor: relationFor, getRel: getRel, char: CH.id, prefix: CP, K: K, switchChar: switchChar, state: state, getSettings: getSettings, buildMessages: buildMessages, maybeSummarize: maybeSummarize, exportData: exportData, syncNow: syncNow, proCheck: proCheck, requestLetter: requestLetter, datesPrompt: datesPrompt, startCall: startCall, endCall: endCall };
})();

(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let state = null, connected = false, authenticated = false, busy = false, activeTab = "live";
  let sceneKey = "", slideKey = "", tickerKey = "", tickerDirty = false, selectedTicker = "", lastActiveSlideId = null;
  let monitorPaused = false, frameUrl = null, installPrompt = null, wakeLock = null;
  let sessionEpoch = 0, locking = false, gainDirty = false;
  let books = [], services = [], entries = [], lastVerse = "", lastTap = 0;
  const libraryRequests = { bible: 0, service: 0 };
  $("remote-update").onclick = () => location.reload();
  const toast = (message, error = false) => { $("toast").textContent = message; $("toast").classList.toggle("error", error); };
  const availability = () => {
    document.querySelectorAll("[data-control]").forEach(button => {
      button.disabled = !connected || busy || (button.dataset.mode === "logo" && !state?.hasLogo);
    });
    if (!state?.tickers.length) $("ticker-form").querySelector("button").disabled = true;
    const item = entries.find(item => item.id === $("service-item").value);
    if (!item || item.kind === "note" || (item.kind !== "scene" && !$("service-slide").options.length)) {
      $("service-live").disabled = true;
    }
    $("service-edit").disabled = !item || ["scene","note"].includes(item.kind) || $("service-live").disabled;
    $("edit-slide").disabled = $("delete-slide").disabled = !connected || busy || !$("slide").value;
    $("selected-live").disabled = !connected || busy || !$("slide").value;
    $("previous-slide").disabled = !connected || busy || !navigation(-1);
    $("next-slide").disabled = !connected || busy || !navigation(1);
  };
  const setConnected = value => {
    if (value && !connected && !monitorPaused) { $("monitor-note").textContent = "Waiting for Program picture…"; $("monitor-note").hidden = false; }
    connected = value;
    $("connection").textContent = value ? "Connected" : "Disconnected";
    $("connection").classList.toggle("connected", value);
    $("offline").hidden = value;
    if (!value) { $("monitor-note").textContent = "Disconnected · picture unavailable"; $("monitor-note").hidden = false; }
    availability();
  };
  async function api(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const response = await fetch(path, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store",
        headers: body === undefined ? {} : { "Content-Type": "application/json", "X-OpenChurch-Remote": "1" },
        body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
      const data = await response.json();
      const version = response.headers.get("X-OpenChurch-Version");
      if (path === "/api/state" && version && version !== document.querySelector('meta[name="studio-version"]').content) {
        if (!busy && !upload && !tickerDirty && !gainDirty && !$("text-body").value && !$("text-title").value &&
            !$("pin").value && !document.querySelector("dialog[open],input:focus,textarea:focus,select:focus")) {
          location.reload();
        } else { $("remote-update").hidden = false; }
      }
      if (!response.ok) {
        if (response.status === 401 && path !== "/api/session") showLogin();
        throw new Error(data.message || "The studio rejected this request.");
      }
      return data;
    } finally { clearTimeout(timer); }
  }
  function showLogin() {
    sessionEpoch++;
    $("screen-buttons").replaceChildren(); delete $("screen-buttons").dataset.key;
    $("confirm").close("cancel"); $("editor").close();
    upload?.abort();
    $("bg-file").value = "";
    $("bg-message").textContent = "";
    editing = display = null;
    for (const id of ["edit-form","manual-form","text-form","sanctuary-form"]) $(id).reset();
    $("display-tools").hidden = true;
    if (activeTab === "display") document.querySelector('[data-tab="live"]').click();
    state = null; slideKey = ""; $("slide-cards").replaceChildren(); $("service-cards").replaceChildren();
    books = []; services = []; entries = []; lastVerse = "";
    for (const id of ["service-group", "service-item", "service-slide", "verse-grid", "bible-book", "bible-chapter"]) $(id).replaceChildren();
    $("service-detail").textContent = "";
    authenticated = false;
    setConnected(false);
    $("login").hidden = false; $("desk").hidden = true; $("tabs").hidden = true;
    if (frameUrl) { URL.revokeObjectURL(frameUrl); frameUrl = null; }
    $("program-image").removeAttribute("src");
    $("program-image").hidden = true;
    releaseWakeLock();
  }
  function showDesk() {
    authenticated = true; $("login").hidden = true; $("desk").hidden = false; $("tabs").hidden = false;
  }
  function element(tag, text, className) {
    const node = document.createElement(tag); if (text !== undefined) node.textContent = text;
    if (className) node.className = className; return node;
  }
  function options(select, values, selected) {
    select.replaceChildren(...values.map(({ id, label }) => { const option = element("option", label); option.value = id; return option; }));
    if (values.some(value => value.id === selected)) select.value = selected;
  }
  async function loadLibrary(kind) {
    if (!connected) return;
    const epoch = sessionEpoch, revision = ++libraryRequests[kind];
    try {
      const { catalog, message } = await api("/api/" + kind);
      if (epoch !== sessionEpoch || revision !== libraryRequests[kind]) return;
      if (kind === "bible") {
        books = catalog.books;
        options($("bible-book"), books.map(book => ({ id: book.name, label: book.name })), $("bible-book").value || "John");
        renderChapters();
      } else {
        services = catalog.schedules.map(service => ({ id: "schedule:" + service.id, label: service.name, items: service.items, scheduleId: service.id }));
        services.push({ id: "songs", label: "Songs & hymns", items: catalog.songs.map(song => ({ ...song, kind: "song" })) });
        const decks = new Map();
        for (const slide of state.slides) {
          const id = slide.deckId || slide.id;
          if (!decks.has(id)) decks.set(id, { id, title: slide.deckTitle || slide.title || slide.reference || slide.text.slice(0, 55), kind: "deck", choices: [], ids: [] });
          decks.get(id).choices.push([slide.reference, slide.text].filter(Boolean).join("\n"));
          decks.get(id).ids.push(slide.id);
        }
        services.push({ id: "queue", label: "Prepared slides", items: [...decks.values()] });
        options($("service-group"), services, $("service-group").value || "schedule:" + catalog.activeScheduleId);
        renderItems();
        if (message) toast(message, true);
      }
    } catch (error) { if (epoch === sessionEpoch && revision === libraryRequests[kind]) toast(error.message, true); }
  }
  function renderChapters() {
    const book = books.find(book => book.name === $("bible-book").value);
    options($("bible-chapter"), (book?.chapters || []).map(chapter => ({ id: String(chapter.number), label: String(chapter.number) })), $("bible-chapter").value);
    renderVerses();
  }
  function renderVerses() {
    lastVerse = "";
    const book = books.find(book => book.name === $("bible-book").value);
    const chapter = book?.chapters.find(chapter => String(chapter.number) === $("bible-chapter").value);
    const numbers = chapter?.verses || Array.from({ length: chapter?.count || 0 }, (_, i) => i + 1);
    $("verse-grid").replaceChildren(...numbers.map(number => {
      const ref = book.name + " " + chapter.number + ":" + number;
      const button = element("button", String(number));
      button.setAttribute("aria-label", ref);
      button.setAttribute("aria-pressed", String($("reference").value === ref));
      button.onclick = () => {
        $("reference").value = ref;
        $("verse-grid").querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        const now = performance.now();
        if (lastVerse === ref && now - lastTap <= 450) { lastVerse = ""; void command({ action: "scripture-live", reference: ref }); }
        else { lastVerse = ref; lastTap = now; }
      };
      return button;
    }));
  }
  function renderItems() {
    const group = services.find(group => group.id === $("service-group").value);
    const query = $("cue-search").value.toLocaleLowerCase().trim();
    entries = (group?.items || []).filter(item => [item.title, item.note || "", ...item.choices].some(value => value.toLocaleLowerCase().includes(query)));
    options($("service-item"), entries.map(item => ({ id: item.id, label: item.title })), $("service-item").value);
    renderServiceSlides();
  }
  function renderServiceSlides() {
    const item = entries.find(item => item.id === $("service-item").value);
    const choices = item?.choices || [];
    const query = $("cue-search").value.trim().toLocaleLowerCase();
    options($("service-slide"), choices.map((text, i) => ({ id: String(i), label: (i + 1) + " · " + text })), String(Math.max(0, choices.findIndex(text => text.toLocaleLowerCase().includes(query)))));
    cards("service-cards", "service-slide", choices, () => playService(true));
    $("service-detail").textContent = item?.note || (item ? item.kind === "scene" ? "Scene cue" : "" : "No matching service items.");
    availability();
  }
  function playService(live) {
    const group = services.find(group => group.id === $("service-group").value);
    const item = entries.find(item => item.id === $("service-item").value);
    const slide = Number($("service-slide").value);
    if (!item || item.kind === "note") return;
    if (item.kind === "deck") return command({ action: "slide-cue", slideId: item.ids[slide], live });
    if (item.kind === "song") return command({ action: "song-cue", songId: item.id, slide, live });
    return command({ action: "service-cue", scheduleId: group.scheduleId, itemId: item.id, slide, live });
  }
  $("bible-book").onchange = renderChapters;
  $("bible-chapter").onchange = renderVerses;
  $("load-bible").onclick = () => loadLibrary("bible");
  $("load-service").onclick = () => loadLibrary("service");
  $("service-group").onchange = renderItems;
  $("cue-search").oninput = renderItems;
  $("service-item").onchange = renderServiceSlides;

  $("service-live").onclick = () => playService(true);
  $("verse-live").onclick = () => { if ($("reference").reportValidity()) command({ action: "scripture-live", reference: $("reference").value }); };
  function render(next) {
    state = next;
    $("station").textContent = state.stationName || "Main studio";
    $("program-name").textContent = state.scenes.find(scene => scene.id === state.programSceneId)?.name || "No scene";
    $("preview-name").textContent = "Preview: " + (state.scenes.find(scene => scene.id === state.previewSceneId)?.name || "—");
    $("stream-state").textContent = "STREAM " + state.streamStatus.toUpperCase();
    $("stream-state").className = state.streamStatus === "live" ? "active" : "";
    $("record-state").textContent = state.isRecording ? "REC ● " + Math.floor(state.recordingSeconds / 60) + ":" + String(state.recordingSeconds % 60).padStart(2, "0") : "REC OFF";
    $("record-state").className = state.isRecording ? "warning" : "";
    $("output-state").textContent = state.isBlack ? "BLACK" : state.isFrozen ? "FROZEN" : "PROGRAM";
    $("output-state").className = state.isBlack || state.isFrozen ? "warning" : "";
    $("black").textContent = state.isBlack ? "Restore Program" : "Black out";
    $("black").setAttribute("aria-pressed", String(state.isBlack));
    $("freeze").textContent = state.isFrozen ? "Unfreeze Program" : "Freeze Program";
    $("freeze").setAttribute("aria-pressed", String(state.isFrozen));
    $("record").textContent = state.isRecording ? "Stop recording" : "Start recording";
    $("quick-text").textContent = state.textMode === "hide" ? "Show text" : "Hide all text";
    const screens = state.projectionScreens || [];
    $("quick-blank").hidden = !screens.length;
    $("quick-blank").textContent = screens.every(s => s.blank) ? "Restore screens" : "Blank screens";
    $("screen-buttons").hidden = screens.length < 2;
    const key = JSON.stringify(screens);
    if ($("screen-buttons").dataset.key !== key) {
      $("screen-buttons").dataset.key = key;
      $("screen-buttons").replaceChildren(...screens.map(screen => {
        const button = element("button", (screen.blank ? "Restore " : "Blank ") + screen.name);
        button.dataset.control = "";
        button.onclick = () => command({action:"blank-screen", id:screen.id, blank:!screen.blank});
        return button;
      }));
    }
    $("hide-lower").textContent = state.lowerThirdHidden ? "Show lower third" : "Hide lower third";
    $("scripture-source").textContent = state.scriptureSource;
    document.querySelectorAll("[data-mode]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.mode === state.textMode)));
    if (!gainDirty && document.activeElement !== $("master-gain")) { $("master-gain").value = String(Math.round(state.masterGain * 100)); $("gain-value").textContent = $("master-gain").value + "%"; }
    const nextSceneKey = JSON.stringify([state.scenes, state.previewSceneId, state.programSceneId]);
    if (nextSceneKey !== sceneKey) {
      sceneKey = nextSceneKey;
      $("scenes").replaceChildren(...state.scenes.filter(scene => scene.enabled).map(scene => {
        const live = scene.id === state.programSceneId, preview = scene.id === state.previewSceneId;
        const tile = element("article", undefined, "scene" + (live ? " on-air" : preview ? " cued" : ""));
        tile.append(element("span", live ? "● ON PROGRAM" : preview ? "● PREVIEW" : "READY", "badge"), element("span", scene.name, "scene-name"), element("span", scene.cameras.join(" · ") || "Scene", "scene-meta"));
        const actions = element("div", undefined, "two-grid");
        [["Preview", "scene-preview"], ["Go live", "scene-live"]].forEach(([label, action]) => {
          const button = element("button", label); button.dataset.control = "";
          button.addEventListener("click", () => command({ action, sceneId: scene.id })); actions.append(button);
        });
        tile.append(actions); return tile;
      }));
      if (!state.scenes.some(scene => scene.enabled)) $("scenes").append(element("p", "Create scenes and add cameras on the desktop to begin.", "hint"));
    }
    const nextSlideKey = JSON.stringify([state.slides, state.activeSlideId, state.programSlideId]);
    if (nextSlideKey !== slideKey) {
      slideKey = nextSlideKey;
      const selected = lastActiveSlideId === state.activeSlideId && state.slides.some(slide => slide.id === $("slide").value) ? $("slide").value : state.activeSlideId;
      lastActiveSlideId = state.activeSlideId;
      options($("slide"), state.slides.map(slide => ({ id: slide.id, label: (slide.deckTitle || slide.reference || slide.title || slide.kind || "Text") + " · " + slide.text.slice(0, 55) })), selected);
      cards("slide-cards", "slide", state.slides.map(s => [s.reference || s.title, s.text].filter(Boolean).join("\n")), showSelected);
    }
    const liveSlide = state.slides.find(slide => slide.id === state.programSlideId);
    $("live-slide").textContent = "Program · " + (liveSlide ? [liveSlide.reference, liveSlide.text].filter(Boolean).join(" ") : $("program-name").textContent);
    const nextTickerKey = JSON.stringify(state.tickers.map(ticker => [ticker.id, ticker.name]));
    if (nextTickerKey !== tickerKey) {
      tickerKey = nextTickerKey;
      options($("ticker-source"), state.tickers.map(ticker => ({ id: ticker.id, label: ticker.name })), selectedTicker);
    }
    if (!tickerDirty || !state.tickers.some(ticker => ticker.id === selectedTicker)) loadTicker();
    $("ticker-empty").hidden = state.tickers.length > 0;
    availability();
  }
  function showSelected() {
    if ($("slide").value) command({ action: "slide-cue", slideId: $("slide").value, live: true });
  }
  function cards(id, selectId, texts, goLive) {
    const list = $(id), select = $(selectId);
    list.replaceChildren(...texts.map((text, i) => {
      const button = element("button", undefined, "slide-card");
      button.dataset.control = "";
      button.setAttribute("aria-pressed", String(i === select.selectedIndex));
      const live = selectId === "slide" && select.options[i].value === state.programSlideId;
      button.append(element("small", (live ? "ON PROGRAM · " : "") + "Slide " + (i + 1)), element("span", text));
      let last = -Infinity;
      button.onclick = event => {
        select.selectedIndex = i;
        list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        const now = performance.now();
        if ((event.detail === 0 && event.isTrusted) || event.detail === 2 || now - last <= 450) { last = -Infinity; goLive(); }
        else last = now;
      };
      return button;
    }));
    revealSelection(list);
  }
  function revealSelection(list) {
    const current = list.querySelector('[aria-pressed="true"]');
    if (current && list.clientHeight) {
      const offset = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (offset < 0 || offset + current.offsetHeight > list.clientHeight) list.scrollTop += offset - 5;
    }
  }
  function navigation(direction) {
    if (!state) return null;
    const live = state.slides.find(slide => slide.id === state.programSlideId);
    if (live) {
      const deck = live.deckId ? state.slides.filter(s => s.deckId === live.deckId) : state.slides.filter(s => !s.deckId);
      if (deck[deck.indexOf(live) + direction]) return { action: "slide-step", direction, live: true };
      const pos = /^(.*) (\d+):(\d+)$/.exec(live.reference || "");
      if (pos) {
        const chapter = books.find(b => b.name.toLowerCase() === pos[1].toLowerCase())?.chapters.find(c => c.number === Number(pos[2]));
        const verses = chapter?.verses || Array.from({length: chapter?.count || 0}, (_, i) => i + 1);
        const index = verses.indexOf(Number(pos[3]));
        if (index >= 0 && verses[index + direction]) return {action: "scripture-live", reference: pos[1] + " " + pos[2] + ":" + verses[index + direction]};
      }
      return null;
    }
    const scenes = state.scenes.filter(scene => scene.enabled);
    const i = scenes.findIndex(scene => scene.id === state.programSceneId);
    return i >= 0 && scenes[i + direction] ? {action:"scene-live", sceneId:scenes[i + direction].id} : null;
  }
  function loadTicker() {
    selectedTicker = $("ticker-source").value;
    const ticker = state?.tickers.find(ticker => ticker.id === selectedTicker);
    tickerDirty = false;
    if (!ticker) return;
    $("ticker-text").value = ticker.text; $("ticker-speed").value = String(ticker.speed); $("ticker-direction").value = ticker.direction;
    $("ticker-enabled").checked = ticker.enabled; $("ticker-paused").checked = ticker.paused;
  }
  async function refresh() {
    if (locking) return;
    const epoch = sessionEpoch;
    const result = await api("/api/state");
    if (epoch !== sessionEpoch || locking) return;
    showDesk(); if (result.state) render(result.state); setConnected(result.online && Boolean(result.state));
  }
  async function poll() {
    try { await refresh(); } catch { setConnected(false); }
    setTimeout(poll, document.hidden ? 5000 : 1000);
  }
  async function confirm(title, message) {
    $("confirm").returnValue = "";
    $("confirm-title").textContent = title; $("confirm-message").textContent = message;
    return new Promise(resolve => { $("confirm").addEventListener("close", () => resolve($("confirm").returnValue === "confirm"), { once: true }); $("confirm").showModal(); });
  }
  async function command(payload, confirmation) {
    if (!connected || busy) return;
    if (confirmation && !await confirm(confirmation[0], confirmation[1])) return;
    if (!connected || busy) return;
    busy = true; availability(); toast("Sending to studio…");
    try {
      const id = globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
      const result = await api("/api/command", { id, command: payload });
      toast(result.message, !result.ok);
      await refresh();
      return result.ok;
    } catch (error) {
      toast("Command not confirmed. " + (error.name === "AbortError" ? "Check live status before trying again." : error.message), true);
      setConnected(false);
    } finally { busy = false; availability(); }
  }
  $("login-form").addEventListener("submit", async event => {
    event.preventDefault(); const button = event.target.querySelector("button"); button.disabled = true;
    $("login-message").textContent = "Connecting…";
    try { await api("/api/session", { pin: $("pin").value }); sessionEpoch++; $("pin").value = ""; $("login-message").textContent = ""; await refresh(); }
    catch (error) { $("login-message").textContent = error.name === "AbortError" ? "Studio unreachable. Check the address and connection." : error.message; }
    finally { button.disabled = false; }
  });
  $("lock").addEventListener("click", async () => {
    if (locking) return;
    locking = true; sessionEpoch++; setConnected(false);
    try { await api("/api/logout", {}); showLogin(); } catch { toast("Could not lock the session. Reconnect and tap Lock again.", true); }
    finally { locking = false; }
  });
  document.querySelectorAll("[data-tab]").forEach(button => button.addEventListener("click", () => {
    activeTab = button.dataset.tab;
    lastVerse = "";
    if (activeTab === "display") void loadDisplay();
    if (activeTab === "service") void loadLibrary("service");
    if (activeTab === "scripture") void loadLibrary("bible");
    document.querySelectorAll(".tab-panel").forEach(panel => panel.hidden = panel.id !== "tab-" + activeTab);
    document.querySelectorAll("[data-tab]").forEach(tab => tab === button ? tab.setAttribute("aria-current", "page") : tab.removeAttribute("aria-current"));
    $("cue-panel").hidden = activeTab !== "text" && activeTab !== "scripture";
    if (!$("cue-panel").hidden) revealSelection($("slide-cards"));
  }));
  $("take").onclick = () => command({ action: "take", transition: $("transition").value });
  $("black").onclick = () => command({ action: "black", enabled: !state.isBlack }, state.isBlack ? null : ["Black out Program?", "All Program outputs, including recordings and streams, will show black until restored."]);
  $("freeze").onclick = () => command({ action: "freeze", enabled: !state.isFrozen });
  $("record").onclick = () => command({ action: "record", enabled: !state.isRecording }, state.isRecording ? ["Stop recording?", "The studio computer will finish and save the current recording."] : null);
  const value = id => $(id).value;
  const number = id => Number(value(id));
  const checked = id => $(id).checked;
  const revealQueue = () => {
    $("cue-panel").scrollIntoView({ block: "start" });
    revealSelection($("slide-cards"));
  };
  $("service-edit").onclick = async () => {
    if (await playService(false)) {
      document.querySelector('[data-tab="text"]').click();
      revealQueue();
    }
  };
  $("lyrics-file").onchange = async () => {
    const file = $("lyrics-file").files[0], epoch = sessionEpoch;
    if (!file) return;
    $("lyrics-file").value = "";
    try {
      if (file.size > 100000) throw Error("Choose a lyrics file under 100 KB.");
      let body = await file.text(), title = file.name.replace(/\.[^.]+$/, "");
      if (epoch !== sessionEpoch) return;
      if (/\.json$/i.test(file.name)) {
        const song = JSON.parse(body);
        title = song.title || title;
        body = song.lyrics ?? song.text ?? song.slides ?? song.verses;
        if (Array.isArray(body)) body = body.map(part => {
          const line = typeof part === "string" ? part : part?.text;
          if (typeof line !== "string") throw Error("Each verse needs text.");
          return line;
        }).join("\n\n");
      }
      if (typeof title !== "string" || typeof body !== "string" || !body.trim() || body.includes("\0") || body.length > 10000)
        throw Error("Choose text lyrics with up to 10,000 characters.");
      $("text-title").value = title.slice(0,120);
      $("text-body").value = body;
      $("text-kind").value = "song";
      $("file-note").textContent = "Review the lyrics, then create slides or save to the library.";
    } catch (error) { $("file-note").textContent = error instanceof SyntaxError ? "Invalid song JSON." : error.message; }
  };
  $("save-song").onclick = async () => {
    const title = value("text-title").trim(), text = value("text-body").trim();
    if (!title || !text) { $("file-note").textContent = "Enter a title and lyrics first."; return; }
    await command({action:"save-song", title, text});
    $("file-note").textContent = $("toast").textContent;
  };
  for (const prefix of ["text","manual"]) {
    $(prefix+"-form").onsubmit = async event => {
      event.preventDefault();
      if (await command({action:"text-stage", kind:prefix === "manual" ? "scripture" : value("text-kind"),
        title:value(prefix === "manual" ? "manual-ref" : "text-title"), text:value(prefix+"-body"), lines:number(prefix+"-lines")})) revealQueue();
    };
  }
  let editing;
  function selectedSlide() {
    const slide = state.slides.find(item => item.id === value("slide"));
    if (!slide) return;
    return {slideId:slide.id, live:state.programSlideId === slide.id, original:slide.text,
      originalTitle:(slide.kind === "scripture" ? slide.reference : slide.title) || ""};
  }
  $("edit-slide").onclick = () => {
    editing = selectedSlide();
    if (!editing) return;
    $("edit-body").value = editing.original;
    $("edit-title").value = editing.originalTitle;
    $("edit-note").textContent = editing.live ? "This slide is on Program." : "";
    $("editor").showModal();
  };
  $("cancel-edit").onclick = () => $("editor").close();
  $("edit-form").onsubmit = async event => {
    event.preventDefault();
    const saved = await command({action:"slide-edit", ...editing, title:value("edit-title"), text:value("edit-body")},
      editing.live ? ["Change live text?", "The edited slide will appear immediately on Program."] : null);
    if (saved) $("editor").close();
    else if (saved === false) $("edit-note").textContent = $("toast").textContent;
  };
  $("delete-slide").onclick = () => {
    const slide = selectedSlide();
    if (slide) command({action:"slide-delete", ...slide, title:"", text:""},
      [slide.live ? "Delete the live slide?" : "Delete this slide?", (slide.live ? "This clears the slide from Program. " : "") + slide.original.slice(0,160)]);
  };

  let display, upload, displayRevision = 0;
  $("bg-upload").onclick = () => {
    const file = $("bg-file").files[0], epoch = sessionEpoch;
    const note = $("bg-message"), progress = $("bg-progress");
    if (upload || !file || !file.size || file.size > 256 * 1024 ** 2) {
      note.textContent = upload ? "Upload in progress…" : "Choose a picture or video up to 256 MB.";
      return;
    }
    const xhr = upload = new XMLHttpRequest();
    xhr.open("POST", "/api/background?name=" + encodeURIComponent(file.name));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-OpenChurch-Remote", "1");
    xhr.responseType = "json";
    progress.hidden = false;
    progress.value = 0;
    note.textContent = "Uploading " + file.name;
    xhr.upload.onprogress = e => { if (e.lengthComputable) progress.value = e.loaded / e.total * 100; };
    xhr.onloadend = () => {
      upload = null;
      progress.hidden = true;
      if (epoch !== sessionEpoch) return;
      if (xhr.status === 401) { showLogin(); return; }
      const item = xhr.response;
      if (xhr.status !== 201 || !item?.id) {
        note.textContent = item?.message || "Upload interrupted. Check your connection and try again.";
        return;
      }
      displayRevision++;
      display.media.push(item);
      $("asset").add(new Option(item.name + " · " + item.kind, item.id));
      $("asset").value = item.id;
      $("bg-file").value = "";
      note.textContent = "Uploaded. Check the selected screen, then choose Apply background.";
    };
    xhr.send(file);
  };
  function previewFont() {
    Object.assign($("sample").style, {fontFamily:value("family"), fontWeight:checked("bold") ? "bold" : "normal",
      fontStyle:checked("italic") ? "italic" : "normal", textDecoration:checked("underline") ? "underline" : "none",
      textAlign:value("align"), color:value("ink"), fontSize:Math.max(14, Math.min(44, number("size")/2))+"px"});
  }
  function populateFont() {
    const target = value("font-target"), font = display.fonts[target];
    $("size").min = target === "sanctuary" ? 12 : 16;
    $("size").max = target === "sanctuary" ? 240 : target === "classic" ? 160 : 120;
    for (const key of ["family","size","align"]) $(key).value = font[key];
    $("ink").value = font.color;
    for (const key of ["bold","italic","underline"]) $(key).checked = font[key];
    $("underline").disabled = target === "sanctuary";
    previewFont();
  }
  function populateBackground() {
    const bg = display.backgrounds[value("bg-target")];
    $("base").value = bg?.color || "#000000";
    $("asset").value = bg?.assetId || "";
    $("fit").value = bg?.fit || "cover";
    $("alpha").value = Math.round((bg?.opacity ?? 1)*100);
  }
  async function loadDisplay(section = "all") {
    const epoch = sessionEpoch, revision = ++displayRevision;
    if (section === "all") $("display-note").textContent = "Reading studio settings…";
    try {
      const result = await api("/api/display");
      if (epoch !== sessionEpoch || revision !== displayRevision) return;
      if (!result.catalog?.display) throw Error(result.message || "Display controls unavailable.");
      display = result.catalog.display;
      const d = display;
      const screens = d.screens.map(s => ({id:s.id,label:s.name+(s.isPrimary ? " (primary)" : "")}));
      if (section === "all" || section === "style") {
        options($("preset"), [{id:"classic", label:"Classic"}, ...d.presets.map(p => ({id:p.id,label:p.name}))], d.preset);
        $("position").value = d.position;
        $("height").value = d.height;
        $("opacity").value = Math.round(d.opacity*100);
        $("font-target").value = d.preset === "classic" ? "classic" : "content";
        populateFont();
      }
      if (section === "all" || section === "bg" || section === "output") {
        options($("bg-target"), [{id:"program",label:"Program"},{id:"lowerThird",label:"Lower third"},{id:"sanctuary",label:"Sanctuary"},
          ...screens.filter(s => !d.lowerOpen || s.id !== d.lowerScreen).map(s => ({id:"display:"+s.id,label:s.label}))], value("bg-target"));
        options($("asset"), [{id:"",label:"Solid colour"}, ...d.media.map(m => ({id:m.id,label:m.name+" · "+m.kind}))], "");
        populateBackground();
      }
      if (section === "all" || section === "bg" || section === "sanctuary") {
        $("routing").value = d.mode;
        $("source").value = d.textSource;
        $("custom").value = d.customText;
        $("vertical").value = d.vertical;
      }
      $("screens").replaceChildren(...screens.map(s => {
        const label = element("label", undefined, "check"), box = element("input");
        box.type = "checkbox"; box.value = s.id; box.checked = d.targets.includes(s.id); box.disabled = d.projecting;
        label.append(box, s.label); return label;
      }));
      options($("lower-screen"), [{id:"",label:"Choose screen"}, ...screens], d.lowerScreen);
      $("lower-screen").disabled = d.lowerOpen;
      $("projection").textContent = d.projecting ? "Stop projection" : "Start projection";
      $("lower-output").textContent = d.lowerOpen ? "Close lower-third screen" : "Open lower-third screen";
      $("display-tools").hidden = false;
      if (section === "all") $("display-note").textContent = "Studio settings loaded.";
    } catch (error) { if (epoch === sessionEpoch) $("display-note").textContent = error.message; }
  }
  $("refresh-display").onclick = () => loadDisplay();
  $("font-target").onchange = populateFont;
  $("font-form").oninput = previewFont;
  $("bg-target").onchange = populateBackground;
  async function applyDisplay(section, payload, confirmation) {
    const ok = await command(payload, confirmation);
    $("display-note").textContent = $("toast").textContent;
    if (ok) await loadDisplay(section);
  }
  const background = reset => applyDisplay("bg", {action:"display-background", target:value("bg-target"), assetId:value("asset"),
    fit:value("fit"), color:value("base"), opacity:number("alpha")/100, reset});
  $("reset-bg").onclick = () => background(true);
  $("bg-form").onsubmit = e => { e.preventDefault(); background(false); };
  $("style-form").onsubmit = e => {
    e.preventDefault();
    applyDisplay("style", {action:"display-style", preset:value("preset"), position:value("position"), height:number("height"), opacity:number("opacity")/100});
  };
  $("font-form").onsubmit = e => {
    e.preventDefault();
    applyDisplay("font", {action:"display-font", target:value("font-target"), font:{family:value("family").trim(), size:number("size"),
      color:value("ink"), align:value("align"), bold:checked("bold"), italic:checked("italic"), underline:checked("underline")}});
  };
  $("sanctuary-form").onsubmit = e => {
    e.preventDefault();
    applyDisplay("sanctuary", {action:"display-sanctuary", mode:value("routing"), source:value("source"), text:value("custom"), vertical:value("vertical")});
  };
  function output(output, enabled, ids) {
    const names = display.screens.filter(s => ids.includes(s.id)).map(s => s.name + (s.isPrimary ? " (primary)" : ""));
    if (enabled && !names.length) { toast("Choose a connected screen.", true); return; }
    applyDisplay("output", {action:"display-output", output, enabled, ids:enabled ? ids : []},
      [enabled ? "Start display?" : "Stop display?", enabled ? "Full screen on " + names.join(", ") : "The selected output will close immediately."]);
  }
  $("projection").onclick = () => output("projection", !display.projecting, [...$("screens").querySelectorAll(":checked")].map(box => box.value));
  $("lower-output").onclick = () => output("lowerThird", !display.lowerOpen, [value("lower-screen")]);
  $("scripture-form").onsubmit = event => { event.preventDefault(); command({ action: "scripture-stage", reference: $("reference").value }); };
  $("selected-live").onclick = showSelected;
  for (const [id, direction] of [["previous-slide", -1], ["next-slide", 1]]) {
    $(id).onclick = () => { const next = navigation(direction); if (next) command(next); };
  }
  $("quick-text").onclick = () => command({action:"text-mode", mode:state.textMode === "hide" ? "show" : "hide"});
  $("quick-blank").onclick = () => command({action:"blank-screen", id:"*", blank:!state.projectionScreens.every(s => s.blank)});
  $("hide-lower").onclick = () => command({ action: "lower-third", enabled: state.lowerThirdHidden });
  $("clear-text").onclick = () => command({ action: "text-clear" });
  document.querySelectorAll("[data-mode]").forEach(button => button.onclick = () => command({ action: "text-mode", mode: button.dataset.mode }));
  $("ticker-source").onchange = loadTicker;
  $("ticker-form").addEventListener("input", () => tickerDirty = true);
  $("ticker-form").onsubmit = async event => {
    event.preventDefault(); const applied = await command({ action: "ticker", sourceId: $("ticker-source").value, text: $("ticker-text").value, speed: Number($("ticker-speed").value), direction: $("ticker-direction").value, enabled: $("ticker-enabled").checked, paused: $("ticker-paused").checked });
    if (applied) tickerDirty = false;
  };
  $("master-gain").oninput = () => { gainDirty = true; $("gain-value").textContent = $("master-gain").value + "%"; };
  $("audio-form").onsubmit = async event => { event.preventDefault(); if (await command({ action: "master-gain", gain: Number($("master-gain").value) / 100 })) gainDirty = false; };
  $("monitor-toggle").onclick = () => {
    monitorPaused = !monitorPaused; $("monitor-toggle").textContent = monitorPaused ? "Resume monitor" : "Pause monitor";
    $("monitor-note").textContent = "Monitor paused · controls remain active"; $("monitor-note").hidden = !monitorPaused;
  };
  async function monitor() {
    if (authenticated && connected && !monitorPaused && !document.hidden) {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch("/api/frame", { cache: "no-store", signal: controller.signal });
        if (response.status === 200) {
          const blob = await response.blob();
          if (connected && authenticated && !monitorPaused) {
            const previous = frameUrl; frameUrl = URL.createObjectURL(blob); $("program-image").src = frameUrl;
            $("program-image").hidden = false;
            $("monitor-note").hidden = true; if (previous) URL.revokeObjectURL(previous);
          }
        } else { $("monitor-note").textContent = "Waiting for Program picture…"; $("monitor-note").hidden = false; }
      } catch { $("monitor-note").textContent = "Picture unavailable · checking connection…"; $("monitor-note").hidden = false; }
      finally { clearTimeout(timer); }
    }
    setTimeout(monitor, 1000);
  }
  window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; $("install").hidden = false; });
  $("install").onclick = async () => { if (installPrompt) { await installPrompt.prompt(); installPrompt = null; $("install").hidden = true; } };
  async function releaseWakeLock() { if (wakeLock) { await wakeLock.release().catch(() => {}); wakeLock = null; } }
  async function acquireWakeLock() {
    if (!$("awake").checked || !authenticated || document.hidden) return;
    try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => wakeLock = null); } }
    catch { toast("Screen wake lock is unavailable. Check the device’s auto-lock setting."); }
    if (!navigator.wakeLock) toast("Use the device’s auto-lock setting to keep the screen on.");
  }
  $("awake").onchange = () => $("awake").checked ? acquireWakeLock() : releaseWakeLock();
  document.addEventListener("visibilitychange", () => { if (document.hidden) { setConnected(false); releaseWakeLock(); } else { refresh().catch(() => setConnected(false)); acquireWakeLock(); } });
  window.addEventListener("offline", () => setConnected(false));
  window.addEventListener("online", () => refresh().catch(() => setConnected(false)));
  $("share").onclick = async () => {
    const url = location.origin + "/operator";
    try { if (navigator.share) await navigator.share({ title: "OpenChurch Remote", url }); else { await navigator.clipboard.writeText(url); toast("Remote address copied. Share the PIN separately."); } }
    catch (error) { if (error.name !== "AbortError") toast("Remote address: " + url); }
  };
  // Remove old PIN links from browser history without reading or storing them.
  if (location.search || location.hash) history.replaceState(null, "", "/operator");
  if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
  availability(); poll(); monitor();
})();

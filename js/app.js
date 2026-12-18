// Czas pracy 6.3. Stan, zdarzenia, okna, cofanie.
// Zapis wyłącznie pod PROTO_KEY i META_KEY. Dane starej wersji (MAIN_KEY) są tylko odczytywane.
// Ten sam kod działa w przeglądarce i jako aplikacja na Androida (native.js – funkcje tylko z aplikacji).
import * as D from "./data.js";
import * as V from "./views.js";
import * as N from "./native.js";
import { openReport, loadReportFont, buildReportHTML, REPORT_COLORS } from "./report.js";
import { reminderPlan, notifyConfig, BATCH_LIMITS } from "./reminders.js";
import { widgetSnapshot } from "./widget.js";

const VERSION = "6.3.0"; // przy zmianie: także "version" w package.json
const $ = id => document.getElementById(id);
const num = (v, one, few, many) => `${v} ${D.pluralPL(v, one, few, many)}`;
const dni = v => num(v, "dzień", "dni", "dni");
// Komunikat z kilku zdań: kropki zostają; jedno zdanie – bez kropki na końcu (jak w aplikacjach Androida).
const sentences = parts => parts.length > 1 ? parts.join(" ") : (parts[0] || "").replace(/\.$/, "");
const S = {
  db: null, saved: "", meta: {}, today: D.todayISO(), month: "",
  open: null,          // data rozwiniętego wiersza (szybkie szablony) – widok listy
  sel: null,           // wybrany dzień – widok kalendarza
  fill: null,          // {from,to} – tryb „uzupełnij po kolei”
  sheet: null,         // {type:"day", date} | {type:"menu"}
  edit: { index: -1, start: "", end: "", error: "" },
  panel: null, range: null, year: null,
  permission: "unavailable" // zgoda na powiadomienia (tylko aplikacja)
};

// ---------- Start ----------
function init() {
  const { db, error } = D.loadDB(D.PROTO_KEY);
  S.db = db || D.createEmptyDB();
  S.saved = JSON.stringify(S.db);
  S.meta = D.loadMeta();
  // Widok: kto już używał wersji testowej, zostaje przy liście; nowi zaczynają od kalendarza.
  if (!S.meta.view) S.meta.view = S.meta.firstUse ? "list" : "calendar";
  if (!S.meta.firstUse) S.meta.firstUse = S.today;
  saveMeta();
  S.month = D.ym(S.today);
  S.sel = S.today;
  applyTheme();
  bindEvents();
  bindSheetDrag();
  render();
  requestAnimationFrame(() => scrollToDate(S.today, false));
  if (error) toast(error);
  // „Co nowego” raz na wersję z nowościami (6.1: ciemny motyw, w aplikacji powiadomienia).
  if (S.meta.introSeen !== "6.1") setTimeout(() => openSheet("intro", () => { S.meta.introSeen = "6.1"; saveMeta(); }), 400);
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
  // Czcionka do raportu – wczytywana w tle; bez niej raport użyje czcionki systemowej.
  loadReportFont().then(f => { S.reportFont = f; }).catch(() => {});
  if (N.isNative()) startNative(); else registerSW();
}

// ---------- Zapis i cofanie ----------
function commit(message = "", snap = null, opts = {}) {
  D.normalize(S.db);
  if (!D.saveDB(D.PROTO_KEY, S.db)) {
    S.db = D.normalize(JSON.parse(S.saved));
    render();
    toast("Nie udało się zapisać. Zwolnij miejsce w telefonie i spróbuj ponownie.");
    return false;
  }
  S.saved = JSON.stringify(S.db);
  render(opts);
  if (message) toast(message, snap);
  rescheduleSoon();
  return true;
}
function undo(snap) {
  S.db = D.normalize(JSON.parse(snap));
  S.edit = freshEdit();
  commit("Cofnięto");
}
const saveMeta = () => D.saveMeta(S.meta);

// ---------- Renderowanie ----------
function render(opts = {}) {
  // Rok tylko gdy inny niż bieżący – krótszy nagłówek, mieści się z „Dziś”, przełącznikiem i menu.
  const otherYear = S.month.slice(0, 4) !== S.today.slice(0, 4);
  $("monthTitle").innerHTML = `<span>${D.monthName(S.month)}</span>${otherYear ? `<small>${S.month.slice(0, 4)}</small>` : ""}`;
  $("monthTitle").classList.toggle("stacked", otherYear);
  $("monthTitle").setAttribute("aria-label", `${D.monthTitle(S.month)} – wybierz miesiąc`);
  $("todayBtn").hidden = S.month === D.ym(S.today);
  $("summary").innerHTML = V.summaryHTML(S.db, S.month, S.today);
  $("banner").innerHTML = V.bannerHTML(currentBanner());
  const cal = S.meta.view === "calendar";
  $("list").innerHTML = cal ? V.calendarHTML(S.db, S.month, S) : V.listHTML(S.db, S.month, S);
  $("viewBtn").innerHTML = V.icon(cal ? "list" : "calendar");
  $("viewBtn").setAttribute("aria-label", cal ? "Pokaż jako listę" : "Pokaż jako kalendarz");
  if (S.sheet && opts.sheet !== false) renderSheet();
  if (S.panel && opts.panel !== false) renderPanel();
}
function renderSheet() {
  const sheet = $("sheet");
  const names = { day: S.sheet?.date && D.fmtLongDate(S.sheet.date), menu: "Menu", rate: "Stawka godzinowa", tpl: "Nowy szablon godzin", intro: "Co nowego" };
  sheet.setAttribute("aria-label", names[S.sheet?.type] || "Szczegóły");
  if (S.sheet?.type === "day") sheet.innerHTML = V.daySheetHTML(S.db, S.sheet.date, S.edit);
  else if (S.sheet?.type === "menu") sheet.innerHTML = V.menuHTML(N.isNative());
  else if (S.sheet?.type === "rate") sheet.innerHTML = V.rateSheetHTML(S.db);
  else if (S.sheet?.type === "tpl") sheet.innerHTML = V.tplSheetHTML();
  else if (S.sheet?.type === "intro") sheet.innerHTML = V.introHTML(N.isNative());
}
function renderPanel() {
  const top = $("panel").scrollTop;
  const html = {
    range: () => V.rangeHTML(S.db, S.range, D.countRangeDays(S.range)),
    year: () => V.yearHTML(S.db, S.year),
    settings: () => V.settingsHTML(S.db, S.meta.theme || "green", S.meta.marks || "tiles",
      { mode: S.meta.mode || "auto", notify: N.isNative() ? { config: notifyConfig(S.db.settings), permission: S.permission } : null }),
    backup: () => V.backupHTML(S.meta, !!shareFile(), !!D.readRaw(D.MAIN_KEY),
      N.isNative() ? { folder: N.AUTO_FOLDER, autoBackup: N.deviceState().autoBackup } : null),
    info: () => V.infoHTML(VERSION, N.isNative() ? { build: N.BUILD, update: N.updateInfo(VERSION), canCheck: N.canCheckUpdates() } : null)
  }[S.panel];
  const names = { range: "Kilka dni naraz", year: "Statystyki", settings: "Ustawienia", backup: "Kopia zapasowa", info: "O aplikacji" };
  $("panel").setAttribute("aria-label", names[S.panel] || "Panel");
  if (html) { $("panel").innerHTML = html(); $("panel").scrollTop = top; }
}

function currentBanner(month = S.month) {
  const hasData = S.db.entries.length > 0;
  if (!hasData && !S.meta.startDismissed && (N.isNative() || D.readRaw(D.MAIN_KEY))) return { kind: "start", native: N.isNative() };
  if (month !== D.ym(S.today)) return null;
  const update = N.updateInfo(VERSION);
  if (update && S.meta.updateDismissed !== update.version) return { kind: "update", ...update };
  if (!hasData) return null;
  const done = S.meta.reportDone || {};
  const cur = D.monthCompletion(S.db, month, S.today);
  if (cur.state === "complete" && !done[month]) return { kind: "complete", month };
  const prev = D.addMonthsYM(month, -1);
  if (+S.today.slice(8) <= 20 && !done[prev] && S.db.entries.some(d => D.ym(d.date) === prev)) {
    const p = D.monthCompletion(S.db, prev, S.today);
    if (p.state === "complete") return { kind: "complete", month: prev };
    if (p.state === "incomplete") return { kind: "incomplete", month: prev, missing: p.missing.length };
  }
  if (S.meta.backupSnooze !== S.today) {
    // Bez kopii: przypominamy dopiero po kilku dniach używania, a nie od razu po starcie.
    const since = iso => Math.floor((Date.now() - Date.parse(iso)) / 864e5);
    const limit = S.db.settings.backupReminderDays;
    if (S.meta.lastBackup ? since(S.meta.lastBackup) >= limit : since(S.meta.firstUse || S.today) >= limit)
      return { kind: "backup", days: S.meta.lastBackup ? since(S.meta.lastBackup) : null };
  }
  return null;
}

function scrollToDate(iso, smooth = true) {
  if (S.meta.view === "calendar") {  // w kalendarzu pokazujemy kartę wybranego dnia
    const card = document.querySelector(".selCard");
    if (card && smooth) card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  const el = document.querySelector(`.day[data-date="${iso}"]`);
  if (!el) return;
  const y = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.3;
  window.scrollTo({ top: Math.max(0, y), behavior: smooth ? "smooth" : "auto" });
}
function setMonth(month, scroll = "top") {
  S.month = month; S.open = null; S.fill = null;
  S.sel = month === D.ym(S.today) ? S.today : null;
  render();
  if (scroll === "today") scrollToDate(S.today, false); else window.scrollTo({ top: 0 });
}
// Karuzela miesięcy: sąsiedni miesiąc leży tuż obok ekranu (podgląd) i wjeżdża razem z palcem.
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let sliding = false;
const peeks = {};
const pageHTML = month => {
  const st = { today: S.today, open: null, sel: month === D.ym(S.today) ? S.today : null };
  return V.summaryHTML(S.db, month, S.today) + V.bannerHTML(currentBanner(month))
    + (S.meta.view === "calendar" ? V.calendarHTML(S.db, month, st) : V.listHTML(S.db, month, st));
};
function makePeeks(months) {
  removePeeks();
  const top = $("top").getBoundingClientRect().bottom, W = window.innerWidth;
  for (const [dir, month] of Object.entries(months)) {
    const el = document.createElement("div");
    el.className = "peek";
    el.style.top = `${top}px`;
    el.style.transform = `translateX(${dir * W}px)`;
    el.innerHTML = `<div class="peekInner">${pageHTML(month)}</div>`;
    el.dataset.month = month;
    document.body.appendChild(el);
    peeks[dir] = el;
  }
}
function removePeeks() { for (const k of Object.keys(peeks)) { peeks[k].remove(); delete peeks[k]; } }
function dragTo(dx) {
  const W = window.innerWidth;
  $("pager").style.transform = `translateX(${dx}px)`;
  for (const [dir, el] of Object.entries(peeks)) el.style.transform = `translateX(${dx + dir * W}px)`;
}
// Dokończenie przejścia: bieżący miesiąc wyjeżdża, podgląd wjeżdża na jego miejsce.
function finishSlide(dir, scroll = "top") {
  const pager = $("pager"), peek = peeks[dir], W = window.innerWidth;
  if (!peek) return;
  sliding = true;
  pager.classList.add("anim"); peek.classList.add("anim");
  pager.style.transform = `translateX(${-dir * W}px)`;
  peek.style.transform = "translateX(0)";
  setTimeout(() => {
    pager.classList.remove("anim");
    pager.style.transform = "";
    setMonth(peek.dataset.month, scroll);
    removePeeks();
    sliding = false;
  }, 250);
}
function cancelSlide() {
  const pager = $("pager"), W = window.innerWidth;
  pager.classList.add("anim");
  pager.style.transform = "";
  for (const [dir, el] of Object.entries(peeks)) { el.classList.add("anim"); el.style.transform = `translateX(${dir * W}px)`; }
  setTimeout(() => { pager.classList.remove("anim"); removePeeks(); }, 250);
}
function slideMonth(dir, month = D.addMonthsYM(S.month, dir), scroll = "top") {
  if (sliding) return;
  if (reduceMotion()) { setMonth(month, scroll); return; }
  makePeeks({ [dir]: month });
  void peeks[dir].offsetWidth;
  finishSlide(dir, scroll);
}

// ---------- Okna (arkusz, panel, pytanie) + gest „wstecz” ----------
const stack = [];
let ignorePop = 0;
const onClose = new Map();
function openOverlay(dlg, closeCb) {
  if (closeCb) onClose.set(dlg, closeCb);
  if (!dlg.open) dlg.showModal();
  stack.push(dlg);
  history.pushState({ overlay: stack.length }, "");
}
// Zamienia górne okno na inne bez zmiany historii (menu → panel).
function swapOverlay(from, to, closeCb) {
  finishClose(from);
  if (closeCb) onClose.set(to, closeCb);
  to.showModal();
  stack.push(to);
}
function closeOverlay(dlg) {
  const i = stack.lastIndexOf(dlg);
  if (i < 0) { if (dlg.open) dlg.close(); return; }
  const isTop = i === stack.length - 1;
  finishClose(dlg);
  if (isTop) { ignorePop++; history.back(); }
}
function finishClose(dlg) {
  const i = stack.lastIndexOf(dlg);
  if (i >= 0) stack.splice(i, 1);
  if (dlg.open) dlg.close();
  const cb = onClose.get(dlg);
  onClose.delete(dlg);
  cb?.();
}
function closeAllOverlays() {
  const n = stack.length;
  while (stack.length) finishClose(stack[stack.length - 1]);
  if (n) { ignorePop++; history.go(-n); }
}
window.addEventListener("popstate", () => {
  if (ignorePop > 0) { ignorePop--; return; }
  const top = stack[stack.length - 1];
  if (top) finishClose(top);
});
for (const id of ["sheet", "panel", "confirm"]) {
  const dlg = $(id);
  dlg.addEventListener("cancel", e => { e.preventDefault(); closeOverlay(dlg); });
  // Zamknięcie przez system (np. gest wstecz w Chrome) – porządkujemy stos i historię.
  dlg.addEventListener("close", () => { if (stack.includes(dlg)) closeOverlay(dlg); });
  // Dotknięcie tła zamyka arkusz.
  if (id === "sheet") dlg.addEventListener("click", e => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) closeOverlay(dlg);
  });
}

function ask({ title, message = "", buttons }) {
  return new Promise(resolve => {
    let result = null;
    $("confirmTitle").textContent = title;
    $("confirmMsg").textContent = message;
    $("confirmActs").innerHTML = "";
    for (const b of buttons) {
      const el = document.createElement("button");
      el.type = "button"; el.textContent = b.label;
      if (b.kind) el.className = b.kind;
      el.addEventListener("click", () => { result = b.value; closeOverlay($("confirm")); });
      $("confirmActs").appendChild(el);
    }
    openOverlay($("confirm"), () => resolve(result));
  });
}

let toastTimer = 0, toastSnap = null;
function toast(text, snap = null) {
  toastSnap = snap;
  $("toastText").textContent = text;
  $("toastUndo").hidden = !snap;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), snap ? 6000 : 3500);
}

// ---------- Arkusz dnia ----------
const freshEdit = () => ({ index: -1, start: S.db.settings.lastShift?.start || "", end: S.db.settings.lastShift?.end || "", error: "" });
function openDay(date) {
  S.open = null;
  S.sheet = { type: "day", date };
  S.edit = freshEdit();
  render({ sheet: false });
  renderSheet();
  openOverlay($("sheet"), () => { saveNoteFromField(); S.sheet = null; S.edit = freshEdit(); });
}
function saveNoteFromField() {
  const field = $("noteField");
  if (!field || S.sheet?.type !== "day") return;
  const snap = S.saved;
  const r = D.setNote(S.db, S.sheet.date, field.value);
  if (r.changed) commit("Zapisano notatkę", snap, { sheet: false });
}

// ---------- Szybkie wpisy z listy ----------
function quick(date, fn, message) {
  const snap = S.saved;
  const r = fn();
  if (!r.ok) { toast(r.message || "Nie udało się zapisać. Spróbuj ponownie."); return; }
  let next = null;
  if (S.fill) next = V.missingIn(S.db, D.monthDays(S.month).filter(d => d >= S.fill.from && d <= S.fill.to && d !== date), S.today)[0] || null;
  if (S.meta.view === "calendar") S.sel = next || date; else S.open = next;
  if (!next && S.fill) { S.fill = null; message += ". Wszystkie dni są wpisane."; }
  commit(message, snap);
  if (next) scrollToDate(next);
}
function startFill(from, to) {
  const days = D.monthDays(S.month).filter(d => d >= from && d <= to);
  const first = V.missingIn(S.db, days, S.today)[0];
  if (!first) return;
  S.fill = { from, to };
  if (S.meta.view === "calendar") S.sel = first; else S.open = first;
  render();
  scrollToDate(first);
}

// ---------- Raport ----------
async function printMonth(month) {
  const t = D.monthTotals(S.db, month, S.today);
  if (t.missing) {
    const go = await ask({ title: "Wydrukować niepełny raport?", message: `W ${D.monthLoc(month)} brakuje wpisów z ${num(t.missing, "dnia", "dni", "dni")}. W raporcie te dni zostaną puste.`,
      buttons: [{ label: "Anuluj", value: false }, { label: "Drukuj mimo to", value: true, kind: "primary" }] });
    if (!go) return;
  }
  const opts = { color: REPORT_COLORS[S.meta.theme] || REPORT_COLORS.green, font: S.reportFont };
  let how = "";
  if (N.isNative()) {
    // Aplikacja: systemowe okno druku Androida (drukarka albo „Zapisz jako PDF”).
    try { await N.printHTML(buildReportHTML(S.db, month, { ...opts, forPrint: true }), `Ewidencja czasu pracy – ${D.monthTitle(month)}`); }
    catch (e) { console.warn("Drukowanie:", e); toast(N.canPrint() ? "Nie udało się otworzyć okna drukowania." : "Drukowanie nie jest dostępne w tej wersji aplikacji."); return; }
  } else how = openReport(S.db, month, opts);
  S.meta.reportDone = { ...(S.meta.reportDone || {}), [month]: "printed" };
  saveMeta();
  render({ sheet: false, panel: false });
  rescheduleSoon();
  if (how === "downloaded") toast("Pobrano raport. Otwórz plik i wybierz Drukuj.");
}

// ---------- Kopia zapasowa ----------
function shareFile() {
  if (typeof File !== "function" || !navigator.canShare) return null;
  const f = new File([JSON.stringify(S.db, null, 2)], `czas-pracy-kopia_${S.today}.json.txt`, { type: "text/plain" });
  try { return navigator.canShare({ files: [f] }) ? f : null; } catch { return null; }
}
async function shareBackup() {
  if (N.isNative()) {
    // Aplikacja: pobieranie z przeglądarki nie działa – tylko systemowe „Udostępnij” (Dysk, mail, Pliki).
    try {
      // Zamknięcie okna udostępniania bez wyboru – bez komunikatu, nic się nie stało.
      if (await N.shareBackup(`czas-pracy-kopia_${S.today}.json`, JSON.stringify(S.db, null, 2))) backupDone("Kopia gotowa");
    } catch (e) { toast(e?.message || "Nie udało się udostępnić kopii."); }
    return;
  }
  const f = shareFile();
  if (!f) return downloadBackup();
  try { await navigator.share({ files: [f], title: "Kopia zapasowa – Czas pracy" }); }
  catch (e) { if (e?.name === "AbortError") return; return downloadBackup(); }
  backupDone("Kopia gotowa");
}
function downloadBackup() {
  const blob = new Blob([JSON.stringify(S.db, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = `czas-pracy-kopia_${S.today}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  backupDone("Pobrano kopię");
}
function backupDone(msg) {
  S.meta.lastBackup = new Date().toISOString(); saveMeta();
  render(); toast(msg);
  rescheduleSoon();
}
async function importFile(file) {
  let incoming;
  try { incoming = D.parseBackup(await file.text()); }
  catch (e) { toast(e instanceof SyntaxError || !e.message ? "Nie udało się odczytać pliku kopii." : e.message); return; }
  const info = D.analyzeImport(S.db, incoming);
  const range = info.from ? ` (${D.fmtShortDate(info.from)}.${info.from.slice(0, 4)} – ${D.fmtShortDate(info.to)}.${info.to.slice(0, 4)})` : "";
  const diff = info.diff ? `\n${num(info.diff, "dzień różni", "dni różnią", "dni różni")} się od tego, co masz w aplikacji.` : "";
  const choice = await ask({ title: "Przywrócić dane z kopii?",
    message: `Plik zawiera ${dni(info.count)}${range}.${diff}\n\nScal – dopisze brakujące dni i godziny. Przy różnicach zostawi to, co masz teraz.\nZastąp – usunie obecne dane (także ustawienia) i wczyta tylko te z pliku.`,
    buttons: [{ label: "Zastąp", value: "replace", kind: "danger" }, { label: "Anuluj", value: null }, { label: "Scal", value: "merge", kind: "primary" }] });
  if (!choice) return;
  const snap = S.saved;
  if (choice === "merge") {
    const r = D.mergeImport(S.db, incoming);
    commit(sentences([`Scalono dane: ${num(r.addedDays, "nowy dzień", "nowe dni", "nowych dni")}, ${num(r.addedShifts, "wpis godzin", "wpisy godzin", "wpisów godzin")}.`,
      r.conflicts && `Pominięto ${num(r.conflicts, "wpis", "wpisy", "wpisów")} – nakładały się na Twoje godziny.`].filter(Boolean)), snap);
  } else {
    S.db = incoming;
    commit("Przywrócono dane z kopii", snap);
  }
}
async function copyFromMain() {
  const raw = D.readRaw(D.MAIN_KEY);
  if (!raw) { toast("Na tym telefonie nie ma danych ze starej wersji."); return; }
  let incoming;
  try { incoming = D.normalize(JSON.parse(raw)); } catch { toast("Nie udało się odczytać danych ze starej wersji."); return; }
  if (S.db.entries.length) {
    const ok = await ask({ title: "Zastąpić obecne dane?", message: "Obecne dane, także ustawienia, zostaną zastąpione danymi ze starej wersji Czasu pracy. W starej wersji nic się nie zmieni.",
      buttons: [{ label: "Anuluj", value: false }, { label: "Zastąp dane", value: true, kind: "danger" }] });
    if (!ok) return;
  }
  const snap = S.saved;
  S.db = incoming;
  S.meta.startDismissed = true; saveMeta();
  commit(`Skopiowano ze starej wersji: ${dni(incoming.entries.length)}`, snap);
  requestAnimationFrame(() => scrollToDate(S.today, false));
}

// ---------- Panele ----------
function openPanel(name) {
  S.panel = name;
  if (name === "range") {
    const s = S.db.settings, base = S.open || S.today;
    S.range = { from: base, to: base, kind: "hours", start: s.lastShift?.start || "", end: s.lastShift?.end || "",
      sat: s.defaultIncludeSat, sun: s.defaultIncludeSun, hol: s.defaultIncludeHolidays };
  }
  if (name === "year") S.year = +S.month.slice(0, 4);
  renderPanel();
  $("panel").scrollTop = 0;
  const cb = () => { S.panel = null; render(); };
  if (S.sheet?.type === "menu") { S.sheet = null; swapOverlay($("sheet"), $("panel"), cb); }
  else openOverlay($("panel"), cb);
}
function updateRangeButton() {
  const r = readRange(), c = D.countRangeDays(r), btn = $("rangeApply");
  if (!btn) return;
  const what = V.RANGE_WHAT[r.kind];
  btn.disabled = !c;
  btn.textContent = c ? V.rangeApplyLabel(what, c) : V.RANGE_NONE;
}
function openSheet(type, closeCb) {
  S.sheet = { type };
  renderSheet();
  $("sheet").scrollTop = 0;
  openOverlay($("sheet"), () => { S.sheet = null; closeCb?.(); });
}
function readRange() {
  const r = S.range, v = id => $(id)?.value;
  if ($("rFrom")) { r.from = v("rFrom"); r.to = v("rTo"); }
  if ($("rStart")) { r.start = v("rStart"); r.end = v("rEnd"); }
  if ($("rSat")) { r.sat = $("rSat").checked; r.sun = $("rSun").checked; r.hol = $("rHol").checked; }
  return r;
}
async function applyRange(remove) {
  const r = readRange();
  const status = r.kind === "hours" ? "" : r.kind;
  if (remove) {
    if (r.kind === "hours" && (!D.normalizeTime(r.start) || !D.normalizeTime(r.end))) { toast("Wpisz godzinę wejścia i wyjścia."); return; }
    if (!D.isValidDateISO(r.from) || !D.isValidDateISO(r.to)) { toast("Wybierz daty „Od” i „Do”."); return; }
    const days = r.from === r.to ? `dnia ${D.fmtShortDate(r.from)}` : `dni ${D.fmtShortDate(r.from)}–${D.fmtShortDate(r.to)}`;
    const ok = await ask({ title: r.kind === "hours" ? "Usunąć godziny?" : "Usunąć oznaczenia dni?",
      message: r.kind === "hours" ? `Godziny ${D.normalizeTime(r.start)}–${D.normalizeTime(r.end)} zostaną usunięte z ${days}.` : `Urlopy, zwolnienia L4 i dni wolne zostaną usunięte z ${days}.`,
      buttons: [{ label: "Anuluj", value: false }, { label: "Usuń", value: true, kind: "danger" }] });
    if (!ok) return;
  }
  const snap = S.saved;
  const res = D.applyRange(S.db, { from: r.from, to: r.to, kind: r.kind === "hours" ? "hours" : "status", start: r.start, end: r.end, status, remove, sat: r.sat, sun: r.sun, hol: r.hol });
  if (res.error) { toast(res.error); return; }
  const parts = [remove ? `Usunięto z ${num(res.changed, "dnia", "dni", "dni")}.` : `Zapisano ${dni(res.changed)}.`];
  if (res.skipped) parts.push(`Pominięto ${num(res.skipped, "dzień wolny", "dni wolne", "dni wolnych")}.`);
  if (res.conflicts) parts.push(`Pominięto też ${dni(res.conflicts)}, w których godziny nakładały się na wpisane.`);
  commit(sentences(parts), snap);
}

// ---------- Zdarzenia ----------
const A = {
  "prev-month": () => slideMonth(-1),
  "next-month": () => slideMonth(1),
  "go-today": () => slideMonth(S.month < D.ym(S.today) ? 1 : -1, D.ym(S.today), "today"),
  "pick-month": () => { const p = $("monthPicker"); p.value = S.month; try { p.showPicker(); } catch { p.focus(); p.click(); } },
  "menu": () => { S.sheet = { type: "menu" }; renderSheet(); openOverlay($("sheet"), () => { S.sheet = null; }); },
  "day": el => {
    const date = el.dataset.date;
    if (D.isFilled(D.getDay(S.db, date))) return openDay(date);
    S.open = S.open === date ? null : date;
    if (!S.open) S.fill = null;
    render();
  },
  "quick-tpl": el => { const t = S.db.settings.shiftTemplates[+el.dataset.i]; if (t) quick(el.dataset.date, () => D.addShift(S.db, el.dataset.date, t.start, t.end), `${D.fmtShortDate(el.dataset.date)}: zapisano ${t.start}–${t.end}`); },
  "quick-off": el => quick(el.dataset.date, () => D.setStatus(S.db, el.dataset.date, "off"), `${D.fmtShortDate(el.dataset.date)}: zapisano dzień wolny`),
  "quick-more": el => openDay(el.dataset.date),
  "toggle-view": () => {
    S.meta.view = S.meta.view === "calendar" ? "list" : "calendar"; saveMeta();
    S.open = null; S.fill = null;
    if (!S.sel && S.month === D.ym(S.today)) S.sel = S.today;
    render();
    if (S.meta.view === "list" && S.month === D.ym(S.today)) scrollToDate(S.today, false); else window.scrollTo({ top: 0 });
  },
  "cal-day": el => {
    const date = el.dataset.date;
    if (S.sel === date && D.isFilled(D.getDay(S.db, date))) return openDay(date); // drugie dotknięcie = edycja
    S.sel = date; S.fill = null;
    render();
    scrollToDate(date);
  },
  "open-day": el => openDay(el.dataset.date),
  "show-intro": () => { closeOverlay($("sheet")); setTimeout(() => openSheet("intro"), 250); },
  "fill-week": el => startFill(el.dataset.from, el.dataset.to),
  "fill-month": () => startFill(`${S.month}-01`, `${S.month}-31`),
  "show-missing": el => { S.month = el.dataset.month; window.scrollTo({ top: 0 }); startFill(`${S.month}-01`, `${S.month}-31`); },
  "print": () => printMonth(S.month),
  "print-month": el => printMonth(el.dataset.month),
  "dismiss-banner": el => {
    if (el.dataset.kind === "backup") S.meta.backupSnooze = S.today;
    else S.meta.reportDone = { ...(S.meta.reportDone || {}), [el.dataset.month]: "dismissed" };
    saveMeta(); render();
  },
  "dismiss-start": () => { S.meta.startDismissed = true; saveMeta(); render(); },
  "copy-main": () => copyFromMain(),
  "share-backup": () => shareBackup(),
  "download-backup": () => downloadBackup(),
  "import": () => $("fileInput").click(),

  // arkusz dnia
  "edit-shift": el => { const sh = D.getDay(S.db, S.sheet.date)?.shifts[+el.dataset.i]; if (sh) { S.edit = { index: +el.dataset.i, start: sh.start, end: sh.end, error: "" }; renderSheet(); } },
  "cancel-edit": () => { S.edit = freshEdit(); renderSheet(); },
  "del-shift": el => { const snap = S.saved; D.removeShift(S.db, S.sheet.date, +el.dataset.i); S.edit = freshEdit(); commit("Usunięto godziny", snap); },
  "sheet-tpl": el => {
    const t = S.db.settings.shiftTemplates[+el.dataset.i], snap = S.saved;
    const r = D.addShift(S.db, S.sheet.date, t.start, t.end);
    if (!r.ok) { S.edit.error = r.message; renderSheet(); return; }
    S.edit = freshEdit(); commit(`Dodano ${t.start}–${t.end}`, snap);
  },
  "save-shift": () => {
    const start = $("tStart").value, end = $("tEnd").value, snap = S.saved, date = S.sheet.date;
    const r = S.edit.index >= 0 ? D.updateShift(S.db, date, S.edit.index, start, end) : D.addShift(S.db, date, start, end);
    if (!r.ok) { S.edit = { ...S.edit, start, end, error: r.message }; renderSheet(); return; }
    const was = S.edit.index >= 0;
    S.edit = freshEdit(); commit(was ? "Zapisano godziny" : `Dodano ${D.normalizeTime(start)}–${D.normalizeTime(end)}`, snap);
  },
  "set-status": el => {
    const v = el.dataset.v, date = S.sheet.date, day = D.getDay(S.db, date);
    if (v === "off" && day?.shifts.length) { toast("Aby oznaczyć dzień jako wolny, najpierw usuń godziny pracy."); return; }
    if (D.dayStatus(day) === v) return;
    const snap = S.saved; D.setStatus(S.db, date, v);
    commit(v ? `Zapisano: ${D.STATUS_LABEL[v][0].toLowerCase()}${D.STATUS_LABEL[v].slice(1)}` : "Usunięto oznaczenie dnia", snap);
  },
  "close-sheet": () => closeOverlay($("sheet")),

  // menu i panele
  "panel-range": () => openPanel("range"),
  "panel-year": () => openPanel("year"),
  "panel-settings": () => openPanel("settings"),
  "panel-backup": () => openPanel("backup"),
  "panel-info": () => openPanel("info"),
  "close-panel": () => closeOverlay($("panel")),
  "year-prev": () => { S.year--; renderPanel(); },
  "year-next": () => { S.year++; renderPanel(); },
  "range-kind": el => {
    readRange();
    S.range.kind = el.dataset.kind;
    const s = S.db.settings, sick = S.range.kind === "sick";
    Object.assign(S.range, { sat: sick || s.defaultIncludeSat, sun: sick || s.defaultIncludeSun, hol: sick || s.defaultIncludeHolidays });
    renderPanel();
  },
  "range-tpl": el => { readRange(); const t = S.db.settings.shiftTemplates[+el.dataset.i]; Object.assign(S.range, { start: t.start, end: t.end }); renderPanel(); },
  "range-apply": () => applyRange(false),
  "range-remove": () => applyRange(true),

  // ustawienia
  "add-rate": async () => {
    const val = $("rateVal").valueAsNumber, from = $("rateFrom").value;
    if (!Number.isFinite(val) || val < 0) return toast("Wpisz stawkę, np. 35,00.");
    if (!D.isValidDateISO(from)) return toast("Wybierz datę, od której obowiązuje stawka.");
    const next = S.db.settings.rateHistory.find(r => r.from > from);
    const affected = S.db.entries.filter(d => d.date >= from && (!next || d.date < next.from) && D.dayMinutes(d) > 0).length;
    const ok = await ask({ title: "Zapisać nową stawkę?", message: `${D.pln(val)}/h od ${D.fmtFullDate(from)}.${affected ? `\nWypłata za ${num(affected, "wpisany dzień", "wpisane dni", "wpisanych dni")} zostanie przeliczona.` : ""}`,
      buttons: [{ label: "Anuluj", value: false }, { label: "Zapisz", value: true, kind: "primary" }] });
    if (!ok) return;
    const snap = S.saved; D.addRate(S.db, from, val); commit("Zapisano stawkę", snap);
    if ($("rateVal")) $("rateVal").value = "";
  },
  "theme": el => { S.meta.theme = el.dataset.v; saveMeta(); applyTheme(); renderPanel(); },
  "mode": el => { S.meta.mode = el.dataset.v; saveMeta(); applyTheme(); renderPanel(); },
  "dismiss-update": el => { S.meta.updateDismissed = el.dataset.v; saveMeta(); render(); },
  "auto-backup": async () => {
    const r = await N.autoBackup(JSON.stringify(S.db, null, 2), D.todayISO(), { force: true });
    renderPanel();
    toast(r?.ok ? `Zapisano kopię w folderze Dokumenty/${N.AUTO_FOLDER}` : "Nie udało się zapisać kopii automatycznej.");
  },
  "check-update": async el => {
    el.disabled = true;
    try { await N.checkUpdate({ force: true }); toast(N.updateInfo(VERSION) ? "Dostępna jest nowa wersja" : "Masz najnowszą wersję"); }
    catch { toast("Nie udało się sprawdzić. Sprawdź połączenie z internetem."); }
    renderPanel(); render({ panel: false });
  },
  "notify-missing": el => setNotify({ missing: el.dataset.v }),
  "notify-batch": el => {
    const c = notifyConfig(S.db.settings);
    const v = Math.min(BATCH_LIMITS[1], Math.max(BATCH_LIMITS[0], c.batch + Number(el.dataset.d)));
    if (v !== c.batch) setNotify({ batch: v });
  },
  "notify-test": async () => { await N.testNotification(); toast("Wysłano powiadomienie testowe"); },
  "marks": el => { S.meta.marks = el.dataset.v; saveMeta(); applyTheme(); renderPanel(); render({ panel: false }); },
  "sheet-rate": () => openSheet("rate"),
  "sheet-tpl-add": () => openSheet("tpl"),
  "step": el => {
    const key = el.dataset.key, lim = { leaveQuota: [0, 60], backupReminderDays: [1, 60] }[key];
    const v = Math.min(lim[1], Math.max(lim[0], (Number(S.db.settings[key]) || 0) + Number(el.dataset.d)));
    if (v === S.db.settings[key]) return;
    S.db.settings[key] = v; commit();
  },
  "del-rate": el => { const snap = S.saved; D.removeRate(S.db, +el.dataset.i); commit("Usunięto stawkę", snap); },
  "add-tpl": () => {
    const start = D.normalizeTime($("tplStart").value), end = D.normalizeTime($("tplEnd").value), list = S.db.settings.shiftTemplates;
    if (!start || !end || start === end) return toast("Wpisz godzinę wejścia i wyjścia.");
    if (list.some(t => t.start === start && t.end === end)) return toast("Taki szablon już istnieje.");
    if (list.length >= 8) return toast("Możesz mieć najwyżej 8 szablonów.");
    const snap = S.saved; list.push({ start, end });
    if (S.sheet?.type === "tpl") closeOverlay($("sheet"));
    commit("Dodano szablon", snap);
  },
  "del-tpl": el => { const snap = S.saved; S.db.settings.shiftTemplates.splice(+el.dataset.i, 1); commit("Usunięto szablon", snap); }
};

function bindEvents() {
  document.addEventListener("click", e => {
    const el = e.target.closest("[data-a]");
    if (!el || el.disabled) return;
    A[el.dataset.a]?.(el, e);
  });
  document.addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".day[data-a]")) { e.preventDefault(); A.day(e.target); }
  });
  document.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "monthPicker" && /^\d{4}-\d{2}$/.test(t.value)) setMonth(t.value);
    else if (t.id === "noteField") saveNoteFromField();
    else if (t.id === "notifyHour") setNotify({ hour: Number(t.value) });
    else if (t.dataset.notify) toggleNotify(t.dataset.notify, t.checked);
    else if (t.id === "fileInput") { const f = t.files?.[0]; t.value = ""; if (f) importFile(f); }
    // Zmiana przełącznika jest widoczna od razu – bez komunikatu „Zapisano”. Błąd zapisu nadal się pokaże (commit).
    else if (t.dataset.setting) { S.db.settings[t.dataset.setting] = t.checked; commit(); }
    else if (t.dataset.settingNum) {
      const v = t.valueAsNumber;
      if (!Number.isFinite(v) || v < Number(t.min || 0)) { toast("Nieprawidłowa wartość."); renderPanel(); return; }
      S.db.settings[t.dataset.settingNum] = v; commit();
    }
  });
  document.addEventListener("input", e => {
    if (e.target.id === "tStart") S.edit.start = e.target.value;
    if (e.target.id === "tEnd") S.edit.end = e.target.value;
    if (S.panel === "range" && /^r(From|To|Start|End|Sat|Sun|Hol)$/.test(e.target.id)) updateRangeButton();
  });
  $("toastUndo").addEventListener("click", () => { const s = toastSnap; $("toast").classList.remove("show"); if (s) undo(s); });
  window.addEventListener("scroll", () => $("top").classList.toggle("scrolled", window.scrollY > 4), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && D.todayISO() !== S.today) { S.today = D.todayISO(); render(); }
  });
  // Przeciągnięcie w bok: lista jedzie za palcem, a obok od razu widać sąsiedni miesiąc.
  let sx = 0, sy = 0, st = 0, mode = "", dx = 0;
  $("main").addEventListener("touchstart", e => {
    mode = "";
    if (sliding || e.touches.length !== 1 || e.target.closest("input,textarea,.quick")) { mode = "off"; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = e.timeStamp; dx = 0;
  }, { passive: true });
  $("main").addEventListener("touchmove", e => {
    if (mode === "off" || mode === "v") return;
    const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode) {
      if (Math.abs(x) < 10 && Math.abs(y) < 10) return;
      mode = Math.abs(x) > Math.abs(y) * 1.2 ? "h" : "v";
      if (mode === "v") return;
      makePeeks({ "-1": D.addMonthsYM(S.month, -1), "1": D.addMonthsYM(S.month, 1) });
    }
    dx = x;
    dragTo(dx);
  }, { passive: true });
  const endDrag = e => {
    if (mode !== "h") { mode = ""; return; }
    mode = "";
    const W = window.innerWidth, v = Math.abs(dx) / Math.max(1, e.timeStamp - st);
    if (Math.abs(dx) > W * 0.25 || (Math.abs(dx) > 40 && v > 0.45)) finishSlide(dx < 0 ? 1 : -1);
    else cancelSlide();
  };
  $("main").addEventListener("touchend", endDrag, { passive: true });
  $("main").addEventListener("touchcancel", endDrag, { passive: true });
}

// Kolory, motyw (jasny/ciemny) i oznaczenia: zapisane w META_KEY (ustawienie telefonu), nie w danych godzin.
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const root = document.documentElement, t = S.meta.theme || "green", mode = S.meta.mode || "auto";
  if (t === "green") delete root.dataset.theme; else root.dataset.theme = t;
  if (S.meta.marks === "bars") root.dataset.marks = "bars"; else delete root.dataset.marks;
  const dark = mode === "dark" || (mode === "auto" && darkQuery.matches);
  if (dark) root.dataset.mode = "dark"; else delete root.dataset.mode;
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
  N.setBarsDark(dark);
  updateWidget();
}
// Widżety: dane na dziś i kolejne dni oraz kolor z Ustawień (zieleń, granat, grafit).
function updateWidget() {
  if (N.isNative() && S.db) N.updateWidget(widgetSnapshot(S.db, D.todayISO(), S.meta.theme || "green"));
}
darkQuery.addEventListener?.("change", () => { if ((S.meta.mode || "auto") === "auto") applyTheme(); });

// Zsuwanie arkusza palcem – tylko za uchwyt (szara „fasolka” u góry).
function bindSheetDrag() {
  const sheet = $("sheet");
  let y0 = 0, t0 = 0, dy = 0, active = false;
  // Animacja wysunięcia ma się odegrać tylko przy otwarciu; potem jest wyłączana,
  // inaczej przy zsuwaniu przeglądarka odpala ją ponownie i panel na chwilę „wskakuje”.
  sheet.addEventListener("animationend", () => sheet.classList.add("settled"));
  sheet.addEventListener("close", () => sheet.classList.remove("settled"));
  sheet.addEventListener("pointerdown", e => {
    if (!e.target.closest(".grabZone")) return;
    active = true; y0 = e.clientY; t0 = e.timeStamp; dy = 0;
    sheet.classList.remove("snap");
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener("pointermove", e => {
    if (!active) return;
    dy = Math.max(0, e.clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  const end = e => {
    if (!active) return;
    active = false;
    const v = dy / Math.max(1, e.timeStamp - t0);
    sheet.classList.add("snap");
    if (dy > Math.min(140, sheet.offsetHeight * 0.25) || (dy > 30 && v > 0.5)) {
      sheet.style.transform = "translateY(100%)";
      setTimeout(() => { closeOverlay(sheet); sheet.classList.remove("snap"); sheet.style.transform = ""; }, 230);
    } else {
      sheet.style.transform = "";
      setTimeout(() => sheet.classList.remove("snap"), 220);
    }
  };
  sheet.addEventListener("pointerup", end);
  sheet.addEventListener("pointercancel", end);
}

// ---------- Aplikacja na Androida ----------
// Powiadomienia: plan układa się od nowa po każdym zapisie, otwarciu i powrocie do aplikacji.
let rescheduleTimer = 0;
function rescheduleSoon() {
  if (!N.isNative()) return;
  clearTimeout(rescheduleTimer);
  rescheduleTimer = setTimeout(() => {
    updateWidget();
    const config = notifyConfig(S.db.settings), today = D.todayISO();
    const plan = reminderPlan(S.db, today, config, { hourPassed: new Date().getHours() >= config.hour,
      lastBackup: S.meta.lastBackup, firstUse: S.meta.firstUse, reportDone: S.meta.reportDone });
    N.schedule(plan, config).catch(e => console.warn("Powiadomienia:", e));
  }, 800);
}
function setNotify(change) {
  S.db.settings.notify = { ...notifyConfig(S.db.settings), ...change };
  commit("", null, { sheet: false });
}
async function toggleNotify(key, on) {
  if (key === "on" && on && S.permission !== "granted") {
    S.permission = await N.askPermission();
    if (S.permission !== "granted") { renderPanel(); toast("Bez zgody na powiadomienia przypomnienia nie będą działać."); return; }
  }
  setNotify({ [key]: on });
}
// Kopia automatyczna i sprawdzenie wersji – po starcie i po powrocie do aplikacji, bez blokowania ekranu.
function background() {
  setTimeout(async () => {
    const before = JSON.stringify(N.updateInfo(VERSION));
    if (S.db.entries.length) { try { await N.autoBackup(JSON.stringify(S.db, null, 2), D.todayISO()); } catch {} }
    try { await N.checkUpdate(); } catch { /* bez internetu */ }
    if (JSON.stringify(N.updateInfo(VERSION)) !== before) render({ sheet: false });
  }, 2500);
}
// Dotknięcie powiadomienia: przejście we właściwe miejsce.
function openRoute(route) {
  if (!route) return;
  closeAllOverlays();
  if (route === "fill") {
    const cur = D.ym(S.today), months = [D.addMonthsYM(cur, -1), cur];
    const missing = months.flatMap(m => D.monthTotals(S.db, m, S.today).missingDates);
    const month = missing.length ? D.ym(missing[0]) : cur;
    setMonth(month, month === cur ? "today" : "top");
    if (missing.length) startFill(`${month}-01`, `${month}-31`);
  } else if (route === "today") {
    // Widżet: „Dziś” / plus – arkusz dzisiejszego dnia w bieżącym miesiącu.
    setMonth(D.ym(S.today), "today");
    setTimeout(() => openDay(S.today), 50);
  } else if (route.startsWith("month:")) setMonth(route.slice(6));
  else if (route === "backup") setTimeout(() => openPanel("backup"), 50);
  else if (route === "settings") setTimeout(() => openPanel("settings"), 50);
}
let pendingRoute = "";
N.onNotificationTap(extra => { if (S.db) openRoute(extra.route); else pendingRoute = extra.route || ""; });
// Dotknięcie widżetu: „open” tylko otwiera aplikację, „today” i „fill” jak trasy z powiadomień.
N.onWidgetTap(target => {
  const route = target === "open" ? "" : target;
  if (!route) return;
  if (S.db) openRoute(route); else pendingRoute = route;
});
async function startNative() {
  N.setupApp({
    // Systemowy „wstecz”: zamknij górne okno → zamknij aplikację.
    onBack(exit) {
      const top = stack[stack.length - 1];
      if (top) closeOverlay(top); else exit();
    },
    onResume() {
      if (D.todayISO() !== S.today) { S.today = D.todayISO(); render(); }
      rescheduleSoon();
      background();
    }
  });
  S.permission = await N.permissionState();
  if (!N.deviceState().asked) {
    // Pierwsze uruchomienie: zgoda na powiadomienia (Android pyta tylko raz).
    N.writeState({ asked: true });
    S.permission = await N.askPermission();
  }
  rescheduleSoon();
  background();
  if (pendingRoute) { openRoute(pendingRoute); pendingRoute = ""; }
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").catch(e => console.warn("SW:", e));
}

init();

// Plan przypomnień (tylko aplikacja na Androida). Czyste obliczenia – bez telefonu, łatwe do testów.
// Wynik: lista dni – najwyżej jedno powiadomienie dziennie, o wybranej godzinie.
// Tytuł powiadomienia mówi, co zrobić (nazwę aplikacji Android pokazuje sam), treść – szczegóły.
// Gdy jednego dnia wypada kilka spraw: tytuł z najważniejszej, pozostałe jako kolejne linie treści.
// Plan układa się od nowa po każdym zapisie i otwarciu aplikacji. Godzin nie da się wpisać bez otwarcia
// aplikacji, więc wystarczy założyć, że do tego czasu nic nowego nie przybędzie.
import {
  addDaysISO, addMonthsYM, daysInMonth, getDay, isFilled, isWorkday, isMissingDay, monthDays, monthName, monthAcc,
  pluralPL, trackingStart, ym
} from "./data.js";

// missing: "off" | "daily" | "batch"; batch – ile zaległych dni roboczych, zanim przyjdzie przypomnienie.
export const NOTIFY_DEFAULTS = { on: true, hour: 18, missing: "batch", batch: 3, month: true, backup: true };
export const BATCH_LIMITS = [2, 10];

// Ustawienia z danych uzupełnione domyślnymi (starsze dane i kopie ich nie mają).
export function notifyConfig(settings) {
  const saved = settings?.notify && typeof settings.notify === "object" ? settings.notify : {};
  const c = { ...NOTIFY_DEFAULTS };
  for (const k of Object.keys(NOTIFY_DEFAULTS)) if (typeof saved[k] === typeof NOTIFY_DEFAULTS[k]) c[k] = saved[k];
  if (!Number.isInteger(c.hour) || c.hour < 0 || c.hour > 23) c.hour = NOTIFY_DEFAULTS.hour;
  if (!["off", "daily", "batch"].includes(c.missing)) c.missing = NOTIFY_DEFAULTS.missing;
  if (!Number.isInteger(c.batch) || c.batch < BATCH_LIMITS[0] || c.batch > BATCH_LIMITS[1]) c.batch = NOTIFY_DEFAULTS.batch;
  return c;
}

const HORIZON = 45;      // dni do przodu
const REPEAT_EVERY = 2;  // przypomnienie o zaległościach: co 2 dni
const REPEAT_MAX = 8;
const num = (n, one, few, many) => `${n} ${pluralPL(n, one, few, many)}`;
// msg: { title, body, line } – line to jedno zdanie, gdy sprawa nie jest najważniejsza tego dnia.
const msg = (title, body, line) => ({ title, body, line });

// opts: { hourPassed – czy dzisiejsza godzina przypomnień już minęła, lastBackup, firstUse, reportDone }
export function reminderPlan(db, today, config, opts = {}) {
  const days = new Map();
  const last = addDaysISO(today, HORIZON);
  const first = opts.hourPassed ? addDaysISO(today, 1) : today;
  const add = (date, m, prio, route) => {
    if (date < first || date > last) return;
    if (!days.has(date)) days.set(date, []);
    days.get(date).push({ ...m, prio, route });
  };
  const start = trackingStart(db);
  // Puste dni robocze od dziś: wieczorem danego dnia liczą się już jako zaległe.
  const emptyWorkday = iso => (!start || iso >= start) && isWorkday(iso, db.settings) && !isFilled(getDay(db, iso));

  // ---- Zaległe godziny ----
  if (start && config.missing !== "off") {
    // Zaległości z ostatniego czasu: od początku poprzedniego miesiąca (starsze braki widać w aplikacji).
    const from = [start, `${addMonthsYM(ym(today), -1)}-01`].sort()[1];
    let count = 0;
    for (let iso = from; iso < today; iso = addDaysISO(iso, 1)) if (isMissingDay(db, iso, today)) count++;

    if (config.missing === "daily") {
      let before = count; // zaległe przed danym dniem
      for (let iso = today; iso <= last; iso = addDaysISO(iso, 1)) {
        if (!emptyWorkday(iso)) continue;
        const more = before ? `Brakuje też ${num(before, "wcześniejszego dnia", "wcześniejszych dni", "wcześniejszych dni")}.` : "";
        add(iso, msg("Wpisz dzisiejsze godziny", more, `Wpisz dzisiejsze godziny.${more ? " " + more : ""}`), 2, "fill");
        before++;
      }
    } else {
      let found = 0, next = "";
      for (let iso = today; iso <= last && found < REPEAT_MAX; iso = addDaysISO(iso, 1)) {
        if (emptyWorkday(iso)) count++;
        if (count < config.batch || iso < first) continue;
        if (next && iso < next) continue;
        const what = `${num(count, "dzień roboczy", "dni robocze", "dni roboczych")} bez wpisu.`;
        add(iso, msg("Uzupełnij godziny", what, `Uzupełnij godziny: ${what}`), 2, "fill");
        found++;
        next = addDaysISO(iso, REPEAT_EVERY);
      }
    }
  }

  // ---- Koniec miesiąca: 1. dnia podsumowanie poprzedniego ----
  if (start && config.month) {
    for (let m = ym(today); `${m}-01` <= last; m = addMonthsYM(m, 1)) {
      const date = `${m}-01`, prev = addMonthsYM(m, -1);
      if (date < first || `${prev}-${String(daysInMonth(prev)).padStart(2, "0")}` < start) continue;
      if (opts.reportDone?.[prev] === "printed") continue;
      const missing = monthDays(prev).filter(emptyWorkday).length;
      const title = missing ? `${monthName(prev)} – ${num(missing, "dzień", "dni", "dni")} bez wpisu` : `Raport za ${monthAcc(prev)} jest gotowy`;
      add(date, missing
        ? msg(title, "Uzupełnij przed wydrukiem raportu.", `${title}.`)
        : msg(title, "Wszystkie dni są wpisane. Możesz go wydrukować.", `${title} do druku.`), 1, `month:${prev}`);
    }
  }

  // ---- Kopia poza telefonem: co tyle dni, ile w ustawieniu „Przypominaj o kopii” ----
  if (config.backup && db.entries.length) {
    const every = Math.max(1, Number(db.settings.backupReminderDays) || 7);
    const base = (opts.lastBackup || "").slice(0, 10) || opts.firstUse || today;
    let date = addDaysISO(base, every);
    while (date < first) date = addDaysISO(date, every);
    for (let i = 0; i < 2; i++, date = addDaysISO(date, every))
      add(date, msg("Zrób kopię zapasową", "Zapisz ją na Dysku Google albo wyślij sobie mailem.", "Zrób kopię zapasową."), 3, "backup");
  }

  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => {
    const sorted = items.slice().sort((a, b) => a.prio - b.prio);
    const [top, ...rest] = sorted;
    const body = [top.body, ...rest.map(i => i.line)].filter(Boolean).join("\n");
    return { date, title: top.title, body, lines: sorted.map(i => i.line), route: top.route };
  });
}

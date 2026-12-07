// Plan przypomnień (tylko aplikacja na Androida). Czyste obliczenia – bez telefonu, łatwe do testów.
// Wynik: lista dni z liniami tekstu – najwyżej jedno powiadomienie dziennie, o wybranej godzinie.
// Plan układa się od nowa po każdym zapisie i otwarciu aplikacji. Godzin nie da się wpisać bez otwarcia
// aplikacji, więc wystarczy założyć, że do tego czasu nic nowego nie przybędzie.
import {
  addDaysISO, addMonthsYM, daysInMonth, getDay, isFilled, isWorkday, isMissingDay, monthDays, monthName,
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
const dniGen = n => `${n} ${pluralPL(n, "dnia", "dni", "dni")}`;

// opts: { hourPassed – czy dzisiejsza godzina przypomnień już minęła, lastBackup, firstUse, reportDone }
export function reminderPlan(db, today, config, opts = {}) {
  const days = new Map();
  const last = addDaysISO(today, HORIZON);
  const first = opts.hourPassed ? addDaysISO(today, 1) : today;
  const add = (date, line, prio, route) => {
    if (date < first || date > last) return;
    if (!days.has(date)) days.set(date, []);
    days.get(date).push({ line, prio, route });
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
        add(iso, before
          ? `Brakuje godzin za dziś i ${before} ${pluralPL(before, "wcześniejszy dzień", "wcześniejsze dni", "wcześniejszych dni")}.`
          : "Wpisz dzisiejsze godziny.", 2, "fill");
        before++;
      }
    } else {
      let found = 0, next = "";
      for (let iso = today; iso <= last && found < REPEAT_MAX; iso = addDaysISO(iso, 1)) {
        if (emptyWorkday(iso)) count++;
        if (count < config.batch || iso < first) continue;
        if (next && iso < next) continue;
        add(iso, `Brakuje godzin z ${dniGen(count)} roboczych – uzupełnij.`, 2, "fill");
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
      add(date, missing
        ? `${monthName(prev)}: brakuje ${dniGen(missing)}. Uzupełnij przed wydrukiem raportu.`
        : `${monthName(prev)} jest kompletny – możesz wydrukować raport.`, 1, `month:${prev}`);
    }
  }

  // ---- Kopia poza telefonem: co tyle dni, ile w ustawieniu „Przypominaj o kopii” ----
  if (config.backup && db.entries.length) {
    const every = Math.max(1, Number(db.settings.backupReminderDays) || 7);
    const base = (opts.lastBackup || "").slice(0, 10) || opts.firstUse || today;
    let date = addDaysISO(base, every);
    while (date < first) date = addDaysISO(date, every);
    for (let i = 0; i < 2; i++, date = addDaysISO(date, every)) add(date, "Zrób kopię zapasową poza telefonem.", 3, "backup");
  }

  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => {
    const sorted = items.slice().sort((a, b) => a.prio - b.prio);
    return { date, lines: sorted.map(i => i.line), route: sorted[0].route };
  });
}

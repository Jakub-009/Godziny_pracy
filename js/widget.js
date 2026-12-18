// Dane dla widżetów na ekranie głównym (Android). Czyste funkcje, bez DOM.
// Widżet nie widzi danych aplikacji, więc po każdym zapisie dostaje gotowe teksty i stany dni na dziś i kolejne dni
// (braki i „dziś” zależą od daty, więc po północy widżet przechodzi na następny dzień sam).
// Bez kwot: ekran główny widzi każdy, kto zerknie na telefon.
import * as D from "./data.js";

export const WIDGET_DAYS = 14;
const LEAVE_SHORT = { paid: "urlop", unpaid: "bezpł.", sick: "L4", off: "wolne" };
const WEEK = ["pn", "wt", "śr", "czw", "pt", "sb", "nd"];

// Stan dnia dla znacznika: praca, urlop/L4/wolne, brak wpisu, przyszły, wolny (bez wpisu, nie roboczy), pusty roboczy.
export function dayState(db, iso, today) {
  const day = D.getDay(db, iso), status = D.dayStatus(day);
  if (status) return status;
  if (D.dayMinutes(day) > 0) return "work";
  if (D.isMissingDay(db, iso, today)) return "miss";
  if (iso > today) return "future";
  return D.isWorkday(iso, db.settings) ? "" : "free";
}

const dayText = (db, iso, today, state) => {
  if (iso === today && state !== "work" && !LEAVE_SHORT[state]) return "dziś";
  if (state === "work") return D.fmtHM(D.dayMinutes(D.getDay(db, iso)));
  if (LEAVE_SHORT[state]) return LEAVE_SHORT[state];
  return state === "miss" ? "–" : "";
};

export function widgetDay(db, date) {
  const month = D.ym(date);
  const totals = D.monthTotals(db, month, date);
  const days = D.monthDays(month);
  const cal = days.map(iso => ({ d: +iso.slice(8), s: dayState(db, iso, date),
    red: D.weekdayIndex(iso) === 6 || !!D.holidayName(iso) }));
  const monday = D.addDaysISO(date, -D.weekdayIndex(date));
  const week = WEEK.map((label, i) => {
    const iso = D.addDaysISO(monday, i), state = dayState(db, iso, date);
    return { label, d: +iso.slice(8), s: state, text: dayText(db, iso, date, state), today: iso === date };
  });
  const hours = D.fmtHM(totals.min);
  const missing = totals.missing;
  const missingText = missing ? `${missing} ${D.pluralPL(missing, "dzień", "dni", "dni")} bez wpisu` : "";
  return {
    date, month: D.monthName(month), hours, lead: D.weekdayIndex(days[0]), today: +date.slice(8), cal, week, missing, missingText,
    label: `Czas pracy. ${D.monthName(month)}: ${hours} godzin.${missing ? " " + missingText + "." : ""}`
  };
}

export function widgetSnapshot(db, today, theme = "green") {
  return { v: 1, theme: ["green", "navy", "graphite"].includes(theme) ? theme : "green",
    days: Array.from({ length: WIDGET_DAYS }, (_, i) => widgetDay(db, D.addDaysISO(today, i))) };
}

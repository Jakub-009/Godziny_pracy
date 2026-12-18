// Testy obliczeń (bez telefonu): braki, święta, plan przypomnień. Uruchamiane przy budowaniu APK (npm test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEmptyDB, normalize, monthTotals, holidayName, isMissingDay, addShift, setStatus } from "../js/data.js";
import { reminderPlan, notifyConfig, NOTIFY_DEFAULTS } from "../js/reminders.js";
import { widgetSnapshot } from "../js/widget.js";

// Dni robocze pn–pt z godzinami 6–14 od `from` do `to` (włącznie).
function dbWith(from, to, skip = []) {
  const db = createEmptyDB();
  for (let d = new Date(from); d <= new Date(to); d.setDate(d.getDate() + 1)) {
    const iso = d.toISOString().slice(0, 10), wd = d.getDay();
    if (wd === 0 || wd === 6 || skip.includes(iso) || holidayName(iso)) continue;
    addShift(db, iso, "06:00", "14:00");
  }
  return normalize(db);
}

test("braki liczą się dopiero od pierwszego wpisu", () => {
  const db = dbWith("2026-11-16", "2026-11-20");
  assert.equal(isMissingDay(db, "2026-11-10", "2026-12-07"), false); // przed początkiem ewidencji
  assert.equal(isMissingDay(db, "2026-11-23", "2026-12-07"), true);
  assert.equal(monthTotals(db, "2026-10", "2026-12-07").missing, 0);
  assert.equal(monthTotals(createEmptyDB(), "2026-11", "2026-12-07").missing, 0); // pusta aplikacja: bez braków
});

test("Wigilia wolna od 2025 r.", () => {
  assert.equal(holidayName("2024-12-24"), "");
  assert.equal(holidayName("2025-12-24"), "Wigilia");
});

test("domyślne ustawienia powiadomień i odrzucanie złych wartości", () => {
  assert.deepEqual(notifyConfig({}), NOTIFY_DEFAULTS);
  const c = notifyConfig({ notify: { hour: 30, missing: "xyz", batch: 99, month: false } });
  assert.equal(c.hour, NOTIFY_DEFAULTS.hour);
  assert.equal(c.missing, "batch");
  assert.equal(c.batch, 3);
  assert.equal(c.month, false);
});

test("zaległe: przypomnienie, gdy zbiorą się 3 puste dni, potem co 2 dni", () => {
  // Wypełnione do piątku 4.12; dziś poniedziałek 7.12, przed godziną przypomnień.
  const db = dbWith("2026-11-02", "2026-12-04");
  const cfg = { ...NOTIFY_DEFAULTS, month: false, backup: false };
  const plan = reminderPlan(db, "2026-12-07", cfg, { hourPassed: false });
  // pn 7, wt 8, śr 9 puste → trzeci pusty dzień to środa 9.12
  assert.equal(plan[0].date, "2026-12-09");
  assert.match(plan[0].lines[0], /3 dni/);
  assert.equal(plan[1].date, "2026-12-11");
  assert.match(plan[1].lines[0], /5 dni/);
  assert.equal(plan[0].route, "fill");
  assert.equal(plan[0].title, "Uzupełnij godziny");
  assert.equal(plan[0].body, "3 dni robocze bez wpisu.");
});

test("zaległe: dzisiejsza godzina minęła – start od jutra, z policzonym dzisiejszym dniem", () => {
  const db = dbWith("2026-11-02", "2026-12-04");
  const cfg = { ...NOTIFY_DEFAULTS, batch: 2, month: false, backup: false };
  const plan = reminderPlan(db, "2026-12-07", cfg, { hourPassed: true });
  assert.equal(plan[0].date, "2026-12-08");
  assert.match(plan[0].lines[0], /2 dni/);
});

test("zaległe: tryb codzienny pomija weekendy i wpisany urlop", () => {
  const db = dbWith("2026-11-02", "2026-12-04");
  setStatus(db, "2026-12-08", "paid");
  const cfg = { ...NOTIFY_DEFAULTS, missing: "daily", month: false, backup: false };
  const dates = reminderPlan(db, "2026-12-07", cfg).map(d => d.date);
  assert.ok(dates.includes("2026-12-07"));
  assert.ok(!dates.includes("2026-12-08")); // urlop
  assert.ok(!dates.includes("2026-12-12") && !dates.includes("2026-12-13")); // weekend
});

test("koniec miesiąca: 1. dnia – kompletny albo ile brakuje", () => {
  const cfg = { ...NOTIFY_DEFAULTS, missing: "off", backup: false };
  // grudzień wypełniony do końca (z wyprzedzeniem) → 1.01 „kompletny”
  const full = dbWith("2026-11-02", "2026-12-31");
  const jan = reminderPlan(full, "2026-12-07", cfg).find(d => d.date === "2027-01-01");
  assert.equal(jan.title, "Raport za grudzień jest gotowy");
  assert.equal(jan.route, "month:2026-12");
  // wypełniony do 4.12 → brakuje reszty dni roboczych grudnia
  const part = dbWith("2026-11-02", "2026-12-04");
  const jan2 = reminderPlan(part, "2026-12-07", cfg).find(d => d.date === "2027-01-01");
  assert.match(jan2.title, /^Grudzień – \d+ dni bez wpisu$/);
  // już wydrukowany → bez przypomnienia
  assert.equal(reminderPlan(full, "2026-12-07", cfg, { reportDone: { "2026-12": "printed" } }).find(d => d.date === "2027-01-01"), undefined);
});

test("jedno powiadomienie dziennie – kilka spraw w jednym", () => {
  const db = dbWith("2026-11-02", "2026-12-04");
  db.settings.backupReminderDays = 2;
  const plan = reminderPlan(db, "2026-12-07", { ...NOTIFY_DEFAULTS, month: false }, { lastBackup: "2026-12-07T10:00:00Z" });
  const dates = plan.map(d => d.date);
  assert.equal(new Set(dates).size, dates.length);
  const both = plan.find(d => d.date === "2026-12-09");
  assert.equal(both.lines.length, 2);
  assert.equal(both.route, "fill"); // zaległe ważniejsze niż kopia
  assert.equal(both.title, "Uzupełnij godziny"); // tytuł z najważniejszej sprawy, kopia jako druga linia treści
  assert.match(both.body, /\nZrób kopię zapasową\.$/);
});

test("pusta aplikacja – brak przypomnień", () => {
  assert.deepEqual(reminderPlan(createEmptyDB(), "2026-12-07", NOTIFY_DEFAULTS), []);
});

test("odmiana liczb i miesięcy w tekstach", async () => {
  const { pluralPL, monthLoc, monthAcc } = await import("../js/data.js");
  const dni = n => `${n} ${pluralPL(n, "dzień", "dni", "dni")}`;
  assert.deepEqual([0, 1, 2, 5, 12, 21, 22].map(dni), ["0 dni", "1 dzień", "2 dni", "5 dni", "12 dni", "21 dni", "22 dni"]);
  assert.equal(pluralPL(22, "dzień wolny", "dni wolne", "dni wolnych"), "dni wolne");
  assert.equal(pluralPL(12, "dzień wolny", "dni wolne", "dni wolnych"), "dni wolnych");
  assert.equal(monthLoc("2026-12"), "grudniu");
  assert.equal(monthLoc("2026-11"), "listopadzie");
  assert.equal(monthAcc("2026-02"), "luty");
});

test("tryb codzienny: tytuł i treść", () => {
  const db = dbWith("2026-11-02", "2026-12-04");
  const cfg = { ...NOTIFY_DEFAULTS, missing: "daily", month: false, backup: false };
  const plan = reminderPlan(db, "2026-12-07", cfg);
  assert.equal(plan[0].title, "Wpisz dzisiejsze godziny");
  assert.equal(plan[0].body, "");
  assert.equal(plan[1].body, "Brakuje też 1 wcześniejszego dnia.");
});

test("6.3 – widżet: godziny miesiąca, braki, kalendarz i tydzień na dziś i kolejne dni, bez kwot", () => {
  const db = dbWith("2026-12-01", "2026-12-15", ["2026-12-09"]);
  setStatus(db, "2026-12-09", "sick");
  db.settings.rate = 40;
  const snap = widgetSnapshot(db, "2026-12-18", "navy");
  assert.equal(snap.theme, "navy");
  assert.equal(snap.days.length, 14);
  const [today, tomorrow] = snap.days;
  assert.equal(today.month, "Grudzień");
  assert.equal(today.hours, "80:00"); // 10 dni × 8 godz.
  assert.equal(today.missing, 2);      // 16 i 17 grudnia
  assert.equal(today.missingText, "2 dni bez wpisu");
  assert.equal(today.lead, 1);         // 1 grudnia 2026 to wtorek
  assert.equal(today.cal[8].s, "sick");
  assert.equal(today.cal[15].s, "miss");
  assert.equal(today.cal[0].s, "work");
  assert.equal(today.cal[19].s, "future");
  assert.equal(today.cal[5].red, true); // niedziela 6 grudnia
  assert.deepEqual(today.week.map(d => d.text), ["8:00", "8:00", "–", "–", "dziś", "", ""]);
  assert.equal(today.week[4].today, true);
  // Następny dzień: piątek 18 grudnia też jest już brakiem.
  assert.equal(tomorrow.missing, 3);
  assert.doesNotMatch(JSON.stringify(snap), /zł|PLN/);
  assert.equal(widgetSnapshot(db, "2026-12-18", "pink").theme, "green");
});

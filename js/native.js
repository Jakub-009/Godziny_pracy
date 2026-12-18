// Funkcje dostępne tylko w aplikacji na Androida (Capacitor). W przeglądarce nic nie robią.
// Stan urządzenia (kopia automatyczna, sprawdzanie wersji, zgoda na powiadomienia) jest w osobnym kluczu
// localStorage – to nie są dane godzin, więc nie trafia do kopii zapasowej.

const capacitor = () => globalThis.Capacitor;
export const isNative = () => Boolean(capacitor()?.isNativePlatform?.());
const plugin = name => capacitor()?.Plugins?.[name] ?? null;

// Uzupełniane przy budowaniu APK (scripts/build-web.mjs): repozytorium GitHuba i numer budowania.
const REPO = "__GITHUB_REPO__";
export const BUILD = /^\d+$/.test("__BUILD__") ? "__BUILD__" : "";

// ---------- stan urządzenia ----------
const KEY = "czas_pracy_device";
export function deviceState() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; }
}
export function writeState(change) {
  const state = { ...deviceState(), ...change };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* brak miejsca – nic ważnego */ }
  return state;
}

// ---------- pasek stanu: jasne albo ciemne ikony ----------
export function setBarsDark(dark) {
  // DARK = jasne ikony na ciemnym tle.
  plugin("SystemBars")?.setStyle?.({ style: dark ? "DARK" : "LIGHT" })?.catch?.(() => {});
}

// ---------- przycisk wstecz, powrót do aplikacji ----------
export function setupApp({ onBack, onResume }) {
  const app = plugin("App");
  if (!app) return;
  app.addListener("backButton", () => onBack(() => app.exitApp()));
  app.addListener("appStateChange", state => { if (state.isActive) onResume(); });
}

// ---------- drukowanie raportu (systemowe okno druku Androida, z opcją „Zapisz jako PDF”) ----------
// Wtyczka „Drukarka” jest częścią tej aplikacji – dopisuje ją scripts/patch-android.mjs.
export const canPrint = () => isNative() && !!plugin("Drukarka");
export async function printHTML(html, name) {
  const printer = plugin("Drukarka");
  if (!printer) throw new Error("Drukowanie nie jest dostępne w tej wersji aplikacji.");
  await printer.print({ html, name });
}

// ---------- kopia: systemowe „Udostępnij” ----------
export async function shareBackup(name, json) {
  const files = plugin("Filesystem"), share = plugin("Share");
  if (!files || !share) throw new Error("Udostępnianie nie jest dostępne.");
  const saved = await files.writeFile({ path: name, data: json, directory: "CACHE", encoding: "utf8" });
  try {
    await share.share({ title: "Kopia zapasowa – Czas pracy", dialogTitle: "Zapisz albo wyślij kopię", files: [saved.uri] });
  } catch (error) {
    // Zamknięcie okna udostępniania to nie błąd – kopia po prostu nie powstała.
    if (/cancel/i.test(error?.message ?? "")) return false;
    throw new Error("Nie udało się udostępnić kopii.");
  }
  return true;
}

// ---------- kopia automatyczna do Dokumenty/Czas pracy ----------
// Plik zostaje nawet po odinstalowaniu aplikacji. Robi się przy otwarciu, gdy od poprzedniej minęło 7 dni.
// Trzymamy 4 ostatnie pliki. Nie chroni przed zgubieniem telefonu – od tego jest „Udostępnij kopię”.
export const AUTO_FOLDER = "Czas pracy";
const AUTO_KEEP = 4, AUTO_EVERY = 7;
const daysSince = (iso, today) => Math.round((Date.parse(today) - Date.parse(iso)) / 864e5);

export async function autoBackup(json, today, { force = false } = {}) {
  const files = plugin("Filesystem");
  if (!isNative() || !files) return null;
  const prev = deviceState().autoBackup ?? {};
  if (!force) {
    if (prev.ok && prev.last && daysSince(prev.last, today) < AUTO_EVERY) return null;
    if (!prev.ok && prev.tried === today) return null; // po błędzie próbujemy raz dziennie
  }
  const now = new Date();
  const name = `czas-pracy-auto_${today}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}.json`;
  let result;
  try {
    await files.writeFile({ path: `${AUTO_FOLDER}/${name}`, data: json, directory: "DOCUMENTS", encoding: "utf8", recursive: true });
    try {
      const listing = await files.readdir({ path: AUTO_FOLDER, directory: "DOCUMENTS" });
      const names = (listing.files ?? []).map(f => typeof f === "string" ? f : f.name)
        .filter(f => /^czas-pracy-auto_.*\.json$/.test(f)).sort();
      for (const old of names.slice(0, Math.max(0, names.length - AUTO_KEEP))) {
        // Pliki z poprzedniej instalacji Android może blokować – wtedy zostają.
        try { await files.deleteFile({ path: `${AUTO_FOLDER}/${old}`, directory: "DOCUMENTS" }); } catch { /* zostaje */ }
      }
    } catch { /* sprzątanie nieobowiązkowe */ }
    result = { last: today, ok: true, tried: today, file: name };
  } catch (error) {
    result = { last: prev.last ?? null, ok: false, tried: today, file: prev.file ?? null, error: error?.message ?? "" };
  }
  writeState({ autoBackup: result });
  return result;
}

// ---------- nowa wersja na GitHubie (zakładka Releases) ----------
function parseVersion(text) {
  const m = String(text ?? "").match(/^v?(\d+)\.(\d+)\.(\d+)(?:-(\d+))?/);
  return m ? { parts: [1, 2, 3].map(i => Number(m[i])), build: m[4] ? Number(m[4]) : null } : null;
}
export function isNewer(tag, current, build = BUILD) {
  const remote = parseVersion(tag), mine = parseVersion(current);
  if (!remote || !mine) return false;
  for (let i = 0; i < 3; i++) if (remote.parts[i] !== mine.parts[i]) return remote.parts[i] > mine.parts[i];
  return remote.build != null && /^\d+$/.test(String(build)) && remote.build > Number(build);
}
export const canCheckUpdates = () => isNative() && /^[\w.-]+\/[\w.-]+$/.test(REPO);

export async function checkUpdate({ force = false } = {}) {
  if (!canCheckUpdates()) return null;
  const prev = deviceState().update ?? {};
  if (!force && prev.checked && Date.now() - Date.parse(prev.checked) < 12 * 3600e3) return prev;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: { Accept: "application/vnd.github+json" }, signal: controller.signal });
    if (!res.ok) throw new Error("GitHub " + res.status);
    const release = await res.json();
    return writeState({ update: { checked: new Date().toISOString(), tag: release.tag_name ?? "",
      url: release.html_url ?? `https://github.com/${REPO}/releases/latest` } }).update;
  } finally {
    clearTimeout(timer);
  }
}
export function updateInfo(current) {
  const u = deviceState().update;
  if (!isNative() || !u?.tag || !isNewer(u.tag, current)) return null;
  return { version: parseVersion(u.tag).parts.join("."), url: u.url };
}

// ---------- powiadomienia ----------
const CHANNEL = "przypomnienia";
const ICON = { smallIcon: "ic_stat_czas_pracy", iconColor: "#1F5745" };

export async function permissionState() {
  const n = plugin("LocalNotifications");
  if (!n) return "unavailable";
  try { return (await n.checkPermissions()).display; } catch { return "unavailable"; }
}
export async function askPermission() {
  const n = plugin("LocalNotifications");
  if (!n) return "unavailable";
  try { return (await n.requestPermissions()).display; } catch { return "denied"; }
}

let channelReady = false;
async function ensureChannel(n) {
  if (channelReady) return;
  try {
    await n.createChannel({ id: CHANNEL, name: "Przypomnienia", description: "Dni bez wpisu, raport za miesiąc, kopia zapasowa", importance: 4, visibility: 1 });
  } catch { /* kanał domyślny też zadziała */ }
  channelReady = true;
}

const at = (date, hour) => { const [y, m, d] = date.split("-").map(Number); return new Date(y, m - 1, d, hour, 0, 0, 0); };
const idOf = date => Number(date.replace(/-/g, "")); // jedno powiadomienie na dzień

// plan z reminders.js: [{date, title, body, route}]
export async function schedule(plan, config) {
  const n = plugin("LocalNotifications");
  if (!isNative() || !n) return;
  const pending = await n.getPending();
  if (pending.notifications?.length) await n.cancel({ notifications: pending.notifications.map(row => ({ id: row.id })) });
  if (!config.on || await permissionState() !== "granted") return;
  await ensureChannel(n);
  const now = new Date();
  const list = [];
  for (const day of plan) {
    const when = at(day.date, config.hour);
    if (when <= now) continue;
    const body = day.body || "";
    list.push({ id: idOf(day.date), title: day.title, body, largeBody: body, extra: { route: day.route },
      schedule: { at: when, allowWhileIdle: true }, channelId: CHANNEL, isExactNotification: false, ...ICON });
  }
  if (list.length) await n.schedule({ notifications: list.slice(0, 60) });
}

export async function testNotification() {
  const n = plugin("LocalNotifications");
  if (!n) return;
  await ensureChannel(n);
  await n.schedule({ notifications: [{ id: 1, title: "Powiadomienie testowe", body: "Tak będą wyglądać przypomnienia.", channelId: CHANNEL, ...ICON,
    isExactNotification: false, extra: { route: "settings" } }] });
}

// ---------- widżety na ekranie głównym ----------
// Natywna część: android-extra/ (kopiowana do projektu Androida przy budowaniu).
let widgetPlugin, lastWidget = "";
export async function updateWidget(snapshot) {
  if (!isNative()) return;
  widgetPlugin ??= plugin("CzasWidget") ?? capacitor()?.registerPlugin?.("CzasWidget") ?? null;
  const json = JSON.stringify(snapshot);
  if (!widgetPlugin || json === lastWidget) return;
  try { await widgetPlugin.update({ snapshot: json }); lastWidget = json; }
  catch { /* widżet zostaje z poprzednimi danymi */ }
}

// Dotknięcie widżetu: czaspracy://open (sama aplikacja), ://today (wpis na dziś), ://fill (uzupełnianie braków).
// Zimny start: adres z getLaunchUrl. Aplikacja w tle: zdarzenie appUrlOpen.
const widgetTarget = url => {
  const match = /^czaspracy:\/\/([a-z]+)/.exec(String(url ?? ""));
  return match && ["open", "today", "fill"].includes(match[1]) ? match[1] : null;
};
export async function onWidgetTap(callback) {
  const app = plugin("App");
  if (!app) return;
  try {
    app.addListener("appUrlOpen", event => { const target = widgetTarget(event?.url); if (target) callback(target); });
    const target = widgetTarget((await app.getLaunchUrl())?.url);
    if (target) callback(target);
  } catch { /* bez widżetu */ }
}

export function onNotificationTap(callback) {
  try {
    plugin("LocalNotifications")?.addListener?.("localNotificationActionPerformed", action => callback(action?.notification?.extra ?? {}));
  } catch { /* bez powiadomień */ }
}

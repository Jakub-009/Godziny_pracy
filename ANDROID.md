# Czas pracy jako aplikacja Android (APK)

Ta sama aplikacja co w przeglądarce, spakowana jako plik APK – z powiadomieniami i drukowaniem przez system Androida.
Plik APK buduje automat na GitHubie (GitHub Actions). Nie trzeba instalować Android Studio.

## Jednorazowe przygotowanie

### 1. Pliki w repozytorium
Wgraj do repozytorium nowe i zmienione pliki z paczki (z zachowaniem folderów: `js/`, `css/`, `scripts/`, `tests/`).

Usuń z głównego folderu stare kopie: `app.js`, `data.js`, `views.js`, `report.js`
(aplikacja używa tych z folderu `js/`).

Foldery zaczynające się od kropki GitHub w przeglądarce czasem pomija, więc dwa pliki dodaj ręcznie:
**Add file → Create new file**, wpisz nazwę i wklej zawartość:

- `.github/workflows/android.yml` (z paczki)
- `.gitignore` (z paczki)

### 2. Sekrety (klucz do podpisywania)
W repozytorium: **Settings → Secrets and variables → Actions → New repository secret**.
Dodaj cztery sekrety – nazwy i wartości są w pliku `SEKRETY-GitHub-Czas-pracy.txt`:

| Nazwa | Co to jest |
|---|---|
| `KEYSTORE_BASE64` | klucz podpisu zapisany jako tekst |
| `KEYSTORE_PASSWORD` | hasło do klucza |
| `KEY_ALIAS` | `czaspracy` |
| `KEY_PASSWORD` | to samo hasło co wyżej |

**Ważne:** plik `czas-pracy-release.keystore` i plik z sekretami schowaj w bezpiecznym miejscu (menedżer haseł, Dysk Google).
Każda kolejna wersja musi być podpisana tym samym kluczem – bez niego nowej wersji nie da się zainstalować
na starą, a odinstalowanie usuwa dane. Nie wgrywaj klucza do repozytorium.

## Budowanie APK

1. Zakładka **Actions → Android APK → Run workflow → Run workflow**.
2. Po ok. 5–10 minutach zielony znaczek = gotowe.
3. Plik jest w zakładce **Releases** (strona główna repozytorium, po prawej) jako `Czas-pracy-6.1.0-N.apk`.

Jeśli coś pójdzie nie tak (czerwony znaczek), otwórz przebieg, kliknij czerwony krok i skopiuj ostatnie linijki błędu.

## Instalacja na telefonie (Samsung)

1. Na telefonie otwórz stronę **Releases** repozytorium i pobierz plik `.apk`.
2. Otwórz pobrany plik. Telefon zapyta o zgodę na instalację z Chrome – zezwól.
3. Jeśli Samsung zablokuje instalację: **Ustawienia → Bezpieczeństwo i prywatność → Blokada automatyczna** – wyłącz na czas instalacji.
4. Jeśli Play Protect ostrzeże o nieznanej aplikacji: **Więcej szczegółów → Zainstaluj mimo to**.
5. Przy pierwszym uruchomieniu zgódź się na powiadomienia.

## Przeniesienie danych z wersji w przeglądarce

Aplikacja ma osobną pamięć niż Chrome, więc dane przenosisz raz:

1. W wersji przeglądarkowej (nowy adres po zmianie nazwy repozytorium: `https://jakub-009.github.io/Godziny_pracy/`):
   **Menu → Kopia zapasowa → Udostępnij kopię** i zapisz plik (np. na Dysku Google albo w Pobranych).
2. W aplikacji: na Starcie **Wczytaj kopię** (albo Menu → Kopia zapasowa → Wczytaj kopię z pliku) i wybierz ten plik.

Wersja w przeglądarce działa dalej, ale to dwie osobne kopie danych – wpisuj godziny tylko w jednej.

## Drukowanie raportu

Przycisk drukarki otwiera systemowe okno druku Androida: wybierasz drukarkę albo **Zapisz jako PDF**
(PDF możesz potem wysłać mailem). Raport wygląda tak samo jak z przeglądarki.

## Powiadomienia

Ustawienia → Powiadomienia. Przychodzi **najwyżej jedno dziennie** (o wybranej godzinie, domyślnie 18:00), z listą spraw.
Dotknięcie otwiera właściwe miejsce.

- **Zaległe godziny** – do wyboru:
  - *Gdy się zbiorą* (domyślnie): gdy zbiorą się 3 puste dni robocze (liczbę zmienisz), potem co 2 dni, aż uzupełnisz.
    Dotknięcie od razu włącza „uzupełnij po kolei”.
  - *Codziennie*: w dzień roboczy, gdy dzisiejszy dzień jest pusty.
  - *Wyłączone*.
- **Koniec miesiąca** – 1. dnia: „Listopad jest kompletny – możesz wydrukować raport” albo „Listopad: brakuje 2 dni”.
  Nie przychodzi, jeśli raport za ten miesiąc już wydrukowałeś.
- **Kopia zapasowa** – co tyle dni, ile w ustawieniu „Przypominaj o kopii”, licząc od ostatniej kopii udostępnionej poza telefon.
- Dni robocze to te z Ustawień (soboty/niedziele/święta). Urlop, L4 i dzień wolny nie są zaległością.
- Puste dni sprzed pierwszego wpisu się nie liczą.
- Przypomnienia mogą przyjść kilkanaście minut po ustawionej godzinie – Android grupuje je, żeby oszczędzać baterię.
- Po każdym zapisie, otwarciu i powrocie do aplikacji lista przypomnień układa się od nowa.

## Kopia automatyczna

Przy otwarciu aplikacji, jeśli od poprzedniej minęło 7 dni, zapisuje się plik w **Dokumenty/Czas pracy**
(4 ostatnie pliki). Ten plik zostaje nawet po odinstalowaniu aplikacji – po ponownej instalacji
wczytasz go przez **Kopia zapasowa → Wczytaj kopię z pliku**. Nie chroni przed zgubieniem telefonu – od tego jest
„Udostępnij kopię” (Dysk Google, mail).

## Sprawdzanie aktualizacji

Aplikacja raz na 12 godzin sprawdza na GitHubie (zakładka Releases tego repozytorium), czy jest nowszy APK.
Jeśli tak – na górze bieżącego miesiąca pojawia się „Dostępna wersja…” z przyciskiem Pobierz.
Można też sprawdzić ręcznie: Menu → O aplikacji. Repozytorium musi być publiczne (tak jak przy GitHub Pages).

## Widżety na ekranie głównym

Od wersji 6.3. Przytrzymaj puste miejsce na ekranie → Widżety → Czas pracy. Do wyboru cztery:

- **Kalendarz** (4×2) – godziny w miesiącu, dni bez wpisu, przycisk „Dziś” i kalendarz miesiąca z kreskami jak w aplikacji,
- **Kalendarz (mały)** (2×2) – sam kalendarz z sumą godzin,
- **Tydzień** (4×2) – godziny w miesiącu, dni bez wpisu, plus i bieżący tydzień (godziny, urlop, L4, brak wpisu),
- **Tydzień (mały)** (2×2) – godziny w miesiącu, dni bez wpisu i plus.

Dotknięcie widżetu otwiera aplikację, „Dziś” i plus – wpis na dziś, „dni bez wpisu” – uzupełnianie braków.
Widżet nie pokazuje kwot (ekran główny widzi każdy). Kolor jest taki jak w Ustawieniach aplikacji, tryb ciemny – jak w telefonie.

Dane widżet dostaje od aplikacji po każdym zapisie, od razu na dziś i dwa tygodnie naprzód, więc po północy przechodzi
na nowy dzień sam. Po instalacji aktualizacji trzeba raz otworzyć aplikację, żeby widżet dostał dane.
Pliki: `js/widget.js` (dane), `android-extra/` (Java, układy, czcionki, podglądy), dołączane przy budowaniu przez
`scripts/patch-android.mjs`.

## Aktualizacja aplikacji

1. Wgraj zmienione pliki do repozytorium.
2. Zmień numer wersji w `package.json` (pole `"version"`) i w `js/app.js` (`VERSION`), np. na `6.1.1`.
3. W `sw.js` zmień nazwę pamięci (`CACHE`), żeby wersja w przeglądarce też się odświeżyła.
4. **Actions → Android APK → Run workflow**.
5. Pobierz nowy APK i zainstaluj na starą wersję – dane zostają.

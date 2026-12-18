// Dostosowuje wygenerowany projekt Androida (folder android/):
//  - numer i nazwa wersji (z package.json i numeru budowania),
//  - podpis wydania kluczem z sekretów GitHuba,
//  - drukowanie raportu: własna wtyczka „Drukarka” (systemowe okno druku Androida, także „Zapisz jako PDF”),
//  - rozmiar tekstu: rośnie z ustawieniem „Rozmiar czcionki” telefonu, ale najwyżej do 130%,
//  - ikonka powiadomień i ikona aplikacji rysowane wektorowo (zegar jak na ikonie wersji z przeglądarki),
//  - uprawnienia do zapisu kopii w Dokumentach (Android 10 i starsze),
//  - widżety na ekran główny: Kalendarz i Tydzień, każdy 4×2 i 2×2 (pliki z android-extra/).
// Można uruchamiać wiele razy – zmiany nie dublują się.
import { cpSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const cap = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
const versionName = pkg.version;
const versionCode = parseInt(process.env.VERSION_CODE || process.env.GITHUB_RUN_NUMBER || '1', 10);

const gradlePath = 'android/app/build.gradle';
if (!existsSync(gradlePath)) throw new Error('Brak android/app/build.gradle – najpierw „npx cap add android”.');
let g = readFileSync(gradlePath, 'utf8');

// wersja
g = g.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
g = g.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);

// bez zaciemniania kodu – mniejsze ryzyko, że coś z wtyczek zniknie
g = g.replace(/minifyEnabled\s+true/, 'minifyEnabled false');

// podpis wydania (dane ze zmiennych środowiskowych ustawianych przez GitHub Actions)
if (!g.includes('signingConfigs {')) {
  g = g.replace(/(\n\s*buildTypes\s*\{)/, `
    signingConfigs {
        release {
            if (System.getenv("KEYSTORE_PATH")) {
                storeFile = file(System.getenv("KEYSTORE_PATH"))
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }$1`);
  g = g.replace(/(release\s*\{\s*\n)(\s*minifyEnabled)/, `$1            if (System.getenv("KEYSTORE_PATH")) {
                signingConfig = signingConfigs.release
            }
$2`);
}
if (!g.includes('signingConfig = signingConfigs.release')) throw new Error('Nie udało się dodać podpisu do build.gradle.');
writeFileSync(gradlePath, g);

// ---------- drukowanie: wtyczka „Drukarka” ----------
// Przeglądarka wbudowana w aplikację (WebView) nie obsługuje window.print(). Wtyczka wczytuje HTML raportu
// do osobnego, niewidocznego WebView i oddaje go systemowemu drukowaniu (PrintManager) – to samo okno co w Chrome.
const pkgName = cap.appId;
const javaDir = `android/app/src/main/java/${pkgName.replace(/\./g, '/')}`;
if (!existsSync(javaDir)) throw new Error(`Brak folderu ${javaDir} – sprawdź appId w capacitor.config.json.`);
writeFileSync(`${javaDir}/DrukarkaPlugin.java`, `package ${pkgName};

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Drukarka")
public class DrukarkaPlugin extends Plugin {
    // Referencja trzyma WebView przy życiu, dopóki system nie skończy przygotowywać wydruku.
    private WebView printView;

    @PluginMethod
    public void print(PluginCall call) {
        final String html = call.getString("html");
        final String name = call.getString("name", "Ewidencja czasu pracy");
        if (html == null || html.isEmpty()) {
            call.reject("Raport nie zawiera danych.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                WebView view = new WebView(getActivity());
                view.getSettings().setJavaScriptEnabled(false);
                view.getSettings().setTextZoom(100); // raport zawsze w normalnym rozmiarze, niezależnie od czcionki telefonu
                view.setWebViewClient(new WebViewClient() {
                    private boolean started = false;

                    @Override
                    public void onPageFinished(WebView v, String url) {
                        if (started) return;
                        started = true;
                        // Chwila na wczytanie czcionki zapisanej w raporcie.
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            try {
                                PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                                PrintDocumentAdapter adapter = v.createPrintDocumentAdapter(name);
                                PrintAttributes attributes = new PrintAttributes.Builder()
                                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                        .build();
                                manager.print(name, adapter, attributes);
                                call.resolve();
                            } catch (Exception e) {
                                call.reject("Nie udało się otworzyć okna drukowania.", e); // szczegóły błędu – w logu, nie na ekranie
                            }
                        }, 400);
                    }
                });
                printView = view;
                view.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                call.reject("Nie udało się przygotować raportu.", e);
            }
        });
    }
}
`);

// Największe powiększenie tekstu w aplikacji (1.3 = 130%). Większe ustawienie telefonu jest przycinane do tej wartości.
const MAX_TEXT_SCALE = 1.3;

// Rejestracja wtyczki w głównej aktywności (Java albo Kotlin – zależnie od tego, co wygenerował Capacitor).
const activity = readdirSync(javaDir).find(f => /^MainActivity\.(java|kt)$/.test(f));
if (!activity) throw new Error(`Brak MainActivity w ${javaDir}.`);
if (activity.endsWith('.java')) {
  writeFileSync(`${javaDir}/${activity}`, `package ${pkgName};

import android.content.res.Configuration;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Tekst w aplikacji rośnie razem z ustawieniem „Rozmiar czcionki” w telefonie, ale najwyżej do 130%.
    // Przy większym powiększeniu ekran aplikacji przestaje się mieścić.
    private static final float MAX_TEXT_SCALE = ${MAX_TEXT_SCALE}f;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DrukarkaPlugin.class);
        registerPlugin(CzasWidgetPlugin.class);
        super.onCreate(savedInstanceState);
        applyTextZoom();
    }

    @Override
    public void onResume() {
        super.onResume();
        applyTextZoom();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyTextZoom();
    }

    private void applyTextZoom() {
        if (getBridge() == null) return;
        WebView web = getBridge().getWebView();
        if (web == null) return;
        float scale = getResources().getConfiguration().fontScale;
        web.getSettings().setTextZoom(Math.round(Math.min(scale, MAX_TEXT_SCALE) * 100));
    }
}
`);
} else {
  writeFileSync(`${javaDir}/${activity}`, `package ${pkgName}

import android.content.res.Configuration
import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    // Tekst rośnie z „Rozmiarem czcionki” telefonu, ale najwyżej do 130%.
    private val maxTextScale = ${MAX_TEXT_SCALE}f

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(DrukarkaPlugin::class.java)
        registerPlugin(CzasWidgetPlugin::class.java)
        super.onCreate(savedInstanceState)
        applyTextZoom()
    }

    override fun onResume() {
        super.onResume()
        applyTextZoom()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyTextZoom()
    }

    private fun applyTextZoom() {
        val web = bridge?.webView ?: return
        val scale = resources.configuration.fontScale
        web.settings.textZoom = Math.round(Math.min(scale, maxTextScale) * 100)
    }
}
`);
}

// ---------- ikony ----------
const res = 'android/app/src/main/res';
const drawable = `${res}/drawable`;
mkdirSync(drawable, { recursive: true });

// ikonka powiadomień: biały zegar (tarcza i wskazówki)
writeFileSync(`${drawable}/ic_stat_czas_pracy.xml`, `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <path android:strokeColor="#FFFFFF" android:strokeWidth="2.2" android:fillColor="#00000000"
        android:pathData="M2.5,12a9.5,9.5 0 1,0 19,0a9.5,9.5 0 1,0 -19,0"/>
    <path android:strokeColor="#FFFFFF" android:strokeWidth="2.2" android:strokeLineCap="round" android:strokeLineJoin="round"
        android:fillColor="#00000000" android:pathData="M12,6.5L12,12L15.8,14.2"/>
</vector>
`);

// Ikona aplikacji – wektor zamiast obrazków z capacitor-assets (te są małe i rozmyte na ekranie).
// Zegar jak na ikonie z przeglądarki: biała tarcza, miętowy łuk od 12 do 4, wskazówki; mieści się w bezpiecznym kole 66 dp.
const ICON_ART = (ring, arc, hands) => `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <path android:strokeColor="${ring}" android:strokeWidth="4.2" android:fillColor="#00000000"
        android:pathData="M31,54a23,23 0 1,0 46,0a23,23 0 1,0 -46,0"/>
    <path android:strokeColor="${arc}" android:strokeWidth="4.2" android:strokeLineCap="round" android:fillColor="#00000000"
        android:pathData="M54,31A23,23 0 0,1 73.92,65.5"/>
    <path android:strokeColor="${hands}" android:strokeWidth="4.2" android:strokeLineCap="round" android:strokeLineJoin="round"
        android:fillColor="#00000000" android:pathData="M54,40L54,54L64,59.8"/>
    <path android:fillColor="${hands}" android:pathData="M50.8,54a3.2,3.2 0 1,0 6.4,0a3.2,3.2 0 1,0 -6.4,0"/>
</vector>
`;
writeFileSync(`${drawable}/ic_czas_pracy_foreground.xml`, `<?xml version="1.0" encoding="utf-8"?>\n${ICON_ART('#FFFFFF', '#A3DCC6', '#FFFFFF')}`);
writeFileSync(`${drawable}/ic_czas_pracy_monochrome.xml`, `<?xml version="1.0" encoding="utf-8"?>\n${ICON_ART('#FFFFFF', '#FFFFFF', '#FFFFFF')}`);
mkdirSync(`${res}/values`, { recursive: true });
writeFileSync(`${res}/values/czas_pracy_icon.xml`, `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="czas_pracy_icon_background">#1F5745</color>
</resources>
`);
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/czas_pracy_icon_background"/>
    <foreground android:drawable="@drawable/ic_czas_pracy_foreground"/>
    <monochrome android:drawable="@drawable/ic_czas_pracy_monochrome"/>
</adaptive-icon>
`;
mkdirSync(`${res}/mipmap-anydpi-v26`, { recursive: true });
writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher.xml`, adaptive);
writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher_round.xml`, adaptive);

// Kopia do Dokumentów: na Androidzie 10 i starszych potrzebne uprawnienie do pamięci
const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let m = readFileSync(manifestPath, 'utf8');
if (!m.includes('WRITE_EXTERNAL_STORAGE')) {
  m = m.replace('<uses-permission android:name="android.permission.INTERNET" />', `<uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />`);
}
if (!m.includes('requestLegacyExternalStorage')) {
  m = m.replace('<application', '<application\n        android:requestLegacyExternalStorage="true"');
}
if (!m.includes('WRITE_EXTERNAL_STORAGE') || !m.includes('requestLegacyExternalStorage')) throw new Error('Nie udało się dopisać uprawnień do AndroidManifest.xml.');

// ---------- widżety ----------
// Klasy Javy i zasoby z android-extra/ (nazwy cz_*, czas_widget_*, CzasWidget* – nie nadpisują plików Capacitora).
if (!existsSync('android-extra')) throw new Error('Brak folderu android-extra/ (widżety).');
cpSync('android-extra/java', 'android/app/src/main/java', { recursive: true });
cpSync('android-extra/res', res, { recursive: true });
// Układy dla trybu ciemnego: te same, tylko obrazy trafiają do *_night (CzasWidgets.java rysuje obie wersje).
const WIDGETS = ['cal_large', 'cal_small', 'week_large', 'week_small'];
mkdirSync(`${res}/layout-night`, { recursive: true });
for (const w of WIDGETS) {
  const day = readFileSync(`android-extra/res/layout/czas_widget_${w}.xml`, 'utf8');
  if (!day.includes('_day"')) throw new Error(`Brak obrazów *_day w czas_widget_${w}.xml.`);
  writeFileSync(`${res}/layout-night/czas_widget_${w}.xml`, day.replace(/@\+id\/(cz_\w+)_day"/g, '@+id/$1_night"'));
}
// Cztery pozycje na liście widżetów. Pierwsza dostaje też zmianę godziny i strefy (przestawienie dnia).
const receiverClass = { cal_large: 'CzasWidgetCalLarge', cal_small: 'CzasWidgetCalSmall', week_large: 'CzasWidgetWeekLarge', week_small: 'CzasWidgetWeekSmall' };
const receivers = WIDGETS.map(w => `
        <receiver android:name=".${receiverClass[w]}" android:exported="true" android:label="@string/cz_${w}_label">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />${w === 'cal_large' ? `
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />` : ''}
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/cz_widget_${w}" />
        </receiver>`).join('');
if (!m.includes('CzasWidgetCalLarge')) m = m.replace(/(\n\s*<\/application>)/, receivers + '$1');
for (const w of WIDGETS) if (!m.includes(`.${receiverClass[w]}"`)) throw new Error('Nie udało się dopisać widżetów do AndroidManifest.xml.');
writeFileSync(manifestPath, m);

console.log(`Android: wersja ${versionName} (${versionCode}), podpis, drukowanie, ikony, uprawnienia i widżety gotowe.`);

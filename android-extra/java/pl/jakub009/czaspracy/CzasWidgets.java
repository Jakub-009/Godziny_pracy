package pl.jakub009.czaspracy;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.ZoneId;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Widżety Czasu pracy, dwa warianty do wyboru, każdy 4×2 i 2×2:
 *  A – Kalendarz: suma godzin, braki, „Dziś”, miesiąc z kreskami jak w aplikacji;
 *  B – Tydzień: suma godzin, braki, plus, bieżący tydzień z godzinami każdego dnia.
 * Bez kwot (ekran główny widzi każdy). Kolor jak w Ustawieniach aplikacji (zieleń, granat, grafit),
 * tryb ciemny – jak w telefonie.
 *
 * Wszystko, co widać, jest rysowane jako obrazy (Google Sans jak w aplikacji), osobno dla trybu jasnego (*_day, layout/)
 * i ciemnego (*_night, layout-night/ tworzony przy budowaniu przez scripts/patch-android.mjs). Tło to zasób
 * cz_bg_<kolor> z wersją nocną. Aplikacja po każdym zapisie przysyła dane na dziś i kolejne dni (js/widget.js).
 */
final class CzasWidgets {
    static final String ACTION_TICK = "pl.jakub009.czaspracy.WIDGET_TICK";
    private static final String PREFS = "czas_widget";
    private static final String KEY = "snapshot";
    private static final String[] WEEK = {"pn", "wt", "śr", "czw", "pt", "sb", "nd"};

    private CzasWidgets() {}

    // ───────────── kolory: [motyw][tryb] – jak css/app.css aplikacji ─────────────

    static final class Pal {
        final int ink, m, m3, a, on, fill;
        Pal(int ink, int m, int m3, int a, int on, int fill) {
            this.ink = ink; this.m = m; this.m3 = m3; this.a = a; this.on = on; this.fill = fill;
        }
    }

    private static Pal pal(String theme, int mode) {
        switch (theme) {
            case "navy": return mode == 0
                ? new Pal(0xFF161C28, 0xFF4A5365, 0xFF8A93A4, 0xFF24406B, 0xFFFFFFFF, 0xFFDFE5EE)
                : new Pal(0xFFE3E8EF, 0xFFB2BCCB, 0xFF7E8798, 0xFFA3C0EF, 0xFF0B1A33, 0xFF2C3241);
            case "graphite": return mode == 0
                ? new Pal(0xFF1B1B1D, 0xFF4C4C51, 0xFF8D8D92, 0xFF2B2B30, 0xFFFFFFFF, 0xFFE4E4E1)
                : new Pal(0xFFECECEE, 0xFFB9B9BF, 0xFF85858C, 0xFFE6E6E9, 0xFF18181B, 0xFF303035);
            default: return mode == 0
                ? new Pal(0xFF15201B, 0xFF4B5852, 0xFF8B9792, 0xFF1F5745, 0xFFFFFFFF, 0xFFE3EAE6)
                : new Pal(0xFFE3EBE7, 0xFFB2BEB8, 0xFF7F8B86, 0xFF86D3B3, 0xFF06261A, 0xFF2C3631);
        }
    }

    // Stany dni – wspólne dla motywów: kreska, tekst, tło kafelka tygodnia. [jasny, ciemny]
    private static int mark(String s, int mode) {
        switch (s) {
            case "paid": return mode == 0 ? 0xFF2A6BD8 : 0xFF4F86E0;
            case "unpaid": return mode == 0 ? 0xFF7A58C8 : 0xFF8D6FD6;
            case "sick": return mode == 0 ? 0xFFDC3D33 : 0xFFE0554B;
            case "off": return 0xFF7D8984;
            case "miss": return mode == 0 ? 0xFFF09A1A : 0xFFF0A23A;
            default: return 0;
        }
    }

    private static int stateText(String s, int mode) {
        switch (s) {
            case "paid": return mode == 0 ? 0xFF1F56B3 : 0xFF9DBDF0;
            case "unpaid": return mode == 0 ? 0xFF5B3EA6 : 0xFFC2B0EE;
            case "sick": return mode == 0 ? 0xFFB52E26 : 0xFFF2918A;
            case "miss": return mode == 0 ? 0xFFA85F00 : 0xFFF0B45C;
            default: return 0;
        }
    }

    private static int stateSoft(String s, int mode) {
        switch (s) {
            case "paid": return mode == 0 ? 0xFFDBE7FB : 0xFF1E2C45;
            case "unpaid": return mode == 0 ? 0xFFE9E1F8 : 0xFF2A2340;
            case "sick": return mode == 0 ? 0xFFFBDCD9 : 0xFF3D201E;
            case "miss": return mode == 0 ? 0xFFFDE7C2 : 0xFF3A2C14;
            default: return 0;
        }
    }

    private static int red(int mode) { return mode == 0 ? 0xFFC0453F : 0xFFF2918A; }

    // ───────────── dane ─────────────

    static final class Cell { int d; String s = ""; boolean red; }
    static final class WeekDay { String label = ""; int d; String s = ""; String text = ""; boolean today; }

    static final class Day {
        String theme = "green";
        String month = "Czas pracy";
        String hours = "–";
        String missingText = "";
        String label = "Czas pracy";
        int missing = 0, lead = 0, today = 0;
        Cell[] cal = new Cell[0];
        WeekDay[] week = new WeekDay[0];
    }

    static void save(Context context, String json) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
        refreshAll(context);
    }

    static Day today(Context context) {
        Day day = new Day();
        String json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null);
        if (json == null) return day;
        try {
            JSONObject root = new JSONObject(json);
            day.theme = root.optString("theme", "green");
            JSONArray days = root.getJSONArray("days");
            String today = LocalDate.now().toString();
            JSONObject chosen = null;
            for (int i = 0; i < days.length(); i++) {
                JSONObject row = days.getJSONObject(i);
                String date = row.optString("date");
                if (date.compareTo(today) <= 0) chosen = row;
                if (date.equals(today)) break;
            }
            if (chosen == null && days.length() > 0) chosen = days.getJSONObject(0);
            if (chosen == null) return day;
            day.month = chosen.optString("month", day.month);
            day.hours = chosen.optString("hours", day.hours);
            day.missing = chosen.optInt("missing", 0);
            day.missingText = chosen.optString("missingText", "");
            day.label = chosen.optString("label", day.label);
            day.lead = chosen.optInt("lead", 0);
            day.today = chosen.optInt("today", 0);
            JSONArray cal = chosen.optJSONArray("cal");
            if (cal != null) {
                day.cal = new Cell[cal.length()];
                for (int i = 0; i < cal.length(); i++) {
                    JSONObject row = cal.getJSONObject(i);
                    Cell cell = new Cell();
                    cell.d = row.optInt("d");
                    cell.s = row.optString("s", "");
                    cell.red = row.optBoolean("red", false);
                    day.cal[i] = cell;
                }
            }
            JSONArray week = chosen.optJSONArray("week");
            if (week != null) {
                day.week = new WeekDay[week.length()];
                for (int i = 0; i < week.length(); i++) {
                    JSONObject row = week.getJSONObject(i);
                    WeekDay w = new WeekDay();
                    w.label = row.optString("label", "");
                    w.d = row.optInt("d");
                    w.s = row.optString("s", "");
                    w.text = row.optString("text", "");
                    w.today = row.optBoolean("today", false);
                    day.week[i] = w;
                }
            }
        } catch (Exception ignored) {
            // uszkodzone dane – zostaje widok bez liczb
        }
        return day;
    }

    // ───────────── widżety ─────────────

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] calLarge = ids(context, manager, CzasWidgetCalLarge.class);
        int[] calSmall = ids(context, manager, CzasWidgetCalSmall.class);
        int[] weekLarge = ids(context, manager, CzasWidgetWeekLarge.class);
        int[] weekSmall = ids(context, manager, CzasWidgetWeekSmall.class);
        if (calLarge.length + calSmall.length + weekLarge.length + weekSmall.length == 0) {
            cancelTick(context);
            return;
        }
        Day day = today(context);
        Art art = new Art(context);
        int bg = background(day.theme);
        if (calLarge.length > 0) {
            RemoteViews v = base(context, day, R.layout.czas_widget_cal_large, bg);
            both(v, R.id.cz_text_day, R.id.cz_text_night, art.textA(day, 0), art.textA(day, 1));
            missPill(context, v, art, day, 12);
            both(v, R.id.cz_btn_day, R.id.cz_btn_night, art.todayButton(day, 0), art.todayButton(day, 1));
            click(v, R.id.cz_btn_day, R.id.cz_btn_night, open(context, "today"));
            both(v, R.id.cz_cal_day, R.id.cz_cal_night, art.calendar(day, 0, 154, 162, true, false), art.calendar(day, 1, 154, 162, true, false));
            for (int id : calLarge) manager.updateAppWidget(id, v);
        }
        if (calSmall.length > 0) {
            RemoteViews v = base(context, day, R.layout.czas_widget_cal_small, bg);
            both(v, R.id.cz_cal_day, R.id.cz_cal_night, art.calendar(day, 0, 151, 160, false, true), art.calendar(day, 1, 151, 160, false, true));
            for (int id : calSmall) manager.updateAppWidget(id, v);
        }
        if (weekLarge.length > 0) {
            RemoteViews v = base(context, day, R.layout.czas_widget_week_large, bg);
            both(v, R.id.cz_text_day, R.id.cz_text_night, art.textB(day, 0), art.textB(day, 1));
            both(v, R.id.cz_btn_day, R.id.cz_btn_night, art.plusButton(day, 0, 42), art.plusButton(day, 1, 42));
            click(v, R.id.cz_btn_day, R.id.cz_btn_night, open(context, "today"));
            both(v, R.id.cz_week_day, R.id.cz_week_night, art.week(day, 0), art.week(day, 1));
            for (int id : weekLarge) manager.updateAppWidget(id, v);
        }
        if (weekSmall.length > 0) {
            RemoteViews v = base(context, day, R.layout.czas_widget_week_small, bg);
            both(v, R.id.cz_text_day, R.id.cz_text_night, art.textBSmall(day, 0), art.textBSmall(day, 1));
            missPill(context, v, art, day, 11);
            both(v, R.id.cz_btn_day, R.id.cz_btn_night, art.plusButton(day, 0, 40), art.plusButton(day, 1, 40));
            click(v, R.id.cz_btn_day, R.id.cz_btn_night, open(context, "today"));
            for (int id : weekSmall) manager.updateAppWidget(id, v);
        }
        scheduleTick(context);
    }

    private static int[] ids(Context context, AppWidgetManager manager, Class<?> provider) {
        return manager.getAppWidgetIds(new ComponentName(context, provider));
    }

    private static int background(String theme) {
        switch (theme) {
            case "navy": return R.drawable.cz_bg_navy;
            case "graphite": return R.drawable.cz_bg_graphite;
            default: return R.drawable.cz_bg_green;
        }
    }

    private static RemoteViews base(Context context, Day day, int layout, int bg) {
        RemoteViews v = new RemoteViews(context.getPackageName(), layout);
        v.setInt(android.R.id.background, "setBackgroundResource", bg);
        v.setContentDescription(android.R.id.background, day.label);
        v.setOnClickPendingIntent(android.R.id.background, open(context, "open"));
        return v;
    }

    /** Ten sam obraz w wersji jasnej i ciemnej; brakujący w danym układzie widok launcher pomija. */
    private static void both(RemoteViews v, int dayId, int nightId, Bitmap day, Bitmap night) {
        v.setImageViewBitmap(dayId, day);
        v.setImageViewBitmap(nightId, night);
    }

    private static void click(RemoteViews v, int dayId, int nightId, PendingIntent intent) {
        v.setOnClickPendingIntent(dayId, intent);
        v.setOnClickPendingIntent(nightId, intent);
    }

    private static void missPill(Context context, RemoteViews v, Art art, Day day, float size) {
        int visibility = day.missing > 0 ? View.VISIBLE : View.GONE;
        v.setViewVisibility(R.id.cz_miss_day, visibility);
        v.setViewVisibility(R.id.cz_miss_night, visibility);
        if (day.missing <= 0) return;
        both(v, R.id.cz_miss_day, R.id.cz_miss_night, art.pill(day.missingText, 0, size), art.pill(day.missingText, 1, size));
        click(v, R.id.cz_miss_day, R.id.cz_miss_night, open(context, "fill"));
    }

    // ───────────── rysowanie (dp, jak projekt w Skia) ─────────────

    static final class Art {
        private final float dp;
        private final int densityDpi;
        private final Typeface regular, medium;

        Art(Context context) {
            dp = context.getResources().getDisplayMetrics().density;
            densityDpi = context.getResources().getDisplayMetrics().densityDpi;
            regular = font(context, R.font.cz_sans_regular, Typeface.NORMAL);
            medium = font(context, R.font.cz_sans_medium, Typeface.BOLD);
        }

        private static Typeface font(Context context, int id, int style) {
            try { return context.getResources().getFont(id); }
            catch (Exception e) { return Typeface.create(Typeface.SANS_SERIF, style); }
        }

        private Bitmap bitmap(float w, float h) {
            Bitmap b = Bitmap.createBitmap(Math.max(1, Math.round(w * dp)), Math.max(1, Math.round(h * dp)), Bitmap.Config.ARGB_8888);
            b.setDensity(densityDpi);
            return b;
        }

        private Canvas canvas(Bitmap b) {
            Canvas c = new Canvas(b);
            c.scale(dp, dp);
            return c;
        }

        private static Paint fill(int color) {
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
            p.setColor(color);
            return p;
        }

        private Paint font(Typeface face, float size, int color) {
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
            p.setTypeface(face);
            p.setTextSize(size);
            p.setColor(color);
            return p;
        }

        /** Tekst; align: 0 lewo, 1 środek, 2 prawo; maxWidth > 0 – zmniejsza, żeby się zmieścił. Zwraca szerokość. */
        private float text(Canvas c, String s, float x, float y, Typeface face, float size, int color, int align, float maxWidth) {
            Paint p = font(face, size, color);
            float w = p.measureText(s);
            if (maxWidth > 0 && w > maxWidth) { p.setTextSize(size * maxWidth / w); w = p.measureText(s); }
            if (align == 1) x -= w / 2;
            if (align == 2) x -= w;
            c.drawText(s, x, y, p);
            return w;
        }

        private static void plus(Canvas c, float cx, float cy, float size, int color, float width) {
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(width);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setColor(color);
            float h = size / 2;
            c.drawLine(cx - h, cy, cx + h, cy, p);
            c.drawLine(cx, cy - h, cx, cy + h, p);
        }

        /** A 4×2: miesiąc, godziny, podpis (150 × 80 dp). */
        Bitmap textA(Day d, int mode) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(150, 80);
            Canvas c = canvas(b);
            text(c, d.month, 0, 15, regular, 13, p.m, 0, 150);
            text(c, d.hours, -1, 56, medium, 40, p.ink, 0, 150);
            text(c, "godzin w miesiącu", 0, 76, regular, 13, p.m, 0, 150);
            return b;
        }

        /** B 4×2: „Grudzień · 2 dni bez wpisu” i godziny z „godz.” (260 × 60 dp). */
        Bitmap textB(Day d, int mode) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(260, 60);
            Canvas c = canvas(b);
            float mw = text(c, d.month + (d.missing > 0 ? " · " : ""), 2, 15, regular, 13, p.m, 0, 0);
            if (d.missing > 0) text(c, d.missingText, 2 + mw, 15, medium, 13, stateText("miss", mode), 0, 258 - mw);
            float hw = text(c, d.hours, 1, 52, medium, 34, p.ink, 0, 200);
            text(c, "godz.", 1 + hw + 6, 52, regular, 13, p.m, 0, 0);
            return b;
        }

        /** B 2×2: miesiąc, godziny, podpis (143 × 78 dp). */
        Bitmap textBSmall(Day d, int mode) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(143, 78);
            Canvas c = canvas(b);
            text(c, d.month, 0, 14, regular, 12, p.m, 0, 143);
            text(c, d.hours, -1, 54, medium, 36, p.ink, 0, 143);
            text(c, "godzin w miesiącu", 0, 72, regular, 12, p.m, 0, 143);
            return b;
        }

        /** Pigułka „2 dni bez wpisu” (wysokość 26 dp). */
        Bitmap pill(String label, int mode, float size) {
            float w = font(medium, size, 0).measureText(label) + 24;
            Bitmap b = bitmap(w, 26);
            Canvas c = canvas(b);
            c.drawRoundRect(new RectF(0, 0, w, 26), 13, 13, fill(stateSoft("miss", mode)));
            text(c, label, 12, 13 + size * .36f, medium, size, stateText("miss", mode), 0, 0);
            return b;
        }

        /** A 4×2: przycisk „+ Dziś” (104 × 32 dp). */
        Bitmap todayButton(Day d, int mode) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(104, 32);
            Canvas c = canvas(b);
            c.drawRoundRect(new RectF(0, 0, 104, 32), 16, 16, fill(p.a));
            plus(c, 22, 16, 13, p.on, 2.2f);
            text(c, "Dziś", 62, 21, medium, 14, p.on, 1, 0);
            return b;
        }

        /** Okrągły plus (B). */
        Bitmap plusButton(Day d, int mode, float size) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(size, size);
            Canvas c = canvas(b);
            c.drawCircle(size / 2, size / 2, size / 2, fill(p.a));
            plus(c, size / 2, size / 2, size * .36f, p.on, 2.4f);
            return b;
        }

        /**
         * Kalendarz miesiąca: nagłówek dni, numery (niedziele i święta na czerwono, przyszłe szare), kreska pod dniem
         * (praca – kolor aplikacji, urlop / L4 / wolne / brak – kolory stanów), dziś w kółku.
         * `header` (2×2): nad kalendarzem miesiąc i suma godzin.
         */
        Bitmap calendar(Day d, int mode, float w, float h, boolean big, boolean header) {
            Pal p = pal(d.theme, mode);
            Bitmap b = bitmap(w, h);
            Canvas c = canvas(b);
            float y = 0;
            if (header) {
                text(c, d.month, 2, 14, regular, 12, p.m, 0, w / 2);
                text(c, d.hours, w - 2, 14, medium, 14, p.ink, 2, w / 2);
                y = 24;
            }
            float cw = w / 7;
            for (int i = 0; i < 7; i++) {
                text(c, WEEK[i], i * cw + cw / 2, y + 9, medium, big ? 9 : 8.5f, i == 6 ? red(mode) : p.m3, 1, 0);
            }
            int count = d.cal.length;
            int rows = Math.max(1, (d.lead + count + 6) / 7);
            float top = y + 16;
            float rh = (h - top) / rows;
            float size = big ? 11 : 10;
            for (int i = 0; i < count; i++) {
                Cell cell = d.cal[i];
                int col = (d.lead + i) % 7, row = (d.lead + i) / 7;
                float cx = col * cw + cw / 2, cy = top + row * rh + rh * .48f;
                boolean today = cell.d == d.today;
                if (today) c.drawCircle(cx, cy - size * .36f, size * .95f, fill(p.a));
                int color = today ? p.on : cell.red ? red(mode)
                    : ("future".equals(cell.s) || "free".equals(cell.s)) ? p.m3 : p.ink;
                text(c, String.valueOf(cell.d), cx, cy, today ? medium : regular, size, color, 1, 0);
                int m = "work".equals(cell.s) ? p.a : mark(cell.s, mode);
                if (m != 0) c.drawRoundRect(new RectF(cx - 5.5f, cy + 4, cx + 5.5f, cy + 7), 1.5f, 1.5f, fill(m));
            }
            return b;
        }

        /** B 4×2: bieżący tydzień – 7 kafelków: dzień, numer, godziny / L4 / urlop / brak / „dziś” (331 × 62 dp). */
        Bitmap week(Day d, int mode) {
            Pal p = pal(d.theme, mode);
            float w = 331, h = 62, cw = w / 7;
            Bitmap b = bitmap(w, h);
            Canvas c = canvas(b);
            for (int i = 0; i < d.week.length && i < 7; i++) {
                WeekDay day = d.week[i];
                boolean status = stateSoft(day.s, mode) != 0;
                boolean today = day.today && !"work".equals(day.s) && !("paid".equals(day.s) || "unpaid".equals(day.s)
                    || "sick".equals(day.s) || "off".equals(day.s));
                boolean faint = "future".equals(day.s) || "free".equals(day.s);
                int bg, fg;
                if (today) { bg = p.a; fg = p.on; }
                else if (status) { bg = stateSoft(day.s, mode); fg = stateText(day.s, mode); }
                else if (faint) { bg = p.fill; fg = p.m3; }
                else { bg = p.fill; fg = p.ink; }
                Paint tile = fill(bg);
                if (faint && !today) tile.setAlpha(140);
                c.drawRoundRect(new RectF(i * cw + 2, 0, (i + 1) * cw - 2, h), 12, 12, tile);
                float cx = i * cw + cw / 2;
                text(c, day.label, cx, 16, medium, 10, fg, 1, 0);
                text(c, String.valueOf(day.d), cx, 35, medium, 14, fg, 1, 0);
                if (!day.text.isEmpty()) text(c, day.text, cx, 52, regular, 10, fg, 1, cw - 8);
            }
            return b;
        }
    }

    // ───────────── otwieranie aplikacji i odświeżenie po północy ─────────────

    private static PendingIntent open(Context context, String target) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("czaspracy://" + target), context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, target.hashCode(), intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent tick(Context context) {
        Intent intent = new Intent(context, CzasWidgetCalLarge.class).setAction(ACTION_TICK);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleTick(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        long at = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() + 60_000L;
        alarms.set(AlarmManager.RTC, at, tick(context));
    }

    private static void cancelTick(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(tick(context));
    }
}

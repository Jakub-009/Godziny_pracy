package pl.jakub009.czaspracy;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Wspólna obsługa czterech widżetów: odświeżenie wszystkich naraz, także po północy i po zmianie czasu. */
public abstract class CzasWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        CzasWidgets.refreshAll(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        CzasWidgets.refreshAll(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (CzasWidgets.ACTION_TICK.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            CzasWidgets.refreshAll(context);
        }
    }

    @Override
    public void onDisabled(Context context) {
        CzasWidgets.refreshAll(context);
    }
}

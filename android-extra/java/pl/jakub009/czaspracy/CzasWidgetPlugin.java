package pl.jakub009.czaspracy;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Most aplikacja → widżet: zapisuje dane dnia (js/widget.js) i odświeża widżety. */
@CapacitorPlugin(name = "CzasWidget")
public class CzasWidgetPlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String snapshot = call.getString("snapshot");
        if (snapshot == null) {
            call.reject("Brak danych widżetu");
            return;
        }
        CzasWidgets.save(getContext(), snapshot);
        call.resolve();
    }
}

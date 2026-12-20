#include "meter_display_preferences.h"

#include <stdio.h>

int main(void)
{
    // Both old records retain the original behavior after a firmware upgrade.
    for (unsigned night = 0; night < 2; ++night) {
        const uint16_t legacy = 65 | (night ? 0x100 : 0);
        meter_display_preferences_t prefs = meter_display_preferences_decode(legacy);
        if (prefs.pages != 0 || prefs.brightness != 65 || prefs.night != (bool)night || !prefs.auto_dim ||
            meter_display_preferences_encode(prefs) != legacy) return 1;

        prefs.auto_dim = false;
        const uint16_t saved = meter_display_preferences_encode(prefs);
        prefs = meter_display_preferences_decode(saved);
        if (prefs.brightness != 65 || prefs.night != (bool)night || prefs.auto_dim ||
            (saved & 0x1ff) != legacy) return 2;

        prefs.auto_dim = true;
        if (meter_display_preferences_encode(prefs) != legacy) return 3;
    }
    for (unsigned layout = 0; layout < 4; ++layout) {
        for (unsigned flags = 0; flags < 8; ++flags) {
            meter_display_preferences_t prefs = {75, flags & 1, flags & 2, layout, flags & 4, {0}};
            uint16_t encoded = meter_display_preferences_encode(prefs);
            meter_display_preferences_t decoded = meter_display_preferences_decode(encoded);
            if (decoded.pages != layout || decoded.brightness != 75 ||
                decoded.night != prefs.night || decoded.auto_dim != prefs.auto_dim) return 4;
            decoded.brightness = 55;
            decoded.night = !decoded.night;
            decoded.auto_dim = !decoded.auto_dim;
            decoded = meter_display_preferences_decode(meter_display_preferences_encode(decoded));
            if (decoded.pages != layout || decoded.light != prefs.light) return 5;
        }
        unsigned count = layout < 2 ? 3 : 2;
        if (meter_display_page(layout, count - 1) != 2) return 6;
        for (unsigned i = 0; i < count - 1; ++i) {
            uint8_t page = meter_display_page(layout, i);
            if (page > 1 || (layout == 2 && page != 0) || (layout == 3 && page != 1)) return 7;
        }
    }
    for (unsigned raw = 0; raw < 32768; raw++) {
        uint16_t layout = raw | 0x8000, parsed;
        char text[6];
        const char *order = meter_layout_text(layout, text);
        if (!meter_layout_parse(order, &parsed)) return 8;
        if (parsed == 0) continue; // malformed orders default to rb
        meter_display_preferences_t p = {45, true, true, layout, true, {0}};
        if (parsed != layout || meter_display_preferences_decode(meter_display_preferences_encode(p)).pages != layout) return 9;
        if (meter_display_page(layout, strlen(order)) != 2) return 10;
    }
    uint16_t mixed;
    if (!meter_layout_parse("irpvb", &mixed) || meter_display_page(mixed, 0) != 5 ||
        meter_layout_parse("ip", &mixed) || meter_layout_parse("bvv", &mixed)) return 11;
    meter_display_preferences_t p = meter_display_preferences_decode((uint32_t)mixed << 16 | 70);
    if (strcmp(p.order, "irpvb")) return 12;
    strcpy(p.order, "z" METER_GITHUB_EXTRA "rbpviFBHRPMCSATDWK");
    uint8_t record[METER_RECORD_SIZE];
    meter_display_preferences_t copy;
    p.light = true;
    if (!meter_record_write(record, p) || !meter_record_read(record, &copy) || strcmp(copy.order,p.order) ||
        !copy.light || copy.brightness != 70 || meter_order_page(copy.order, 0) != 27 ||
        meter_order_page(copy.order, 30) != 2) return 13;
    record[sizeof(record)-1] = 'r';
    if (meter_record_read(record,&copy) || meter_order_valid("rzz") || meter_order_valid("zA") ||
        meter_order_valid("rs") || meter_order_valid("r!")) return 14;
    if (strcmp(METER_WIDGET_KEYS, METER_GITHUB_EXTRA "FBHRPMCSATzDWKEIJLGQUVNOXYZefjkquwy0123456789") ||
        METER_ORDER_SIZE != 62) return 15;
    strcpy(p.order, "rbpvi" METER_WIDGET_KEYS);
    if (strlen(p.order) != 61 || !meter_record_write(record, p) ||
        !meter_record_read_sized(record, sizeof(record), &copy) || strcmp(copy.order, p.order) ||
        meter_order_page(copy.order, 60) != 61 || meter_order_page(copy.order, 61) != 2) return 16;
    const unsigned legacy_sizes[] = {30, 33, 43, 46};
    for (unsigned j = 0; j < sizeof(legacy_sizes)/sizeof(*legacy_sizes); ++j) {
        unsigned size = legacy_sizes[j];
        memset(record, 0, sizeof(record));
        record[0] = 65;
        strcpy((char *)record + 2, size == 30 ? "brpviA" : "rbDWK");
        if (!meter_record_read_sized(record, size, &copy) ||
            strcmp(copy.order, (char *)record + 2)) return 17;
        record[size-1] = 'E';
        if (meter_record_read_sized(record, size, &copy)) return 18;
    }
    if (meter_record_read_sized(record, 32, &copy) || meter_order_valid("rbEIE")) return 19;
    puts("Legacy records and all 61 pages round-trip without truncation.");
    return 0;
}
#pragma once

#include <stdbool.h>
#include <stdint.h>
#include <string.h>

// Positions are stable page IDs. Settings is implicit, never user-supplied.
#define METER_GITHUB_EXTRA "ahmngctoldx"
#define METER_GRAFANA_METRIC_KEYS "QXYZefjkquwy0123456789"
#define METER_WIDGET_KEYS METER_GITHUB_EXTRA "FBHRPMCSATzDWKEIJLGQUVNOXYZ" "efjkquwy0123456789"
#define METER_PAGE_KEYS "rbspvi" METER_WIDGET_KEYS
#define METER_ORDER_SIZE (sizeof(METER_PAGE_KEYS) - 1)

static inline bool meter_order_valid(const char *text)
{
    if (!text || !strpbrk(text, "rb")) return false;
    for (unsigned i = 0; text[i]; ++i) {
        if (i >= METER_ORDER_SIZE-1 || text[i] == 's' || !strchr(METER_PAGE_KEYS, text[i]) ||
            strchr(text + i + 1, text[i])) return false;
    }
    return true;
}

static inline uint8_t meter_order_page(const char *order, unsigned index)
{
    const char *keys = METER_PAGE_KEYS;
    const char *key = index < strlen(order) ? strchr(keys, order[index]) : NULL;
    return key ? (uint8_t)(key - keys) : 2;
}

// Old layouts keep their original numbers. Extended orders pack five 3-bit IDs.
static inline const char *meter_classic_layout(unsigned n)
{
    static const char *const layouts[] = {"rb", "br", "r", "b"};
    return layouts[n & 3];
}

static inline bool meter_layout_parse(const char *text, uint16_t *value)
{
    const char *keys = "rbpvi";
    unsigned packed = 0;
    if (!strpbrk(text, "rb")) return false;
    for (unsigned i = 0; text[i]; i++) {
        const char *key = strchr(keys, text[i]);
        if (!key || i >= 5 || strchr(text + i + 1, text[i])) return false;
        packed |= (unsigned)(key - keys + 1) << (3 * i);
    }
    for (unsigned n = 0; n < 4; ++n) {
        if (!strcmp(text, meter_classic_layout(n))) { *value = n; return true; }
    }
    *value = packed | 0x8000;
    return true;
}

static inline const char *meter_layout_text(uint16_t value, char out[6])
{
    if (value < 4) return meter_classic_layout(value);
    for (unsigned i = 0; i < 5; ++i) out[i] = "\0rbpvi??"[(value >> (3*i)) & 7];
    out[5] = 0;
    uint16_t check;
    return meter_layout_parse(out, &check) && check == value ? out : "rb";
}

typedef struct {
    uint8_t brightness;
    bool night;
    bool auto_dim;
    uint16_t pages;
    bool light;
    char order[METER_ORDER_SIZE];
} meter_display_preferences_t;

static inline uint32_t meter_display_preferences_encode(meter_display_preferences_t prefs)
{
    // The disabled bit preserves the old default (enabled) for existing records.
    return prefs.brightness | (prefs.night ? 0x100 : 0) | (prefs.auto_dim ? 0 : 0x200) |
           (prefs.pages < 4 ? (uint32_t)prefs.pages << 10 : (uint32_t)prefs.pages << 16) |
           (prefs.light ? 0x1000 : 0);
}

static inline meter_display_preferences_t meter_display_preferences_decode(uint32_t value)
{
    uint16_t pages = (value >> 10) & 3;
    char text[6];
    if (value >> 16) meter_layout_parse(meter_layout_text(value >> 16, text), &pages);
    meter_display_preferences_t prefs = {
        .brightness = value & 0xff,
        .night = (value & 0x100) != 0,
        .auto_dim = (value & 0x200) == 0,
        .pages = pages,
        .light = (value & 0x1000) != 0,
    };
    strcpy(prefs.order, meter_layout_text(pages, text));
    return prefs;
}
// A single NVS record avoids partial saves. No struct padding or native bool encoding.
#define METER_RECORD_SIZE (2 + METER_ORDER_SIZE)
static inline bool meter_record_write(uint8_t record[METER_RECORD_SIZE], meter_display_preferences_t prefs)
{
    if (!meter_order_valid(prefs.order)) return false;
    memset(record, 0, METER_RECORD_SIZE);
    record[0] = prefs.brightness;
    record[1] = (meter_display_preferences_encode(prefs) >> 8) & 0x13;
    strcpy((char *)record + 2, prefs.order);
    return true;
}

static inline bool meter_record_read(const uint8_t record[METER_RECORD_SIZE], meter_display_preferences_t *out)
{
    const char *order = (const char *)record + 2;
    if (record[0] < 5 || record[0] > 100 || (record[1] & ~0x13) ||
        record[METER_RECORD_SIZE-1] || !meter_order_valid(order)) return false;
    *out = meter_display_preferences_decode(record[0] | (record[1] << 8));
    strcpy(out->order, order);
    return true;
}
// Read historical fixed-size blobs without changing stable page IDs.
static inline bool meter_record_read_sized(const uint8_t *record, size_t size, meter_display_preferences_t *out)
{
    if (size != 30 && size != 33 && size != 43 && size != 46 && size != METER_RECORD_SIZE) return false;
    if (record[size-1]) return false;
    uint8_t padded[METER_RECORD_SIZE] = {0};
    memcpy(padded, record, size);
    return meter_record_read(padded, out);
}
// Settings is always the last page (2); overview=0, details=1.
static inline uint8_t meter_display_page(uint16_t pages, unsigned index)
{
    char text[6];
    const char *layout = meter_layout_text(pages, text), *keys = "rbspvi";
    return index >= strlen(layout) ? 2 : (uint8_t)(strchr(keys, layout[index]) - keys);
}

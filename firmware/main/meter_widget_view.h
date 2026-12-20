/* Shared production/simulator widget presentation. Include once from meter_ui.c,
 * after its UI helpers and after meter_widget_data_t is declared by the caller.
 * No transport, timing, aggregation, or synthetic production fallback lives here.
 */
#ifndef METER_WIDGET_VIEW_H
#define METER_WIDGET_VIEW_H

#include <stdbool.h>
#include <string.h>
#include <stdio.h>
#include "clockodo_icons.h"
#include "source_icons.h"

typedef enum {
    WV_BARS, WV_COLUMNS, WV_HEAT, WV_HOURS, WV_RESOURCES,
    WV_STEPS, WV_PULSE, WV_STACK, WV_TRACKS, WV_COUNTDOWN
} widget_visual_t;
typedef struct {
    char key;
    const char *title, *symbol, *caption;
    uint32_t accent;
    widget_visual_t visual;
} widget_design_t;

static const widget_design_t widget_designs[] = {
    {'E', "Active agents", "", "AGENT FLEET / RUNNING", 0xA78BFA, WV_COLUMNS},
    {'I', "Waiting for input", "", "INPUT & APPROVAL QUEUE", 0xFBBF24, WV_PULSE},
    {'J', "Completed tasks", "", "SINCE EXPORTER START", 0x34D399, WV_COLUMNS},
    {'L', "Tool calls", "", "", 0xA78BFA, WV_STEPS},
    {'G', "Firing alerts", "", "GRAFANA / ALERTING", 0xFF9830, WV_PULSE},
    {'U', "Due today", "", "", 0x579DFF, WV_STACK},
    {'V', "Next deadline", "", "TRELLO / DUE NEXT", 0x579DFF, WV_COUNTDOWN},
    {'N', "Monthly cost", "", "AZURE / MONTH TO DATE", 0x00A4EF, WV_COUNTDOWN},
    {'O', "Monthly cost", "", "AWS / MONTH TO DATE", 0xFF9900, WV_COUNTDOWN},
    {'D', "Today", "", "", COLOR_HEALTHY, WV_BARS},
    {'W', "This week", "", "", COLOR_BLUE, WV_BARS},
    {'K', "Daily target", "", "", COLOR_ATTENTION, WV_COUNTDOWN},
    {'a', "Actions", LV_SYMBOL_PLAY, "WORKFLOW RUNS", COLOR_BLUE, WV_STEPS},
    {'h', "PR health", LV_SYMBOL_OK, "REVIEW & CHECKS", COLOR_HEALTHY, WV_TRACKS},
    {'m', "Merge ready", LV_SYMBOL_SHUFFLE, "READY TO SHIP", COLOR_HEALTHY, WV_STACK},
    {'n', "Notifications", LV_SYMBOL_BELL, "YOUR INBOX", COLOR_ATTENTION, WV_PULSE},
    {'g', "Contributions", LV_SYMBOL_LIST, "CONTRIBUTION ACTIVITY", COLOR_HEALTHY, WV_HEAT},
    {'c', "Coding streak", LV_SYMBOL_CHARGE, "KEEP THE MOMENTUM", COLOR_ATTENTION, WV_COLUMNS},
    {'t', "Today", LV_SYMBOL_EDIT, "TODAY'S ACTIVITY", COLOR_BLUE, WV_PULSE},
    {'o', "Repository", LV_SYMBOL_DIRECTORY, "REPOSITORY STATS", COLOR_BLUE, WV_TRACKS},
    {'l', "Latest release", LV_SYMBOL_DOWNLOAD, "LATEST RELEASE", COLOR_HEALTHY, WV_STEPS},
    {'d', "Dependabot", LV_SYMBOL_WARNING, "SECURITY ALERTS", COLOR_ATTENTION, WV_STACK},
    {'x', "Code changes", LV_SYMBOL_EDIT, "LAST 7 DAYS", COLOR_BLUE, WV_COLUMNS},
    {'A', "Agent status", LV_SYMBOL_SETTINGS, "AGENT WORKSPACE", COLOR_HEALTHY, WV_STEPS},
    {'F', "Quota forecast", LV_SYMBOL_EYE_OPEN, "FORECAST", COLOR_BLUE, WV_COLUMNS},
    {'B', "Burn rate", LV_SYMBOL_CHARGE, "CONSUMPTION RATE", COLOR_ATTENTION, WV_PULSE},
    {'R', "Reset countdown", LV_SYMBOL_REFRESH, "NEXT QUOTA RESET", COLOR_BLUE, WV_COUNTDOWN},
    {'P', "Usage pace", LV_SYMBOL_PLAY, "WINDOW PACE", COLOR_HEALTHY, WV_BARS},
    {'S', "Active sessions", LV_SYMBOL_COPY, "RUNNING SESSIONS", COLOR_BLUE, WV_TRACKS},
    {'H', "Usage history", LV_SYMBOL_LIST, "LAST SEVEN DAYS", COLOR_BLUE, WV_BARS},
    {'M', "Multi-account", LV_SYMBOL_LIST, "ACCOUNT OVERVIEW", COLOR_HEALTHY, WV_STACK},
    {'C', "Providers", LV_SYMBOL_SHUFFLE, "PROVIDER COMPARISON", COLOR_BLUE, WV_TRACKS},
    {'T', "Activity heatmap", LV_SYMBOL_IMAGE, "TWO-HOUR ACTIVITY", COLOR_BLUE, WV_HOURS},
    {'z', "System monitor", LV_SYMBOL_SETTINGS, "SYSTEM RESOURCES", COLOR_HEALTHY, WV_RESOURCES}
};

static struct {
    lv_obj_t *root, *brand, *mark, *title, *eyebrow, *value, *label, *dot;
    lv_obj_t *icon, *pr_icon, *panel, *detail, *note, *status, *legend;
    lv_obj_t *cells[84], *axis[7];
    char key;
    bool rendered;
    meter_widget_data_t last;
} widget_view;

static void task_pulse(void)
{
    lv_obj_t *dot = widget_view.dot;
    if (dot && lv_obj_is_visible(dot)) {
        lv_obj_set_style_bg_opa(dot, lv_obj_get_style_bg_opa(dot, 0) == LV_OPA_COVER ? LV_OPA_30 : LV_OPA_COVER, 0);
    }
}

static void widget_passive(lv_obj_t *obj)
{
    lv_obj_remove_flag(obj, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_flag(obj, LV_OBJ_FLAG_EVENT_BUBBLE);
}

static lv_obj_t *widget_text(lv_obj_t *parent, int x, int y, int width,
                             const lv_font_t *font, uint32_t color)
{
    lv_obj_t *obj = make_label(parent, "", font, lv_color_hex(color));
    lv_obj_set_pos(obj, x, y);
    lv_obj_set_width(obj, width);
    lv_label_set_long_mode(obj, LV_LABEL_LONG_DOT);
    widget_passive(obj);
    return obj;
}

static void widget_text_set(lv_obj_t *obj, const char *text)
{
    if (strcmp(lv_label_get_text(obj), text)) lv_label_set_text(obj, text);
}

static lv_obj_t *widget_block(lv_obj_t *parent)
{
    lv_obj_t *obj = lv_obj_create(parent);
    lv_obj_remove_style_all(obj);
    lv_obj_set_style_bg_opa(obj, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(obj, 4, 0);
    widget_passive(obj);
    return obj;
}

static void widget_create(lv_obj_t *page)
{
    /* The parent belongs to the caller, including all swipe callbacks. */
    memset(&widget_view, 0, sizeof(widget_view));
    widget_view.root = page;
    widget_view.dot = widget_block(page);
    lv_obj_set_size(widget_view.dot, 12, 12);
    lv_obj_set_pos(widget_view.dot, 34, 388);
    lv_obj_set_style_radius(widget_view.dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(widget_view.dot, lv_color_hex(COLOR_HEALTHY), 0);
    lv_obj_add_flag(widget_view.dot, LV_OBJ_FLAG_HIDDEN);
    widget_view.mark = lv_image_create(page);
    lv_image_set_src(widget_view.mark, &github_mark);
    lv_obj_set_pos(widget_view.mark, 34, 22);
    lv_obj_set_style_image_recolor(widget_view.mark, lv_color_hex(COLOR_PRIMARY_TEXT), 0);
    lv_obj_set_style_image_recolor_opa(widget_view.mark, LV_OPA_COVER, 0);
    widget_passive(widget_view.mark);
    widget_view.brand = widget_text(page, 76, 25, 156, &lv_font_montserrat_24, COLOR_PRIMARY_TEXT);
    widget_view.title = widget_text(page, 32, 78, 368, &lv_font_montserrat_28, COLOR_PRIMARY_TEXT);
    widget_view.icon = widget_text(page, 406, 81, 44, &lv_font_montserrat_28, COLOR_BLUE);
    widget_view.pr_icon = lv_image_create(page);
    lv_obj_set_pos(widget_view.pr_icon, 408, 80);
    widget_passive(widget_view.pr_icon);
    widget_view.eyebrow = widget_text(page, 34, 119, 410, &lv_font_montserrat_12, COLOR_TERTIARY_TEXT);
    widget_view.value = widget_text(page, 30, 140, 420, &lv_font_montserrat_48, COLOR_PRIMARY_TEXT);
    widget_view.label = widget_text(page, 34, 201, 412, &lv_font_montserrat_18, COLOR_SECONDARY_TEXT);
    widget_view.panel = make_card(page, 28, 240, 424, 124);
    widget_passive(widget_view.panel);
    for (unsigned i = 0; i < 84; ++i) widget_view.cells[i] = widget_block(widget_view.panel);
    for (unsigned i = 0; i < 7; ++i)
        widget_view.axis[i] = widget_text(widget_view.panel, 0, 0, 40, &lv_font_montserrat_12, COLOR_TERTIARY_TEXT);
    widget_view.legend = widget_text(widget_view.panel, 16, 95, 392, &lv_font_montserrat_12, COLOR_TERTIARY_TEXT);
    widget_view.detail = widget_text(page, 34, 382, 412, &lv_font_montserrat_20, COLOR_PRIMARY_TEXT);
    widget_view.note = widget_text(page, 34, 415, 412, &lv_font_montserrat_14, COLOR_SECONDARY_TEXT);
    widget_view.status = widget_text(page, 34, 447, 412, &lv_font_montserrat_12, COLOR_TERTIARY_TEXT);
}

static const widget_design_t *widget_design(char key)
{
    static const widget_design_t metric = {'Q', "Metric", "", "", 0xF46800, WV_STEPS};
    if (key && strchr(METER_GRAFANA_METRIC_KEYS, key)) return &metric;
    for (unsigned i = 0; i < sizeof(widget_designs)/sizeof(widget_designs[0]); ++i)
        if (widget_designs[i].key == key) return &widget_designs[i];
    return NULL;
}

static unsigned widget_chart_length(const char *chart)
{
    unsigned n = 0;
    while (n < 84 && chart[n] >= '0' && chart[n] <= '9') ++n;
    return n;
}

static void widget_plot(const widget_design_t *design, const char *chart)
{
    unsigned n = widget_chart_length(chart);
    const widget_visual_t mode = design->visual;
    if (mode == WV_RESOURCES && n > 3) n = 3;
    if (mode == WV_TRACKS && n > 7) n = 7;
    if (design->key == 'H' && n > 7) n = 7;
    if (mode != WV_HEAT && mode != WV_HOURS && n > 28) n = 28;
    for (unsigned i = 0; i < 84; ++i)
        lv_obj_set_flag(widget_view.cells[i], LV_OBJ_FLAG_HIDDEN, i >= n);
    for (unsigned i = 0; i < 7; ++i) lv_obj_add_flag(widget_view.axis[i], LV_OBJ_FLAG_HIDDEN);
    if (!n) {
        widget_text_set(widget_view.legend, "");
        return;
    }
    widget_text_set(widget_view.legend, mode == WV_HEAT ? "12 weeks  /  columns are weeks" :
        mode == WV_HOURS ? "Rolling 24h rows  /  2 hours per cell" :
        mode == WV_RESOURCES || design->key == 'W' ? "" :
        design->key == 'D' ? "" :
        design->key == 'K' ? "" :
        design->key == 'H' ? "Seven days  /  oldest to today" :
        design->key == 'a' ? "Recent runs  /  latest on the right" :
        strchr("EIJLGQXYZNO", design->key) ? "" :
        "Relative intensity  /  low to high");
    for (unsigned i = 0; i < n; ++i) {
        lv_obj_t *cell = widget_view.cells[i];
        int v = chart[i] - '0';
        int x, y, w, h;
        if (mode == WV_HEAT || mode == WV_HOURS) {
            unsigned col = mode == WV_HEAT ? i / 7 : i % 12;
            unsigned row = mode == WV_HEAT ? i % 7 : i / 12;
            x = 43 + (int)col * 29; y = 10 + (int)row * 11; w = 24; h = 8;
        } else if (mode == WV_RESOURCES) {
            x = 28 + (int)i * 132; w = 104; h = v ? v * 7 : 2; y = 83 - h;
        } else if (mode == WV_TRACKS) {
            /* Independent horizontal lanes, scaled to the supplied 0..9 range. */
            x = 20; y = 12 + (int)i * (72 / (int)n);
            w = v ? v * 42 : 2; h = 72 / (int)n - 3;
            if (h > 14) h = 14;
        } else if (mode == WV_STACK) {
            x = 20 + (int)i * (384 / (int)n); w = 384 / (int)n - 5;
            h = v ? 12 + v * 6 : 2; y = 83 - h;
        } else if (mode == WV_STEPS) {
            x = 20 + (int)i * (384 / (int)n); w = 384 / (int)n - 5;
            h = 7; y = 78 - v * 7;
        } else if (mode == WV_PULSE) {
            x = 20 + (int)i * (384 / (int)n); w = 384 / (int)n - 4;
            h = v ? v * 7 + 2 : 2; y = 47 - h / 2;
        } else if (mode == WV_COUNTDOWN) {
            x = 20 + (int)i * (384 / (int)n); w = 384 / (int)n - 4;
            h = 38; y = design->key == 'K' ? 43 : 28;
        } else {
            x = 20 + (int)i * (384 / (int)n); w = 384 / (int)n - 5;
            h = v ? v * 7 : 2; y = 83 - h;
        }
        if (w < 2) w = 2;
        lv_obj_set_pos(cell, x, y);
        lv_obj_set_size(cell, w, h);
        /* Palette colors remain recognizable under meter_ui.c's light filter. */
        lv_obj_set_style_bg_color(cell, lv_color_hex(v ? design->accent : COLOR_TRACK), 0);
        lv_obj_set_style_bg_opa(cell, v ? (lv_opa_t)(85 + v * 18) : LV_OPA_COVER, 0);
        lv_obj_set_style_radius(cell, mode == WV_PULSE ? LV_RADIUS_CIRCLE : 3, 0);
    }
    if (design->key == 'D') {
        static const char *const times[] = {"00:00", "08:00", "16:00", "24:00"};
        static const int positions[] = {16, 130, 258, 370};
        for (unsigned i = 0; i < 4; ++i) {
            lv_obj_remove_flag(widget_view.axis[i], LV_OBJ_FLAG_HIDDEN);
            lv_obj_set_pos(widget_view.axis[i], positions[i], 95);
            widget_text_set(widget_view.axis[i], times[i]);
        }
    } else if (design->key == 'W') {
        static const char *const labels[] = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
        for (unsigned i = 0; i < 7; ++i) {
            lv_obj_remove_flag(widget_view.axis[i], LV_OBJ_FLAG_HIDDEN);
            lv_obj_set_pos(widget_view.axis[i], 30 + (int)i*54, 95);
            widget_text_set(widget_view.axis[i], labels[i]);
        }
    } else if (mode == WV_RESOURCES) {
        static const char *const labels[] = {"CPU", "RAM", "DISK"};
        for (unsigned i = 0; i < 3; ++i) {
            lv_obj_remove_flag(widget_view.axis[i], LV_OBJ_FLAG_HIDDEN);
            lv_obj_set_pos(widget_view.axis[i], 66 + (int)i*132, 95);
            widget_text_set(widget_view.axis[i], labels[i]);
        }
    } else if (mode == WV_HEAT || mode == WV_HOURS) {
        static const char *const days[] = {"S", "M", "T", "W", "T", "F", "S"};
        static const char *const rows[] = {"1", "2", "3", "4", "5", "6", "7"};
        for (unsigned i = 0; i < 7; ++i) {
            lv_obj_remove_flag(widget_view.axis[i], LV_OBJ_FLAG_HIDDEN);
            lv_obj_set_pos(widget_view.axis[i], 17, 7 + (int)i * 11);
            widget_text_set(widget_view.axis[i], mode == WV_HEAT ? days[i] : rows[i]);
        }
    }
}

static bool widget_line_count(char out[16], const char *text, char sign)
{
    if (*text++ != sign) return false;
    size_t digits = strspn(text, "0123456789");
    if (!digits || digits > 11 || (text[digits] && (sign != '-' || strcmp(text + digits, " deleted")))) return false;
    *out++ = sign;
    for (size_t i = 0; i < digits; ++i) {
        if (i && (digits - i) % 3 == 0) *out++ = '.';
        *out++ = text[i];
    }
    *out = 0;
    return true;
}

LV_FONT_DECLARE(meter_font_euro_28)

static int32_t widget_width(const char *text, const lv_font_t *font)
{
    lv_point_t size;
    lv_text_get_size(&size, text, font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    return size.x;
}

/* Value and unit share a baseline. Keep the display's ASCII wire format. */
static void widget_measurement(const char *value, const char *unit, const lv_font_t *font, bool chart)
{
    bool euro = !strcmp(unit, "EUR");
    if (euro) unit = "€";
    else if (!strcmp(unit, "USD")) unit = "$";
    else if (!strcmp(unit, "nodes") && !strcmp(value, "1")) unit = "node";
    const lv_font_t *suffix = euro ? &meter_font_euro_28 : &lv_font_montserrat_28;
    int32_t width = widget_width(value, font);
    int32_t room = 404 - widget_width(unit, suffix);
    if (width > room) {
        font = &lv_font_montserrat_28;
        width = widget_width(value, font);
        if (width > room && !euro) suffix = &lv_font_montserrat_18;
    }
    int32_t baseline = chart ? 202 : 240;
    lv_obj_set_style_text_font(widget_view.value, font, 0);
    lv_obj_set_y(widget_view.value, baseline - font->line_height + font->base_line);
    lv_obj_set_style_text_font(widget_view.label, suffix, 0);
    lv_obj_set_pos(widget_view.label, 44 + width, baseline - suffix->line_height + suffix->base_line);
    lv_obj_set_width(widget_view.label, 406 - width);
    widget_text_set(widget_view.label, unit);
}

static void widget_render(char key, const meter_widget_data_t *data)
{
    meter_widget_data_t safe = {0};
    if (!widget_view.root) return;
    /* Fixed-length members need not arrive terminated. Never read beyond them. */
    if (data) {
        memcpy(safe.value, data->value, sizeof(safe.value)-1);
        memcpy(safe.label, data->label, sizeof(safe.label)-1);
        memcpy(safe.detail, data->detail, sizeof(safe.detail)-1);
        memcpy(safe.note, data->note, sizeof(safe.note)-1);
        memcpy(safe.chart, data->chart, sizeof(safe.chart)-1);
        safe.stale = data->stale;
    }
    const widget_design_t *design = widget_design(key);
    if (!design) {
        static const widget_design_t unknown = {'?', "Widget", LV_SYMBOL_WARNING, "UNAVAILABLE", COLOR_TERTIARY_TEXT, WV_BARS};
        design = &unknown;
    }
    bool changed = !widget_view.rendered || widget_view.key != key;
    if (!changed && !memcmp(&safe, &widget_view.last, sizeof(safe))) return;
    if (changed) {
        bool github = key && strchr(METER_GITHUB_EXTRA, key);
        bool clockodo = key && strchr("DWK", key);
        static const struct { const char *keys, *name; const lv_image_dsc_t *logo; } sources[] = {
            {"EIJL", "AI Agents", &agents_mark}, {"G" METER_GRAFANA_METRIC_KEYS, "Grafana", &grafana_mark},
            {"UV", "Trello", &trello_mark}, {"N", "Azure", &azure_mark}, {"O", "AWS", &aws_mark}
        };
        const char *brand = NULL;
        const lv_image_dsc_t *logo = clockodo ? &clockodo_mark : github ? &github_mark : NULL;
        for (size_t i = 0; key && i < sizeof(sources)/sizeof(sources[0]); ++i) {
            if (strchr(sources[i].keys, key)) {
                brand = sources[i].name;
                logo = sources[i].logo;
                break;
            }
        }
        bool source = brand != NULL;
        if (logo) lv_image_set_src(widget_view.mark, logo);
        lv_obj_set_pos(widget_view.mark, 34, source ? 16 : 22);
        lv_obj_set_style_image_recolor_opa(widget_view.mark, github ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
        lv_obj_set_flag(widget_view.mark, LV_OBJ_FLAG_HIDDEN, !logo);
        lv_obj_set_pos(widget_view.brand, source ? 90 : logo ? 76 : 34, 25);
        lv_obj_set_width(widget_view.brand, github ? 156 : 198);
        widget_text_set(widget_view.brand, github ? "GitHub" : key == 'z' ? "System" : clockodo ? "Clockodo" : brand ? brand : "Harness");
        widget_text_set(widget_view.title, design->title);
        widget_text_set(widget_view.eyebrow, design->caption);
        lv_obj_set_style_text_color(widget_view.brand, lv_color_hex(COLOR_PRIMARY_TEXT), 0);
        widget_text_set(widget_view.icon, design->symbol);
        const lv_image_dsc_t *metric = NULL;
        switch (key) {
            case 'E': metric = &source_bot; break;
            case 'I': metric = &source_chat; break;
            case 'J': metric = &source_checklist; break;
            case 'L': metric = &source_tools; break;
            case 'G': metric = &source_bell; break;
            case 'U': metric = &source_calendar; break;
            case 'V': metric = &source_clock; break;
            case 'N': case 'O': metric = &source_wallet; break;
            default: break;
        }
        if (key && strchr(METER_GRAFANA_METRIC_KEYS, key)) metric = &source_chart;
        bool pr = key == 'h' || key == 'm' || clockodo || metric;
        lv_obj_set_pos(widget_view.pr_icon, 408, metric ? 77 : 80);
        lv_obj_set_flag(widget_view.icon, LV_OBJ_FLAG_HIDDEN, pr);
        lv_obj_set_flag(widget_view.pr_icon, LV_OBJ_FLAG_HIDDEN, !pr);
        if (pr) {
            lv_image_set_src(widget_view.pr_icon, metric ? metric : key == 'D' ? &clockodo_day : key == 'W' ? &clockodo_week :
                             key == 'K' ? &clockodo_target : key == 'h' ? &github_p : &github_v);
            lv_obj_set_style_image_recolor(widget_view.pr_icon, lv_color_hex(design->accent), 0);
            lv_obj_set_style_image_recolor_opa(widget_view.pr_icon, LV_OPA_COVER, 0);
        }
        lv_obj_set_style_text_color(widget_view.icon, lv_color_hex(design->accent), 0);
    }
    /* Only use the numeric subset for counts and valid H:MM through HHH:MM. */
    size_t len = strlen(safe.value);
    bool digits = len > 0 && len <= 6;
    for (size_t i = 0; i < len; ++i) if (safe.value[i] < '0' || safe.value[i] > '9') digits = false;
    bool duration = (key == 'D' || key == 'W' || key == 'V') && len >= 4 && len <= 6 &&
                    strspn(safe.value, "0123456789") == len - 3 && safe.value[len - 3] == ':' &&
                    strspn(safe.value + len - 2, "0123456789") == 2;
    bool week = duration && key == 'W' && safe.chart[0];
    const lv_font_t *font = digits || duration ? &meter_font_digits_84 : len > 9 ? &lv_font_montserrat_28 : &lv_font_montserrat_48;
    char added[16], deleted[16];
    bool diff = key == 'x' && widget_line_count(added, safe.value, '+') &&
                widget_line_count(deleted, safe.detail, '-');
    if (diff) font = strlen(added) > 13 || strlen(deleted) > 13 ? &lv_font_montserrat_28 : &lv_font_montserrat_48;
    lv_obj_set_style_text_color(widget_view.value, lv_color_hex(diff ? COLOR_HEALTHY : COLOR_PRIMARY_TEXT), 0);
    lv_obj_set_style_text_color(widget_view.detail, lv_color_hex(diff ? COLOR_CRITICAL : COLOR_PRIMARY_TEXT), 0);
    lv_obj_set_style_text_font(widget_view.detail, diff ? font : week ? &lv_font_montserrat_28 : &lv_font_montserrat_20, 0);
    bool today = key == 'D' && duration;
    bool task = today && !strcmp(safe.label, "Current task") && safe.detail[0];
    lv_obj_set_flag(widget_view.dot, LV_OBJ_FLAG_HIDDEN, !task || safe.stale);
    lv_obj_set_style_text_align(widget_view.label, task ? LV_TEXT_ALIGN_RIGHT : LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_width(widget_view.label, 412);
    lv_obj_set_style_text_font(widget_view.label, task ? &lv_font_montserrat_24 : &lv_font_montserrat_18, 0);
    lv_obj_set_style_text_color(widget_view.label, lv_color_hex(task && !safe.stale ? COLOR_HEALTHY : COLOR_SECONDARY_TEXT), 0);
    lv_obj_set_style_text_font(widget_view.note, diff || task ? &lv_font_montserrat_18 : &lv_font_montserrat_14, 0);
    lv_obj_set_flag(widget_view.panel, LV_OBJ_FLAG_HIDDEN, diff);
    lv_obj_set_style_text_font(widget_view.value, font, 0);
    bool chart = safe.chart[0] != 0;
    bool source = key && strchr("EIJLGUVNO" METER_GRAFANA_METRIC_KEYS, key);
    bool metric = key && strchr(METER_GRAFANA_METRIC_KEYS, key);
    bool available = len && strcmp(safe.value,"--");
    if (metric) widget_text_set(widget_view.title, available && safe.label[0] ? safe.label : design->title);
    lv_obj_set_flag(widget_view.eyebrow, LV_OBJ_FLAG_HIDDEN, source || (chart && digits));
    if (diff) {
        lv_obj_set_pos(widget_view.value, 32, 158);
        lv_obj_set_pos(widget_view.label, 34, 222);
        lv_obj_set_pos(widget_view.detail, 32, 276);
        lv_obj_set_pos(widget_view.note, 34, 340);
        widget_text_set(widget_view.value, added);
        widget_text_set(widget_view.label, "Lines added");
        widget_text_set(widget_view.detail, deleted);
        widget_text_set(widget_view.note, "Lines deleted");
    } else if (today) {
        lv_obj_set_pos(widget_view.value, 32, 141);
        lv_obj_set_y(widget_view.panel, 240);
        lv_obj_set_pos(widget_view.label, 34, 379);
        lv_obj_set_pos(widget_view.detail, task && !safe.stale ? 56 : 34, task ? 382 : 388);
        lv_obj_set_pos(widget_view.note, 34, 414);
        widget_text_set(widget_view.value, safe.value);
        widget_text_set(widget_view.label, task ? safe.detail : "");
        widget_text_set(widget_view.detail, task || !safe.detail[0] ? safe.label : safe.detail);
        widget_text_set(widget_view.note, task ? safe.note : "");
    } else if (week) {
        /* Older companions send day count and average; only surface today's total. */
        lv_obj_set_pos(widget_view.value, 32, 141);
        lv_obj_set_y(widget_view.panel, 240);
        lv_obj_set_pos(widget_view.detail, 34, 388);
        widget_text_set(widget_view.value, safe.value);
        widget_text_set(widget_view.label, "");
        widget_text_set(widget_view.detail, safe.note);
        widget_text_set(widget_view.note, "");
    } else if (source && available) {
        const char *context = metric ? safe.note : safe.detail[0] ? safe.detail : safe.note;
        lv_obj_set_flag(widget_view.panel, LV_OBJ_FLAG_HIDDEN, !chart && !context[0]);
        lv_obj_set_pos(widget_view.value, 32, (digits || duration ? 119 : 141) + (chart ? 0 : 32));
        lv_obj_set_pos(widget_view.label, 34, chart ? 210 : 250);
        lv_obj_set_y(widget_view.panel, chart ? 240 : 301);
        lv_obj_set_pos(widget_view.detail, chart ? 34 : 48, chart ? 382 : 334);
        lv_obj_set_pos(widget_view.note, chart ? 34 : 48, chart ? 415 : 372);
        lv_obj_set_style_text_font(widget_view.note, &lv_font_montserrat_18, 0);
        widget_text_set(widget_view.value, safe.value);
        const char *unit = metric ? safe.detail : (key == 'N' || key == 'O') ? safe.label : "";
        if (*unit) widget_measurement(safe.value, unit, font, chart);
        else widget_text_set(widget_view.label, metric ? "" : safe.label);
        widget_text_set(widget_view.detail, context);
        widget_text_set(widget_view.note, !metric && safe.detail[0] ? safe.note : "");
    } else {
        lv_obj_set_pos(widget_view.value, 32, (digits || duration ? 125 : 143) + (chart ? 0 : 30));
        lv_obj_set_pos(widget_view.label, 34, (digits ? 211 : 205) + (chart ? 0 : 36));
        lv_obj_set_y(widget_view.panel, chart ? 240 : 301);
        lv_obj_set_pos(widget_view.detail, chart ? 34 : 48, chart ? 382 : 330);
        lv_obj_set_pos(widget_view.note, chart ? 34 : 48, chart ? 415 : 370);
        widget_text_set(widget_view.value, len ? safe.value : "--");
        widget_text_set(widget_view.label, safe.label[0] ? safe.label : "No data available");
        widget_text_set(widget_view.detail, safe.detail[0] ? safe.detail : "Waiting for an update");
        widget_text_set(widget_view.note, safe.note);
    }
    widget_text_set(widget_view.status, !len || !strcmp(safe.value,"--") ? "NO DATA" : safe.stale ? "CACHED  /  waiting for refresh" : diff ? safe.note : "");
    lv_obj_set_style_text_color(widget_view.status, lv_color_hex(safe.stale ? COLOR_ATTENTION : COLOR_TERTIARY_TEXT), 0);
    if (changed || strcmp(safe.chart, widget_view.last.chart)) widget_plot(design, safe.chart);
#ifdef METER_UI_SIMULATOR
    if (source && len) widget_text_set(widget_view.status, "SIMULATOR ONLY / synthetic fixture");
#endif
    widget_view.key = key;
    widget_view.last = safe;
    widget_view.rendered = true;
}

#ifdef METER_UI_SIMULATOR
/* Deliberately synthetic: these fixtures are never compiled into production. */
static meter_widget_data_t widget_fixture(char key)
{
    meter_widget_data_t result = {0};
    const char *value = "", *label = "No sample", *detail = "Synthetic simulator fixture", *note = "", *chart = "";
    switch (key) {
    case 'E': value="4"; label=""; detail="2 waiting for input"; chart="225557779999"; break;
    case 'I': value="2"; label=""; detail="4 active"; chart="000005555599"; break;
    case 'J': value="18"; label=""; detail="72 tool calls"; note="Since last restart"; chart="1234556789"; break;
    case 'L': value="72"; label=""; detail="18 tasks completed"; note="Since last restart"; chart="233445668899"; break;
    case 'G': value="3"; label=""; detail="1 critical"; note="2 warnings"; chart="000003366999"; break;
    case 'Q': value="248"; label="API latency"; detail="ms"; note="Low 82   High 248"; chart="433345654439"; break;
    case 'X': value="42"; label="CPU usage"; detail="%"; note="Low 14   High 63"; chart="432345954436"; break;
    case 'Y': value="8.5"; label="Memory used"; detail="GB"; note="Low 6   High 8.5"; chart="667777888899"; break;
    case 'Z': value="100"; label="Availability"; detail="%"; note="Low 100   High 100"; chart="999999999999"; break;
    case 'U': value="7"; label="Cards"; detail="2 past due today"; note="Next at 15:30"; break;
    case 'V': value="15:30"; label="Today"; detail="In 1h 20m"; break;
    case 'N': value="284.63"; label="EUR"; detail="Budget 500.00 EUR   56.9%"; note="Forecast 420.00 EUR"; chart="99999999999000000000"; break;
    case 'O': value="196.42"; label="USD"; detail="Budget 250.00 USD"; note="78.6% used (estimated)"; chart="99999999999999900000"; break;
    case 'D': value="6:30"; label="Current task"; detail="2h 30m"; note="Glancivo Companion"; chart="000000009999009950000000"; break;
    case 'W': value="30:00"; label="4 days tracked"; detail="7:30 per active day"; note="6:30 today"; chart="9897000"; break;
    case 'K': value="6:30"; label="Target today   8:00"; detail="1:30 remaining"; note="Tracking since 14:00"; chart="99999999999999990000"; break;
    case 'a': value="184"; label="Workflow runs"; detail="1 active 2 failed"; note="Last 30 / high = success"; chart="99919999999991999995"; break;
    case 'h': value="6"; label="PRs passing CI"; detail="1 conflict  9 reviews"; note="First 8 PRs; reviews max 100"; break;
    case 'm': value="4"; label="Verified merge ready"; detail="8 PRs checked"; note="REST clean; first 8 open PRs"; break;
    case 'n': value="7"; label="Unread notifications"; detail="3 mentions 4 reviews"; note="Public repo; first 100"; break;
    case 'g': value="12 weeks"; label="Contributions"; detail="Sun-Sat weekly columns"; note="Completed weeks; levels 0-4"; chart="023410102403201340320240340134042023404001240340234104012403401340320230104012304120"; break;
    case 'c': value="14"; label="Current streak"; detail="Record 23 days"; note="Record in calendar window"; break;
    case 't': value="16"; label="Public commits today"; detail="5 PRs 2 reviews"; note="Latest 100 events UTC"; break;
    case 'o': value="1284"; label="Repository stars"; detail="216 forks 38 watch"; note="Stars +3 since refresh"; break;
    case 'l': value="126"; label="Release asset downloads"; detail="v2.8.1"; note="Latest stable; assets only"; break;
    case 'd': value="3"; label="Open Dependabot alerts"; detail="C0 H1 M2 L0"; note="First 100 alerts"; break;
    case 'x': value="+12842"; label="Code changes last 7 days"; detail="-3642 deleted"; note="Default branch, 20 max"; break;
    case 'A': value="Working"; label="Agent status"; detail="3 active sessions"; note="Metadata hooks only"; break;
    case 'F': value="1h 20m"; label="Quota forecast"; detail="Reset in 1h 55m"; note="Assumes observed pace"; break;
    case 'B': value="8.4pp/h"; label="Burn rate"; detail="Codex 1"; note="Observed quota points/hour"; break;
    case 'R': value="1h 55m"; label="Reset countdown"; detail="Codex 1"; note="Primary quota window"; break;
    case 'P': value="38% used"; label="Usage pace"; detail="Target 52% used"; note="Linear window budget"; break;
    case 'S': value="3"; label="Coding sessions"; detail="Reported active sessions"; note="Hook heartbeat required"; break;
    case 'H': value="Observed"; label="7 day usage"; detail="Codex 1"; note="UTC; observed quota points"; chart="3469254"; break;
    case 'M': value="62% left"; label="Account remaining"; detail="Codex 1"; note="2 accounts; 5s cycle"; break;
    case 'C': value="Remaining"; label="Provider comparison"; detail="Codex 62% Claude 84%"; note="Separate primary quotas"; break;
    case 'T': value="Observed"; label="Activity heatmap"; detail="Codex 1"; note="UTC; observed quota points"; chart="000026986310000037998420000015786200000048997410000027896300000002453100000000342000"; break;
    case 'z': value="24%"; label="CPU usage"; detail="RAM 61%   Disk 38%"; note="Companion computer"; chart="253"; break;
    default:
        if (key && strchr(METER_GRAFANA_METRIC_KEYS, key)) {
            value="17"; label="Sample metric"; detail="ms";
            note="Synthetic extra metric"; chart="123456789012";
        }
        break;
    }
    snprintf(result.value, sizeof(result.value), "%s", value);
    snprintf(result.label, sizeof(result.label), "%s", label);
    snprintf(result.detail, sizeof(result.detail), "%s", detail);
    snprintf(result.note, sizeof(result.note), "%s", note);
    snprintf(result.chart, sizeof(result.chart), "%s", chart);
    const char *ids = METER_GRAFANA_METRIC_KEYS;
    const char *slot = key ? strchr(ids, key) : NULL;
    if (slot && slot - ids >= 4) {
        unsigned i = (unsigned)(slot - ids);
        snprintf(result.value, sizeof(result.value), "%u", 100 + i);
        snprintf(result.label, sizeof(result.label), "Sample metric %u", i + 1);
        for (unsigned j = 0; j < 12; ++j) result.chart[j] = '0' + (i + j) % 10;
        result.chart[12] = 0;
    }
    return result;
}
#endif
#endif

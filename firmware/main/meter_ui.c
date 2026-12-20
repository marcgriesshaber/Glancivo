#include "meter_ui.h"
#include "meter_automation.h"
#ifndef METER_UI_SIMULATOR
#include "meter_automation_store.h"
#endif
#include "github_mark.h"
#include "meter_rotation.h"
#include "meter_key.h"
#include "meter_github.h"
#include "meter_widgets.h"

#include <ctype.h>
#include <stdarg.h>
#include <stdlib.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include "esp_err.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "bsp/display.h"
#include "freertos/task.h"
#include "meter_activity_policy.h"
#include "meter_battery_policy.h"
#include "meter_glow_ring.h"
#if CONFIG_METER_WIFI_STANDALONE
#include "meter_wifi_phone.h"
#include "meter_wifi_setup.h"
#include "mbedtls/platform_util.h"
#endif
#if CONFIG_METER_OTA_ENABLED
#include "meter_ota.h"
#endif

#if CONFIG_METER_PHONE_SETTINGS
#include "meter_phone_server.h"
#endif

#define COLOR_BACKGROUND 0x000000
#define COLOR_CARD 0x1C1C1E
#define COLOR_TRACK 0x3A3A3C
#define COLOR_PRIMARY_TEXT 0xF5F5F7
#define COLOR_SECONDARY_TEXT 0xBBBBBF
#define COLOR_TERTIARY_TEXT 0x929299
#define COLOR_HEALTHY 0x30D158
#define COLOR_ATTENTION 0xFF9F0A
#define COLOR_CRITICAL 0xFF453A
#define COLOR_BLUE 0x0A84FF

#define METER_SCREEN_WIDTH 480
#define METER_HEADER_RIGHT_MARGIN 24
#define METER_HEADER_X 248
#define METER_HEADER_Y 18
#define METER_HEADER_WIDTH 208
#define METER_HEADER_HEIGHT 36
#define METER_HEADER_BORDER_WIDTH 1
#define METER_HEADER_RIGHT_GUTTER 12
#define METER_HEADER_BATTERY_X 10
#define METER_HEADER_BATTERY_WIDTH 76
#define METER_HEADER_SEPARATOR_X 94
#define METER_HEADER_DOT_X 107
#define METER_HEADER_STATUS_X 125
#define METER_HEADER_STATUS_WIDTH 70
#define METER_MOTION_APPLY_PERIOD_MS 50
#ifndef METER_PIXEL_SHIFT_MS
#define METER_PIXEL_SHIFT_MS 60000
#endif
#define METER_FOOTER_Y 410
#define METER_FOOTER_LEFT 44
#define METER_FOOTER_RIGHT 252
#define METER_FOOTER_WIDTH 184
#define METER_FOOTER_HEIGHT 58

_Static_assert(METER_HEADER_X + METER_HEADER_WIDTH ==
                   METER_SCREEN_WIDTH - METER_HEADER_RIGHT_MARGIN,
               "Header must keep the screen edge margin");
_Static_assert(METER_HEADER_BORDER_WIDTH + METER_HEADER_STATUS_X +
                       METER_HEADER_STATUS_WIDTH + METER_HEADER_RIGHT_GUTTER <=
                   METER_HEADER_WIDTH,
               "Header status needs a safe right gutter");

_Static_assert(CONFIG_METER_URGENT_REMAINING < CONFIG_METER_CRITICAL_REMAINING,
               "Almost-out threshold must be lower than low threshold");
_Static_assert(CONFIG_METER_CRITICAL_REMAINING < CONFIG_METER_WARNING_REMAINING,
               "Low threshold must be lower than attention threshold");
_Static_assert(CONFIG_METER_BATTERY_CRITICAL_PERCENT <
                   CONFIG_METER_BATTERY_LOW_PERCENT,
               "Critical battery threshold must be lower than low threshold");

static const char *TAG = "meter_ui";
static lv_obj_t *settings_page, *settings_value;
static uint8_t active_brightness = CONFIG_METER_BRIGHTNESS;
static bool night_mode;
static meter_automation_t automation = METER_AUTOMATION_INITIALIZER;
static bool automation_loaded;
static meter_automation_connection_t companion_connection;

void meter_ui_connection(bool connected)
{
    meter_automation_connection(&companion_connection, connected,
        (uint64_t)esp_timer_get_time() / 1000ULL);
}

static int offline_brightness(int brightness)
{
    /* Automatic recovery can advertise setup throughout a long outage. Only
     * lift this limit while the owner is actually using device settings. */
    bool editing = settings_page && !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
    return meter_automation_offline_brightness(automation, &companion_connection,
        (uint64_t)esp_timer_get_time() / 1000ULL, editing, brightness);
}
static uint32_t carousel_since;
static void carousel_cancel(void);
static void automation_tick(lv_timer_t *timer);
static int applied_brightness = -1;

static void automation_load(void)
{
    if (automation_loaded) return;
#ifndef METER_UI_SIMULATOR
    automation = meter_automation_load();
#endif
    automation_loaded = true;
}

static bool automation_save(meter_automation_t value)
{
#ifdef METER_UI_SIMULATOR
    (void)value;
    return true;
#else
    return meter_automation_save(value);
#endif
}

int meter_ui_automation_state(char *dst, size_t size)
{
    automation_load();
    return meter_automation_state(dst, size, automation, time(NULL));
}

static bool light_mode;
static lv_obj_t *theme_root;

// An inherited filter updates even open dialogs without rebuilding the UI or ending a phone session.
static lv_color_t light_palette(const lv_color_filter_dsc_t *filter, lv_color_t color, lv_opa_t opa)
{
    (void)filter;
    (void)opa;
    switch (lv_color_to_u32(color) & 0xffffff) {
    case COLOR_BACKGROUND: return lv_color_hex(0xEFF5F2);
    case COLOR_CARD: return lv_color_white();
    case COLOR_TRACK: return lv_color_hex(0xCCDCD4);
    case COLOR_PRIMARY_TEXT: return lv_color_hex(0x102B22);
    case COLOR_SECONDARY_TEXT: return lv_color_hex(0x365447);
    case COLOR_TERTIARY_TEXT: return lv_color_hex(0x50665E);
    case 0x61E5AE: return lv_color_hex(0x00744A);
    case 0xC19BFF: return lv_color_hex(0x6940A6);
    case 0x68C8FF: return lv_color_hex(0x005B9E);
    case COLOR_HEALTHY: return lv_color_hex(0x00744A);
    case COLOR_ATTENTION: return lv_color_hex(0x915000);
    case COLOR_CRITICAL: return lv_color_hex(0xB52B20);
    case 0x842B2B: return lv_color_hex(0xFFD6D1);
    case COLOR_BLUE: case 0x78DCF8: case 0x5AA9E6: return lv_color_hex(0x005B9E);
    case 0xF8C088: case 0xD98A62: return lv_color_hex(0xA2400B);
    default: return color;
    }
}

static void apply_theme(void)
{
    static lv_color_filter_dsc_t filter;
    lv_color_filter_dsc_init(&filter, light_palette);
    lv_obj_set_style_color_filter_dsc(theme_root, light_mode ? &filter : NULL, 0);
    lv_obj_set_style_color_filter_opa(theme_root, light_mode ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
    lv_obj_invalidate(theme_root);
}
static bool auto_dim = true;
static char page_layout[METER_ORDER_SIZE] = "rb";
static meter_ui_save_display_t save_display;
static const char *firmware_version = "Simulator";
static bool (*request_factory_reset)(void);
static const char *reset_boot_error;
static bool reset_restarting;
static int settings_section, account_index, account_total;
static bool (*step_account)(int);
void meter_ui_set_account_step(bool (*callback)(int)) { step_account = callback; }

void meter_ui_configure_reset(bool (*request_reset)(void), const char *boot_error)
{
    request_factory_reset = request_reset;
    reset_boot_error = boot_error;
}

void meter_ui_configure_display(meter_display_preferences_t prefs,
                                meter_ui_save_display_t save, const char *version)
{
    if (prefs.brightness >= 5 && prefs.brightness <= 100) active_brightness = prefs.brightness;
    night_mode = prefs.night;
    light_mode = prefs.light;
    auto_dim = prefs.auto_dim;
    strcpy(page_layout, meter_order_valid(prefs.order) ? prefs.order : meter_layout_text(prefs.pages, (char[6]){0}));
    save_display = save;
    if (version) firmware_version = version;
}

int meter_ui_initial_brightness(void)
{
    automation_load();
    return offline_brightness(meter_automation_brightness(automation, time(NULL), active_brightness, night_mode, false, 0));
}

LV_FONT_DECLARE(meter_font_digits_84);

/* Ring colours per provider: dark start, middle, bright tip; then the dim text tone. */
enum { RING_CODEX = 0, RING_CLAUDE = 1 };
/* Tip colours sit exactly on the RGB565 grid so the flat tip cap matches the dithered ring. */
static const uint32_t RING_STOPS[2][3] = {{0x0b2f73, 0x0a84ff, 0x78dcf8}, {0x6e260d, 0xec6a36, 0xf8c088}};
static const uint32_t RING_DIM[2] = {0x5aa9e6, 0xd98a62};

typedef enum {
    QUOTA_LEVEL_UNKNOWN = -1,
    QUOTA_LEVEL_PLENTY = 0,
    QUOTA_LEVEL_ATTENTION,
    QUOTA_LEVEL_LOW,
    QUOTA_LEVEL_URGENT,
} quota_level_t;

typedef struct {
    lv_obj_t *overview_page;
    lv_obj_t *dual, *dual_name[2], *dual_value[2], *dual_meta[2];
    meter_glow_ring_t dual_ring[2], single[2];
    lv_obj_t *single_name;
    lv_obj_t *details_page;

    lv_obj_t *header;
    lv_obj_t *header_battery;
    lv_obj_t *header_separator;
    lv_obj_t *header_status_dot;
    lv_obj_t *header_status;

    lv_obj_t *plan;
    lv_obj_t *remaining;
    lv_obj_t *window;
    lv_obj_t *reset;
    lv_obj_t *sync;

    lv_obj_t *detail_window;
    lv_obj_t *details_account;
    lv_obj_t *provider_title;
    lv_obj_t *detail_remaining;
    lv_obj_t *detail_used;
    lv_obj_t *detail_reset;
    lv_obj_t *detail_bar;
    lv_obj_t *extra_name;
    lv_obj_t *extra_remaining;
    lv_obj_t *extra_used;
    lv_obj_t *extra_reset;
    lv_obj_t *extra_bar;
    lv_obj_t *transport;
    lv_obj_t *link_dot;
    lv_obj_t *link_state;
    lv_obj_t *host_sync;
    lv_obj_t *onboarding;
    lv_obj_t *onboarding_step;
    lv_obj_t *onboarding_text;
    lv_obj_t *onboarding_instruction;
    lv_obj_t *onboarding_qr;
    lv_obj_t *onboarding_progress;
} meter_ui_t;

static meter_ui_t s_ui;
static char s_account_label[METER_ACCOUNT_LABEL_SIZE];
static lv_obj_t *account_name, *account_previous, *account_next;
static quota_level_t s_primary_level = QUOTA_LEVEL_UNKNOWN;
static quota_level_t s_extra_level = QUOTA_LEVEL_UNKNOWN;
static int s_applied_primary_level = -2;
static int s_single_provider = RING_CODEX;
static int s_applied_extra_level = -2;
static int s_applied_link_state = -1;
static int s_applied_battery_state = -1;
static uint8_t s_active_page;
static meter_activity_policy_t s_activity_policy;
static bool s_press_tracked;
static meter_activity_action_t s_press_action;
static meter_ui_recovery_callback_t s_recovery_callback;
static void *s_recovery_context;
static meter_ui_motion_query_t s_motion_query;
static void *s_motion_context;

static void set_label_text(lv_obj_t *label, const char *text)
{
    if (strcmp(lv_label_get_text(label), text) != 0) {
        lv_label_set_text(label, text);
    }
}

static void set_label_text_fmt(lv_obj_t *label, const char *format, ...)
{
    char text[96];
    va_list arguments;
    va_start(arguments, format);
    vsnprintf(text, sizeof(text), format, arguments);
    va_end(arguments);
    set_label_text(label, text);
}

static void remember_account(const usage_snapshot_t *snapshot)
{
    const char *label = "";
    unsigned selected = 0;
    unsigned count = 0;
    if (snapshot->account_count > 0 &&
        snapshot->account_count <= METER_MAX_ACCOUNTS &&
        snapshot->selected_account < snapshot->account_count) {
        selected = (unsigned)snapshot->selected_account + 1U;
        count = snapshot->account_count;
        label = snapshot->accounts[snapshot->selected_account].label;
    }

    snprintf(s_account_label, sizeof(s_account_label), "%s", label);
    account_index = (int)selected;
    account_total = (int)count;
    if (account_name) {
        set_label_text(account_name, label[0] ? label : "No account reported");
        lv_obj_set_flag(account_previous, LV_OBJ_FLAG_HIDDEN, count < 2 || !step_account);
        lv_obj_set_flag(account_next, LV_OBJ_FLAG_HIDDEN, count < 2 || !step_account);
    }
    if (count > 1) set_label_text_fmt(s_ui.details_account, "%u/%u", selected, count);
    else set_label_text(s_ui.details_account, "");
}

static void format_duration(int seconds, char *target, size_t size)
{
    if (seconds < 0) {
        snprintf(target, size, "--");
    } else if (seconds >= 86400) {
        snprintf(target, size, "%dd %dh", seconds / 86400, (seconds % 86400) / 3600);
    } else if (seconds >= 3600) {
        snprintf(target, size, "%dh %dm", seconds / 3600, (seconds % 3600) / 60);
    } else if (seconds < 60) {
        snprintf(target, size, "<1m");
    } else {
        snprintf(target, size, "%dm", seconds / 60);
    }
}

static const char *configured_transport_name(void)
{
#if CONFIG_METER_TRANSPORT_BLE
    return "BLE";
#elif CONFIG_METER_TRANSPORT_WIFI
    return "Wi-Fi";
#else
    return "Wi-Fi + BLE";
#endif
}

static const char *transport_source_name(meter_transport_source_t source)
{
    if (source == METER_SOURCE_BLE) {
        return "BLE";
    }
    if (source == METER_SOURCE_WIFI) {
        return "Wi-Fi";
    }
    return configured_transport_name();
}

static void format_window(int minutes, char *target, size_t size)
{
    if (minutes <= 0) {
        snprintf(target, size, "CODEX LIMIT");
    } else if (minutes % 1440 == 0) {
        snprintf(target, size, "%d-DAY LIMIT", minutes / 1440);
    } else if (minutes % 60 == 0) {
        snprintf(target, size, "%d-HOUR LIMIT", minutes / 60);
    } else {
        snprintf(target, size, "%d-MIN LIMIT", minutes);
    }
}

static quota_level_t raw_quota_level(int remaining)
{
    if (remaining >= CONFIG_METER_WARNING_REMAINING) {
        return QUOTA_LEVEL_PLENTY;
    }
    if (remaining >= CONFIG_METER_CRITICAL_REMAINING) {
        return QUOTA_LEVEL_ATTENTION;
    }
    if (remaining >= CONFIG_METER_URGENT_REMAINING) {
        return QUOTA_LEVEL_LOW;
    }
    return QUOTA_LEVEL_URGENT;
}

static quota_level_t stable_quota_level(quota_level_t current, int remaining)
{
    quota_level_t raw = raw_quota_level(remaining);
    if (current == QUOTA_LEVEL_UNKNOWN || raw >= current) {
        return raw;
    }

    int recovery_threshold = 0;
    if (current == QUOTA_LEVEL_ATTENTION) {
        recovery_threshold =
            CONFIG_METER_WARNING_REMAINING + CONFIG_METER_THEME_HYSTERESIS;
    } else if (current == QUOTA_LEVEL_LOW) {
        recovery_threshold =
            CONFIG_METER_CRITICAL_REMAINING + CONFIG_METER_THEME_HYSTERESIS;
    } else if (current == QUOTA_LEVEL_URGENT) {
        recovery_threshold =
            CONFIG_METER_URGENT_REMAINING + CONFIG_METER_THEME_HYSTERESIS;
    }

    return remaining >= recovery_threshold ? raw : current;
}

static lv_color_t quota_color(quota_level_t level)
{
    if (level == QUOTA_LEVEL_PLENTY) {
        return lv_color_hex(COLOR_HEALTHY);
    }
    if (level == QUOTA_LEVEL_ATTENTION) {
        return lv_color_hex(COLOR_ATTENTION);
    }
    if (level == QUOTA_LEVEL_LOW || level == QUOTA_LEVEL_URGENT) {
        return lv_color_hex(COLOR_CRITICAL);
    }
    return lv_color_hex(COLOR_BLUE);
}

static lv_obj_t *make_label(lv_obj_t *parent, const char *text, const lv_font_t *font,
                            lv_color_t color)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_label_set_text(label, text);
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, color, 0);
    return label;
}

static lv_obj_t *make_page(lv_obj_t *screen)
{
    lv_obj_t *page = lv_obj_create(screen);
    lv_obj_set_pos(page, 0, 0);
    lv_obj_set_size(page, 480, 480);
    lv_obj_set_style_bg_opa(page, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(page, 0, 0);
    lv_obj_set_style_pad_all(page, 0, 0);
    lv_obj_remove_flag(page, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_flag(page, LV_OBJ_FLAG_CLICKABLE);
    return page;
}

static lv_obj_t *make_card(lv_obj_t *parent, int x, int y, int width, int height)
{
    lv_obj_t *card = lv_obj_create(parent);
    lv_obj_set_pos(card, x, y);
    lv_obj_set_size(card, width, height);
    lv_obj_set_style_radius(card, 24, 0);
    lv_obj_set_style_bg_color(card, lv_color_hex(COLOR_CARD), 0);
    lv_obj_set_style_bg_opa(card, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(card, 0, 0);
    lv_obj_set_style_pad_all(card, 0, 0);
    lv_obj_remove_flag(card, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_flag(card, LV_OBJ_FLAG_EVENT_BUBBLE);
    return card;
}

static lv_obj_t *make_bar(lv_obj_t *parent, int x, int y, int width)
{
    lv_obj_t *bar = lv_bar_create(parent);
    lv_obj_set_pos(bar, x, y);
    lv_obj_set_size(bar, width, 8);
    lv_bar_set_range(bar, 0, 100);
    lv_bar_set_value(bar, 0, LV_ANIM_OFF);
    lv_obj_set_style_radius(bar, LV_RADIUS_CIRCLE, LV_PART_MAIN);
    lv_obj_set_style_radius(bar, LV_RADIUS_CIRCLE, LV_PART_INDICATOR);
    lv_obj_set_style_bg_color(bar, lv_color_hex(COLOR_TRACK), LV_PART_MAIN);
    lv_obj_set_style_bg_opa(bar, LV_OPA_COVER, LV_PART_MAIN);
    lv_obj_set_style_bg_color(bar, lv_color_hex(COLOR_BLUE), LV_PART_INDICATOR);
    lv_obj_remove_flag(bar, LV_OBJ_FLAG_CLICKABLE);
    return bar;
}

static lv_color_t quota_value_color(quota_level_t level)
{
    return level == QUOTA_LEVEL_UNKNOWN ? lv_color_hex(COLOR_TERTIARY_TEXT)
                                        : lv_color_hex(COLOR_PRIMARY_TEXT);
}

static lv_obj_t *github_page, *gh_title, *gh_user, *gh_count, *gh_caption, *gh_repo, *gh_note, *gh_accent, *gh_symbol;
static meter_github_t gh;
static uint32_t gh_seq, gh_time;
static char gh_action[48];
static bool gh_stale, quota_status;
static void layout_header(bool show_status);

static void render_github(void)
{
    if (s_active_page < 3 || s_active_page > 5 || !github_page) return;
    unsigned i = s_active_page - 3;
    static const char *const titles[] = {"Pull requests", "Review requests", "Assigned issues"};
    static const char *const captions[] = {"OPENED BY YOU", "AWAITING YOUR REVIEW", "ASSIGNED TO YOU"};
    static const uint32_t palette[] = {0x61E5AE, 0xC19BFF, 0x68C8FF};
    lv_color_t color = lv_color_hex(palette[i]);
    lv_obj_set_style_bg_color(gh_accent, color, 0);
    lv_obj_set_style_text_color(gh_count, color, 0);
    lv_obj_set_style_text_color(gh_caption, color, 0);
    lv_label_set_text(gh_title, titles[i]);
    static const lv_image_dsc_t *const symbols[] = {&github_p, &github_v, &github_i};
    lv_image_set_src(gh_symbol, symbols[i]);
    lv_obj_set_style_image_recolor(gh_symbol, color, 0);
    lv_obj_align(gh_title, LV_ALIGN_TOP_MID, 21, 109);
    lv_obj_update_layout(gh_title);
    lv_obj_align_to(gh_symbol, gh_title, LV_ALIGN_OUT_LEFT_MID, -10, -1);
    bool data = gh.item[i].count[0] != 0;
    bool cached = gh_stale || !strcmp(gh.state, "cached");
    lv_label_set_text_fmt(gh_user, "%s%s%s", cached && data ? "CACHED   " : "", *gh.login ? "@" : "", gh.login);
    lv_label_set_text(gh_count, data ? gh.item[i].count : "--");
    lv_obj_set_style_text_font(gh_count, strlen(gh.item[i].count) > 5 ? &lv_font_montserrat_48 : &meter_font_digits_84, 0);
    lv_label_set_text(gh_caption, captions[i]);
    if (data && gh.item[i].repo[0]) {
        lv_label_set_text(gh_note, "LAST UPDATED");
        lv_label_set_text_fmt(gh_repo, "%s  #%s", gh.item[i].repo, gh.item[i].number);
    } else {
        lv_label_set_text(gh_note, data ? "ALL CLEAR" : "GITHUB");
        lv_label_set_text(gh_repo, data ? "Nothing open" : gh_stale || !*gh.state ? "Waiting for companion" :
            !strcmp(gh.state, "loading") ? "Loading..." : !strcmp(gh.state, "error") ? "GitHub unavailable" : "Connect in Account settings");
    }
}

static lv_obj_t *widget_page;
static meter_widget_data_t tiles[sizeof(METER_WIDGET_KEYS)-1];
static uint32_t tile_ticks[sizeof(METER_WIDGET_KEYS)-1];
static void widget_render(char key, const meter_widget_data_t *data);

char meter_widget_active(void) { return METER_PAGE_KEYS[s_active_page]; }

static void render_tile(void)
{
    if (s_active_page < 6) return;
    char key = meter_widget_active();
    if (strchr(METER_GITHUB_EXTRA, key) && !strcmp(gh.state, "off")) {
        const meter_widget_data_t disconnected = {.label="Connect GitHub", .detail="Open Account in Settings", .note="On your phone or computer"};
        widget_render(key, &disconnected);
    } else widget_render(key, &tiles[s_active_page-6]);
}

static void forget_github_tiles(void)
{
    memset(tiles, 0, (sizeof(METER_GITHUB_EXTRA)-1) * sizeof(tiles[0]));
    render_tile();
}

bool meter_widgets_receive(char *text)
{
    char seq[12];
    snprintf(seq, sizeof(seq), "%lu", (unsigned long)gh_seq);
    size_t n = strcspn(text, "~");
    if (*gh_action || strlen(seq) != n || memcmp(text, seq, n)) return false;
    const char *keys = METER_WIDGET_KEYS;
    char *next = text + n;
    while (*next) {
        char *record = next + 1;
        next = record + strcspn(record, "~");
        char end = *next;
        *next = 0;
        meter_widget_data_t data = {0};
        if (!meter_widget_parse(record, &data)) return false;
        unsigned i = (unsigned)(strchr(keys, *record) - keys);
        if (strchr(page_layout, *record)) {
            tiles[i] = data;
            tile_ticks[i] = lv_tick_get();
        }
        *next = end;
    }
    render_tile();
    return true;
}

const meter_github_t *meter_github_view(void) { return &gh; }
int meter_github_request(char *dst, size_t size)
{
    return snprintf(dst, size, "|%lu|%s", (unsigned long)gh_seq, *gh_action ? gh_action : "-");
}
void meter_github_receive(uint32_t sequence, const meter_github_t *data)
{
    if (sequence != gh_seq) return;
    gh_time = lv_tick_get();
    gh_action[0] = 0;
    if (!gh_stale && !memcmp(&gh, data, sizeof(gh))) return;
    gh_stale = false;
    if (gh.authenticated != data->authenticated || strcmp(gh.login, data->login) || !*data->login ||
        (strcmp(data->state, "connected") && strcmp(data->state, "cached"))) forget_github_tiles();
    gh = *data;
    render_tile();
    render_github();
}

static void set_active_page(uint8_t page)
{
    carousel_cancel();
    s_active_page = page < sizeof(METER_PAGE_KEYS)-1 && page != 2 ? page : 0;
    lv_obj_set_flag(s_ui.overview_page, LV_OBJ_FLAG_HIDDEN, s_active_page != 0);
    lv_obj_set_flag(s_ui.details_page, LV_OBJ_FLAG_HIDDEN, s_active_page != 1);
    lv_obj_set_flag(github_page, LV_OBJ_FLAG_HIDDEN, s_active_page < 3 || s_active_page > 5);
    lv_obj_set_flag(widget_page, LV_OBJ_FLAG_HIDDEN, s_active_page < 6);
    render_tile();
    layout_header(quota_status && s_active_page < 3);
    render_github();
}

static uint32_t monotonic_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000ULL);
}

static bool apply_brightness_action(meter_activity_action_t action)
{
    int brightness;
    if (action == METER_ACTIVITY_WAKE) {
        brightness = meter_ui_initial_brightness();
    } else if (action == METER_ACTIVITY_DIM) {
        brightness = meter_automation_brightness(automation, time(NULL), active_brightness,
            night_mode, true, CONFIG_METER_IDLE_BRIGHTNESS);
        brightness = offline_brightness(brightness);
    } else {
        return true;
    }

    esp_err_t result = bsp_display_brightness_set(brightness);
    if (result != ESP_OK) {
        ESP_LOGW(TAG, "Could not apply display brightness: %s",
                 esp_err_to_name(result));
        return false;
    }

    applied_brightness = brightness;
    meter_activity_policy_commit(&s_activity_policy, action);
    return true;
}

static void apply_pending_motion_activity(void)
{
    if (!s_motion_query || !s_motion_query(s_motion_context)) {
        return;
    }

    const meter_activity_action_t action =
        meter_activity_policy_on_motion(&s_activity_policy, monotonic_ms());
    if (action == METER_ACTIVITY_WAKE && apply_brightness_action(action)) {
        ESP_LOGI(TAG, "%s", "Display restored by QMI8658 motion");
    }
}

static void settings_click(lv_event_t *event);
static void cycle_page(int direction);
static lv_point_t press_origin;

static void page_event_cb(lv_event_t *event)
{
    const lv_event_code_t code = lv_event_get_code(event);

    if (code == LV_EVENT_PRESSED || code == LV_EVENT_CLICKED || code == LV_EVENT_PRESSING) {
        carousel_since = monotonic_ms();
        carousel_cancel();
    }
    if (code == LV_EVENT_PRESSED) {
        /* Motion that predates this gesture must make the same gesture interactive. */
        apply_pending_motion_activity();
        s_press_action =
            meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        s_press_tracked = true;
        if (lv_indev_active()) lv_indev_get_point(lv_indev_active(), &press_origin);
        if (s_press_action == METER_ACTIVITY_WAKE) {
            /* A schedule may already be darker than the idle cap. In that case
             * there is no visible wake-up to consume the first swipe. */
            bool unchanged = applied_brightness == meter_ui_initial_brightness();
            if (apply_brightness_action(s_press_action) && unchanged)
                s_press_action = METER_ACTIVITY_NONE;
        }
        return;
    }

    if (code == LV_EVENT_PRESSING && s_press_tracked && lv_indev_active()) {
        lv_point_t point;
        lv_indev_get_point(lv_indev_active(), &point);
        int dx = point.x - press_origin.x, dy = point.y - press_origin.y;
        if (abs(dx) >= 45 || abs(dy) >= 45) {
            bool navigate = abs(dx) >= 45 && abs(dx) > abs(dy) &&
                            s_press_action != METER_ACTIVITY_WAKE;
            s_press_tracked = false;
            lv_indev_wait_release(lv_indev_active());
            if (navigate) cycle_page(dx < 0 ? 1 : -1);
        }
        return;
    }

    if (code == LV_EVENT_PRESS_LOST) {
        const meter_activity_action_t action =
            meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        if (action == METER_ACTIVITY_WAKE) {
            (void)apply_brightness_action(action);
        }
        s_press_tracked = false;
        s_press_action = METER_ACTIVITY_NONE;
        return;
    }

    lv_obj_t *target = lv_event_get_current_target_obj(event);
    bool on_usage_page = target == s_ui.overview_page || target == s_ui.details_page || target == github_page || target == widget_page;
    if (code == LV_EVENT_LONG_PRESSED && on_usage_page &&
        s_press_action != METER_ACTIVITY_WAKE && s_recovery_callback) {
        const meter_activity_action_t action =
            meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        if (action == METER_ACTIVITY_WAKE) {
            (void)apply_brightness_action(action);
        }
        s_press_tracked = false;
        s_press_action = METER_ACTIVITY_NONE;
        lv_indev_t *input = lv_indev_active();
        if (input) {
            lv_indev_wait_release(input);
        }
        ESP_LOGW(TAG, "%s", "Physical setup recovery requested");
        s_recovery_callback(s_recovery_context);
        return;
    }
    if (code != LV_EVENT_CLICKED) {
        return;
    }

    meter_activity_action_t gesture_action;
    if (s_press_tracked) {
        gesture_action = s_press_action;
        const meter_activity_action_t current_action =
            meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        if (current_action == METER_ACTIVITY_WAKE) {
            (void)apply_brightness_action(current_action);
        }
    } else {
        /* Keep programmatic/simulator clicks correct even without PRESSED. */
        apply_pending_motion_activity();
        gesture_action =
            meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        if (gesture_action == METER_ACTIVITY_WAKE) {
            (void)apply_brightness_action(gesture_action);
        }
    }
    s_press_tracked = false;
    s_press_action = METER_ACTIVITY_NONE;

    if (gesture_action == METER_ACTIVITY_WAKE) {
        return;
    }
    if (on_usage_page) cycle_page(1);
    else if (target == settings_page) return;
    else settings_click(event);
}

static void task_pulse(void);
static void idle_timer_cb(lv_timer_t *timer)
{
    task_pulse();
    for (unsigned i = 0; i < sizeof(METER_WIDGET_KEYS)-1; ++i) {
        if (*tiles[i].value && !tiles[i].stale && lv_tick_elaps(tile_ticks[i]) > 90000) {
            tiles[i].stale = true;
            if (s_active_page == i+6) render_tile();
        }
    }
    if (!gh_stale && *gh.state && lv_tick_elaps(gh_time) > 90000) {
        gh_stale = true;
        if (gh.authenticated || *gh_action || *gh.code) {
            forget_github_tiles();
            ++gh_seq;
            gh_action[0] = 0;
            gh = (meter_github_t){.state="error"};
        } else if (*gh.item[0].count) strcpy(gh.state, "cached");
        render_github();
    }
    (void)timer;
    apply_pending_motion_activity();
    if (!auto_dim || CONFIG_METER_IDLE_DIM_SECONDS == 0 ||
        (settings_page && !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) ||
        s_press_tracked) {
        return;
    }

    const meter_activity_action_t action = meter_activity_policy_on_timer(
        &s_activity_policy, monotonic_ms(),
        (uint32_t)CONFIG_METER_IDLE_DIM_SECONDS * 1000U);
    if (action == METER_ACTIVITY_DIM && apply_brightness_action(action)) {
        ESP_LOGI(TAG, "Display dimmed after %d seconds without touch or motion",
                 CONFIG_METER_IDLE_DIM_SECONDS);
    }
}

static void pixel_shift_cb(lv_timer_t *timer)
{
    for (lv_indev_t *input = lv_indev_get_next(NULL); input; input = lv_indev_get_next(input)) {
        if (lv_indev_get_state(input) == LV_INDEV_STATE_PRESSED) return;
    }
    static const int8_t offsets[][2] = {{-3, -3}, {3, -3}, {3, 3}, {-3, 3}};
    static unsigned step;
    lv_obj_t *layer = lv_timer_get_user_data(timer);
    lv_obj_set_pos(layer, offsets[step][0], offsets[step][1]);
    step = (step + 1) % (sizeof(offsets) / sizeof(offsets[0]));
}

static void motion_timer_cb(lv_timer_t *timer)
{
    (void)timer;
    apply_pending_motion_activity();
}

static void apply_primary_level(quota_level_t level)
{
    if (s_applied_primary_level == (int)level) {
        return;
    }

    lv_color_t accent = quota_color(level);
    lv_color_t value_color = quota_value_color(level);
    lv_obj_set_style_text_color(s_ui.remaining,
                                level == QUOTA_LEVEL_UNKNOWN ? value_color
                                                             : lv_color_hex(RING_STOPS[s_single_provider][2]),
                                0);
    lv_obj_set_style_text_color(s_ui.detail_remaining, value_color, 0);
    lv_obj_set_style_bg_color(s_ui.detail_bar, accent, LV_PART_INDICATOR);
    s_applied_primary_level = (int)level;
}

static void apply_extra_level(quota_level_t level)
{
    if (s_applied_extra_level == (int)level) {
        return;
    }

    lv_color_t accent = quota_color(level);
    lv_obj_set_style_text_color(s_ui.extra_remaining, quota_value_color(level), 0);
    lv_obj_set_style_bg_color(s_ui.extra_bar, accent, LV_PART_INDICATOR);
    s_applied_extra_level = (int)level;
}

static void clear_quota_presentation(void)
{
    s_primary_level = QUOTA_LEVEL_UNKNOWN;
    s_extra_level = QUOTA_LEVEL_UNKNOWN;
    apply_primary_level(s_primary_level);
    apply_extra_level(s_extra_level);

    meter_glow_ring_set_value(&s_ui.single[s_single_provider], 0, false);
    lv_obj_add_flag(s_ui.detail_bar, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_ui.extra_bar, LV_OBJ_FLAG_HIDDEN);

    set_label_text(s_ui.remaining, "--%");
    set_label_text(s_ui.detail_remaining, "--%");
    set_label_text(s_ui.detail_used, "-- used");
    set_label_text(s_ui.window, "CODEX LIMIT");
    set_label_text(s_ui.detail_window, "CODEX LIMIT");
    set_label_text(s_ui.reset, "Waiting for usage data");
    set_label_text(s_ui.detail_reset, "Resets in --");
    set_label_text(s_ui.plan, "");
    set_label_text(s_ui.extra_name, "MODEL LIMIT");
    set_label_text(s_ui.extra_remaining, "--%");
    set_label_text(s_ui.extra_used, "-- used");
    set_label_text(s_ui.extra_reset, "No data");
}

static void layout_header(bool show_status)
{
    bool hide_battery = s_applied_battery_state == METER_BATTERY_DISPLAY_EXTERNAL_POWER;
    int reduction = !show_status ? METER_HEADER_WIDTH - METER_HEADER_SEPARATOR_X : hide_battery ? METER_HEADER_SEPARATOR_X : 0;
    lv_obj_set_flag(s_ui.header, LV_OBJ_FLAG_HIDDEN, !show_status && hide_battery);
    lv_obj_set_flag(s_ui.header_battery, LV_OBJ_FLAG_HIDDEN, hide_battery);
    lv_obj_set_flag(s_ui.header_separator, LV_OBJ_FLAG_HIDDEN, hide_battery || !show_status);
    lv_obj_set_flag(s_ui.header_status_dot, LV_OBJ_FLAG_HIDDEN, !show_status);
    lv_obj_set_flag(s_ui.header_status, LV_OBJ_FLAG_HIDDEN, !show_status);
    lv_obj_set_x(s_ui.header, METER_HEADER_X + reduction);
    lv_obj_set_width(s_ui.header, METER_HEADER_WIDTH - reduction);
    lv_obj_set_x(s_ui.header_status_dot, METER_HEADER_DOT_X - reduction);
    lv_obj_set_x(s_ui.header_status, METER_HEADER_STATUS_X - reduction);
}

static void apply_link_state(meter_link_state_t state)
{
    if (s_applied_link_state == (int)state) {
        return;
    }

    const char *text = "SYNCING";
    lv_color_t color = lv_color_hex(COLOR_BLUE);

    if (state == METER_LINK_SETUP) {
        text = "SETUP";
    } else if (state == METER_LINK_DISCOVERING) {
        text = "FINDING";
    } else if (state == METER_LINK_LIVE) {
        text = "LIVE";
        color = lv_color_hex(COLOR_HEALTHY);
    } else if (state == METER_LINK_STALE) {
        text = "CACHED";
        color = lv_color_hex(COLOR_ATTENTION);
    } else if (state == METER_LINK_OFFLINE) {
        text = "OFFLINE";
        color = lv_color_hex(COLOR_SECONDARY_TEXT);
    } else if (state == METER_LINK_AUTH_REQUIRED) {
        text = "PAIRING";
        color = lv_color_hex(COLOR_ATTENTION);
    }

    set_label_text(s_ui.link_state, text);
    lv_obj_set_style_bg_color(s_ui.header_status_dot, color, 0);
    lv_obj_set_style_text_color(s_ui.header_status, color, 0);
    lv_obj_set_style_bg_color(s_ui.link_dot, color, 0);
    lv_obj_set_style_text_color(s_ui.link_state, color, 0);

    s_applied_link_state = (int)state;
}

static const char *battery_symbol(meter_battery_icon_t icon)
{
    switch (icon) {
    case METER_BATTERY_ICON_QUARTER:
        return LV_SYMBOL_BATTERY_1;
    case METER_BATTERY_ICON_HALF:
        return LV_SYMBOL_BATTERY_2;
    case METER_BATTERY_ICON_THREE_QUARTERS:
        return LV_SYMBOL_BATTERY_3;
    case METER_BATTERY_ICON_FULL:
        return LV_SYMBOL_BATTERY_FULL;
    case METER_BATTERY_ICON_EMPTY:
    default:
        return LV_SYMBOL_BATTERY_EMPTY;
    }
}

static void apply_battery_state(const meter_battery_snapshot_t *battery)
{
    const meter_battery_policy_config_t config = {
        .critical_percent = CONFIG_METER_BATTERY_CRITICAL_PERCENT,
        .low_percent = CONFIG_METER_BATTERY_LOW_PERCENT,
        .stale_after_ms =
            (uint32_t)CONFIG_METER_BATTERY_POLL_SECONDS * 6U * 1000U,
    };
    const meter_battery_presentation_t presentation =
        meter_battery_policy_present(
            battery,
            (uint32_t)(esp_timer_get_time() / 1000ULL),
            &config);

    char text[24];
    if (presentation.state == METER_BATTERY_DISPLAY_EXTERNAL_POWER) {
        text[0] = '\0';
    } else if (presentation.state == METER_BATTERY_DISPLAY_UNKNOWN) {
        snprintf(text, sizeof(text), "--%%");
    } else if (presentation.state == METER_BATTERY_DISPLAY_CHARGING) {
        snprintf(text, sizeof(text), "%s %d%%", LV_SYMBOL_CHARGE,
                 presentation.percent);
    } else {
        snprintf(text, sizeof(text), "%s %d%%",
                 battery_symbol(presentation.icon), presentation.percent);
    }
    set_label_text(s_ui.header_battery, text);

    if (s_applied_battery_state == (int)presentation.state) {
        return;
    }


    lv_color_t color = lv_color_hex(COLOR_SECONDARY_TEXT);
    if (presentation.state == METER_BATTERY_DISPLAY_UNKNOWN) {
        color = lv_color_hex(COLOR_TERTIARY_TEXT);
    } else if (presentation.state == METER_BATTERY_DISPLAY_CHARGING ||
               presentation.state == METER_BATTERY_DISPLAY_FULL) {
        color = lv_color_hex(COLOR_HEALTHY);
    } else if (presentation.state == METER_BATTERY_DISPLAY_LOW) {
        color = lv_color_hex(COLOR_ATTENTION);
    } else if (presentation.state == METER_BATTERY_DISPLAY_CRITICAL) {
        color = lv_color_hex(COLOR_CRITICAL);
    }
    lv_obj_set_style_text_color(s_ui.header_battery, color, 0);
    s_applied_battery_state = (int)presentation.state;
}

static void create_header(lv_obj_t *screen)
{
    s_ui.header = lv_obj_create(screen);
    lv_obj_set_pos(s_ui.header, METER_HEADER_X, METER_HEADER_Y);
    lv_obj_set_size(s_ui.header, METER_HEADER_WIDTH, METER_HEADER_HEIGHT);
    lv_obj_set_style_radius(s_ui.header, METER_HEADER_HEIGHT / 2, 0);
    lv_obj_set_style_bg_color(s_ui.header, lv_color_hex(COLOR_CARD), 0);
    lv_obj_set_style_bg_opa(s_ui.header, 180, 0);
    lv_obj_set_style_border_width(s_ui.header, METER_HEADER_BORDER_WIDTH, 0);
    lv_obj_set_style_border_color(s_ui.header, lv_color_hex(COLOR_TRACK), 0);
    lv_obj_set_style_border_opa(s_ui.header, 150, 0);
    lv_obj_set_style_pad_all(s_ui.header, 0, 0);
    lv_obj_remove_flag(s_ui.header, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_remove_flag(s_ui.header, LV_OBJ_FLAG_CLICKABLE);

    s_ui.header_battery = make_label(s_ui.header, "--%", &lv_font_montserrat_16,
                                     lv_color_hex(COLOR_TERTIARY_TEXT));
    lv_obj_set_width(s_ui.header_battery, METER_HEADER_BATTERY_WIDTH);
    lv_obj_set_style_text_align(s_ui.header_battery, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(s_ui.header_battery, METER_HEADER_BATTERY_X, 8);

    s_ui.header_separator = lv_obj_create(s_ui.header);
    lv_obj_set_pos(s_ui.header_separator, METER_HEADER_SEPARATOR_X, 10);
    lv_obj_set_size(s_ui.header_separator, 1, 16);
    lv_obj_set_style_bg_color(s_ui.header_separator, lv_color_hex(COLOR_TRACK), 0);
    lv_obj_set_style_bg_opa(s_ui.header_separator, 180, 0);
    lv_obj_set_style_border_width(s_ui.header_separator, 0, 0);
    lv_obj_set_style_pad_all(s_ui.header_separator, 0, 0);
    lv_obj_remove_flag(s_ui.header_separator, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_remove_flag(s_ui.header_separator, LV_OBJ_FLAG_CLICKABLE);

    s_ui.header_status_dot = lv_obj_create(s_ui.header);
    lv_obj_set_pos(s_ui.header_status_dot, METER_HEADER_DOT_X, 13);
    lv_obj_set_size(s_ui.header_status_dot, 8, 8);
    lv_obj_set_style_radius(s_ui.header_status_dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_ui.header_status_dot, lv_color_hex(COLOR_BLUE), 0);
    lv_obj_set_style_bg_opa(s_ui.header_status_dot, LV_OPA_COVER, 0);
    lv_obj_set_style_opa(s_ui.header_status_dot, LV_OPA_COVER, LV_PART_MAIN);
    lv_obj_set_style_border_width(s_ui.header_status_dot, 0, 0);
    lv_obj_set_style_pad_all(s_ui.header_status_dot, 0, 0);
    lv_obj_remove_flag(s_ui.header_status_dot, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_remove_flag(s_ui.header_status_dot, LV_OBJ_FLAG_CLICKABLE);

    s_ui.header_status = make_label(s_ui.header, "SYNCING", &lv_font_montserrat_14,
                                    lv_color_hex(COLOR_BLUE));
    lv_obj_set_width(s_ui.header_status, METER_HEADER_STATUS_WIDTH);
    lv_obj_set_style_text_align(s_ui.header_status, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(s_ui.header_status, METER_HEADER_STATUS_X, 9);
}

static void create_overview_page(lv_obj_t *screen)
{
    s_ui.overview_page = make_page(screen);
    lv_obj_add_event_cb(s_ui.overview_page, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(s_ui.overview_page, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(s_ui.overview_page, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(s_ui.overview_page, page_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_add_event_cb(s_ui.overview_page, page_event_cb, LV_EVENT_LONG_PRESSED, NULL);

    s_ui.provider_title = make_label(s_ui.overview_page, "Codex", &lv_font_montserrat_24,
                                 lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_pos(s_ui.provider_title, 30, 23);

    s_ui.plan = make_label(s_ui.overview_page, "", &lv_font_montserrat_12,
                            lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.plan, 112, 32);
    lv_obj_set_width(s_ui.plan, 122);
    lv_label_set_long_mode(s_ui.plan, LV_LABEL_LONG_DOT);

    lv_obj_add_flag(s_ui.provider_title, LV_OBJ_FLAG_HIDDEN);
    lv_obj_add_flag(s_ui.plan, LV_OBJ_FLAG_HIDDEN);

    /* One full-screen ring per provider; only the selected provider's ring is shown. */
    for (int i = 0; i < 2; i++) {
        meter_glow_ring_create(&s_ui.single[i], s_ui.overview_page, 240, 240, 196, 52, RING_STOPS[i]);
        meter_glow_ring_set_hidden(&s_ui.single[i], i != RING_CODEX);
    }

    s_ui.single_name = make_label(s_ui.overview_page, "CODEX", &lv_font_montserrat_18,
                                  lv_color_hex(RING_STOPS[RING_CODEX][2]));
    lv_obj_set_style_text_letter_space(s_ui.single_name, 3, 0);
    lv_obj_set_width(s_ui.single_name, 300);
    lv_obj_set_style_text_align(s_ui.single_name, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(s_ui.single_name, 90, 152);

    s_ui.remaining = make_label(s_ui.overview_page, "--%", &meter_font_digits_84,
                                lv_color_hex(COLOR_TERTIARY_TEXT));
    lv_obj_set_width(s_ui.remaining, 300);
    lv_obj_set_style_text_align(s_ui.remaining, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(s_ui.remaining, 90, 196);

    s_ui.window = make_label(s_ui.overview_page, "CODEX LIMIT", &lv_font_montserrat_16,
                             lv_color_hex(RING_DIM[RING_CODEX]));
    lv_obj_set_style_text_letter_space(s_ui.window, 2, 0);
    lv_obj_set_width(s_ui.window, 300);
    lv_obj_set_style_text_align(s_ui.window, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(s_ui.window, 90, 284);

    s_ui.reset = make_label(s_ui.overview_page, "Waiting for usage data",
                            &lv_font_montserrat_18, lv_color_hex(RING_DIM[RING_CODEX]));
    lv_obj_set_width(s_ui.reset, 300);
    lv_label_set_long_mode(s_ui.reset, LV_LABEL_LONG_DOT);
    lv_obj_set_style_text_align(s_ui.reset, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(s_ui.reset, 90, 312);

    s_ui.sync = make_label(s_ui.overview_page, "Connecting to host",
                           &lv_font_montserrat_16, lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_width(s_ui.sync, 290);
    lv_label_set_long_mode(s_ui.sync, LV_LABEL_LONG_WRAP);
    lv_obj_set_style_text_align(s_ui.sync, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(s_ui.sync, 95, 340);

    s_ui.dual = make_page(s_ui.overview_page);
    lv_obj_set_pos(s_ui.dual, 0, 0);
    lv_obj_set_size(s_ui.dual, 480, 480);
    lv_obj_remove_flag(s_ui.dual, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_flag(s_ui.dual, LV_OBJ_FLAG_EVENT_BUBBLE);
    lv_obj_set_style_bg_color(s_ui.dual, lv_color_black(), 0);
    lv_obj_set_style_bg_opa(s_ui.dual, LV_OPA_COVER, 0);
    lv_obj_set_flag(s_ui.dual, LV_OBJ_FLAG_HIDDEN, true);
    /* C2: Codex outside, Claude inside; one column each, split by a thin line. */
    for (int i = 0; i < 2; i++) {
        const lv_color_t bright = lv_color_hex(RING_STOPS[i][2]);
        const int32_t column = i ? 306 : 174;
        meter_glow_ring_create(&s_ui.dual_ring[i], s_ui.dual, 240, 240, i ? 154 : 204, 40, RING_STOPS[i]);

        s_ui.dual_name[i] = make_label(s_ui.dual, i ? "CLAUDE" : "CODEX", &lv_font_montserrat_14, bright);
        lv_obj_set_style_text_letter_space(s_ui.dual_name[i], 2, 0);
        s_ui.dual_value[i] = make_label(s_ui.dual, "--%", &lv_font_montserrat_48, bright);
        s_ui.dual_meta[i] = make_label(s_ui.dual, "", &lv_font_montserrat_18, lv_color_hex(RING_DIM[i]));
        const int32_t tops[3] = {180, 200, 262};
        lv_obj_t *labels[3] = {s_ui.dual_name[i], s_ui.dual_value[i], s_ui.dual_meta[i]};
        for (int row = 0; row < 3; row++) {
            lv_obj_set_width(labels[row], 132);
            lv_obj_set_style_text_align(labels[row], LV_TEXT_ALIGN_CENTER, 0);
            lv_label_set_long_mode(labels[row], LV_LABEL_LONG_DOT);
            lv_obj_set_pos(labels[row], column - 66, tops[row]);
        }
    }
    lv_obj_t *divider = lv_obj_create(s_ui.dual);
    lv_obj_set_pos(divider, 239, 186);
    lv_obj_set_size(divider, 2, 104);
    lv_obj_set_style_radius(divider, 1, 0);
    lv_obj_set_style_bg_color(divider, lv_color_hex(COLOR_TRACK), 0);
    lv_obj_set_style_bg_opa(divider, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(divider, 0, 0);
    lv_obj_remove_flag(divider, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_remove_flag(divider, LV_OBJ_FLAG_SCROLLABLE);
}

/* Shows the ring, name and colours of the provider the single-ring layout represents. */
static void show_single_provider(int provider)
{
    if (provider == s_single_provider) return;
    meter_glow_ring_set_value(&s_ui.single[s_single_provider], 0, false);
    meter_glow_ring_set_hidden(&s_ui.single[s_single_provider], true);
    meter_glow_ring_set_hidden(&s_ui.single[provider], false);
    s_single_provider = provider;
    set_label_text(s_ui.single_name, provider == RING_CLAUDE ? "CLAUDE" : "CODEX");
    lv_obj_set_style_text_color(s_ui.single_name, lv_color_hex(RING_STOPS[provider][2]), 0);
    lv_obj_set_style_text_color(s_ui.window, lv_color_hex(RING_DIM[provider]), 0);
    lv_obj_set_style_text_color(s_ui.reset, lv_color_hex(RING_DIM[provider]), 0);
    s_applied_primary_level = -2; /* recolour the percentage on the next apply */
    apply_primary_level(s_primary_level);
}

#include "meter_widget_view.h"

static lv_obj_t *gh_line(lv_obj_t *parent, int y, const lv_font_t *font, uint32_t color)
{
    lv_obj_t *label = make_label(parent, "", font, lv_color_hex(color));
    lv_obj_set_width(label, 390);
    lv_label_set_long_mode(label, LV_LABEL_LONG_DOT);
    lv_obj_set_height(label, font->line_height + 2);
    lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(label, LV_ALIGN_TOP_MID, 0, y);
    return label;
}

static void create_github_page(lv_obj_t *screen)
{
    github_page = make_page(screen);
    lv_obj_add_event_cb(github_page, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(github_page, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(github_page, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(github_page, page_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_add_event_cb(github_page, page_event_cb, LV_EVENT_LONG_PRESSED, NULL);
    lv_obj_t *github_icon = lv_image_create(github_page);
    lv_image_set_src(github_icon, &github_mark);
    lv_obj_set_style_image_recolor(github_icon, lv_color_hex(COLOR_PRIMARY_TEXT), 0);
    lv_obj_set_style_image_recolor_opa(github_icon, LV_OPA_COVER, 0);
    lv_obj_set_pos(github_icon, 38, 21);
    lv_obj_set_pos(make_label(github_page, "GitHub", &lv_font_montserrat_24, lv_color_hex(COLOR_PRIMARY_TEXT)), 80, 24);
    gh_user = gh_line(github_page, 76, &lv_font_montserrat_18, COLOR_SECONDARY_TEXT);
    gh_title = make_label(github_page, "", &lv_font_montserrat_24, lv_color_hex(COLOR_PRIMARY_TEXT));
    gh_symbol = lv_image_create(github_page);
    lv_obj_set_style_image_recolor_opa(gh_symbol, LV_OPA_COVER, 0);
    gh_count = gh_line(github_page, 169, &meter_font_digits_84, COLOR_PRIMARY_TEXT);
    gh_caption = gh_line(github_page, 261, &lv_font_montserrat_16, COLOR_SECONDARY_TEXT);
    lv_obj_t *card = make_card(github_page, 32, 317, 416, 115);
    lv_obj_remove_flag(card, LV_OBJ_FLAG_CLICKABLE);
    gh_accent = make_card(card, 182, 0, 52, 4);
    lv_obj_remove_flag(gh_accent, LV_OBJ_FLAG_CLICKABLE);
    gh_note = gh_line(card, 24, &lv_font_montserrat_14, COLOR_SECONDARY_TEXT);
    gh_repo = gh_line(card, 55, &lv_font_montserrat_24, COLOR_PRIMARY_TEXT);
}

static void create_details_page(lv_obj_t *screen)
{
    s_ui.details_page = make_page(screen);
    lv_obj_add_event_cb(s_ui.details_page, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(s_ui.details_page, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(s_ui.details_page, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(s_ui.details_page, page_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_add_event_cb(s_ui.details_page, page_event_cb, LV_EVENT_LONG_PRESSED, NULL);

    lv_obj_t *title = make_label(s_ui.details_page, "Usage details", &lv_font_montserrat_24,
                                  lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_pos(title, 30, 23);

    s_ui.details_account =
        make_label(s_ui.details_page, "", &lv_font_montserrat_12,
                   lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.details_account, 30, 53);
    lv_obj_set_width(s_ui.details_account, 420);
    lv_label_set_long_mode(s_ui.details_account, LV_LABEL_LONG_SCROLL_CIRCULAR);

    lv_obj_t *main_card = make_card(s_ui.details_page, 28, 77, 424, 93);
    s_ui.detail_window = make_label(main_card, "CODEX LIMIT", &lv_font_montserrat_14,
                                    lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.detail_window, 20, 11);

    s_ui.detail_remaining = make_label(main_card, "--%", &lv_font_montserrat_28,
                                       lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_pos(s_ui.detail_remaining, 20, 33);

    s_ui.detail_used = make_label(main_card, "-- used", &lv_font_montserrat_16,
                                  lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.detail_used, 122, 40);

    s_ui.detail_reset = make_label(main_card, "Resets in --", &lv_font_montserrat_16,
                                   lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_width(s_ui.detail_reset, 182);
    lv_obj_set_style_text_align(s_ui.detail_reset, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(s_ui.detail_reset, 222, 40);

    s_ui.detail_bar = make_bar(main_card, 20, 72, 384);

    lv_obj_t *extra_card = make_card(s_ui.details_page, 28, 182, 424, 93);
    s_ui.extra_name = make_label(extra_card, "ADDITIONAL LIMIT", &lv_font_montserrat_14,
                                 lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.extra_name, 20, 11);
    lv_obj_set_width(s_ui.extra_name, 384);
    lv_label_set_long_mode(s_ui.extra_name, LV_LABEL_LONG_DOT);

    s_ui.extra_remaining = make_label(extra_card, "--%", &lv_font_montserrat_28,
                                      lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_pos(s_ui.extra_remaining, 20, 33);

    s_ui.extra_used = make_label(extra_card, "-- used", &lv_font_montserrat_16,
                                 lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.extra_used, 122, 40);

    s_ui.extra_reset = make_label(extra_card, "No separate model limit",
                                  &lv_font_montserrat_16,
                                  lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_width(s_ui.extra_reset, 182);
    lv_obj_set_style_text_align(s_ui.extra_reset, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(s_ui.extra_reset, 222, 40);

    s_ui.extra_bar = make_bar(extra_card, 20, 72, 384);

    lv_obj_t *link_card = make_card(s_ui.details_page, 28, 287, 424, 94);
    s_ui.transport = make_label(
        link_card, configured_transport_name(), &lv_font_montserrat_18,
        lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_pos(s_ui.transport, 20, 13);

    s_ui.link_dot = lv_obj_create(link_card);
    lv_obj_set_pos(s_ui.link_dot, 319, 20);
    lv_obj_set_size(s_ui.link_dot, 9, 9);
    lv_obj_set_style_radius(s_ui.link_dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(s_ui.link_dot, lv_color_hex(COLOR_BLUE), 0);
    lv_obj_set_style_bg_opa(s_ui.link_dot, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(s_ui.link_dot, 0, 0);
    lv_obj_set_style_pad_all(s_ui.link_dot, 0, 0);
    lv_obj_remove_flag(s_ui.link_dot, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_remove_flag(s_ui.link_dot, LV_OBJ_FLAG_CLICKABLE);

    s_ui.link_state = make_label(link_card, "SYNCING", &lv_font_montserrat_14,
                                 lv_color_hex(COLOR_BLUE));
    lv_obj_set_width(s_ui.link_state, 73);
    lv_obj_set_style_text_align(s_ui.link_state, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(s_ui.link_state, 331, 14);

    s_ui.host_sync = make_label(link_card, "Waiting for host", &lv_font_montserrat_14,
                                lv_color_hex(COLOR_SECONDARY_TEXT));
    lv_obj_set_pos(s_ui.host_sync, 20, 40);

    lv_obj_set_width(s_ui.host_sync, 384);
}

enum { SETTINGS_HOME, SETTINGS_WIFI, SETTINGS_ACCOUNT, SETTINGS_DISPLAY,
       SETTINGS_UPDATE, SETTINGS_SYSTEM, SETTINGS_RESET,
#if CONFIG_METER_WIFI_STANDALONE
       SETTINGS_WIFI_PHONE,
#endif
#if CONFIG_METER_PHONE_SETTINGS
       SETTINGS_PHONE,
#endif
       SETTINGS_WIDGETS, SETTINGS_OTA_CONFIRM, SETTINGS_CLOSE, SETTINGS_SETUP,
       SETTINGS_THEME, SETTINGS_LAYOUT_0, SETTINGS_LAYOUT_1, SETTINGS_LAYOUT_2, SETTINGS_LAYOUT_3,
       SETTINGS_RESET_APPLY, SETTINGS_PREVIOUS, SETTINGS_NEXT,
       SETTINGS_DIMMER, SETTINGS_BRIGHTER, SETTINGS_NIGHT, SETTINGS_AUTO_DIM, SETTINGS_OTA_CHECK, SETTINGS_OTA_INSTALL,
       SETTINGS_WIFI_EDIT, SETTINGS_WIFI_NEXT, SETTINGS_WIFI_CONNECT, SETTINGS_WIFI_BACK, SETTINGS_FORGET_PHONES };
static void show_settings(int section);

static void cycle_page(int direction)
{
    bool settings = !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
    if (settings && settings_section != SETTINGS_HOME) return;
    unsigned count = strlen(page_layout) + 1;
    unsigned index = 0;
    uint8_t current = settings ? 2 : s_active_page;
    while (index < count && meter_order_page(page_layout, index) != current) ++index;
    index = (index + count + direction) % count;
    uint8_t next = meter_order_page(page_layout, index);
    if (next == 2) show_settings(SETTINGS_HOME);
    else {
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(next);
    }
}

static lv_obj_t *settings_text(const char *text, int y);
#if CONFIG_METER_PHONE_SETTINGS
static lv_obj_t *phone_qr, *phone_message, *phone_code;
static lv_timer_t *phone_timer;
static bool phone_qr_ready;
static void leave_phone(void)
{
    if (!phone_timer) return;
    lv_timer_delete(phone_timer);
    phone_timer = NULL;
    meter_phone_cancel();
}
static void refresh_phone(lv_timer_t *timer)
{
    (void)timer;
    char url[160] = {0}, code[5] = {0}, message[96] = {0};
    meter_phone_status(url, code, message);
    url[159] = code[4] = message[95] = '\0';
    set_label_text(phone_message, message);
    set_label_text_fmt(phone_code, "%s%s", *code ? "PIN: " : "", code);
    // One grant per visit; do not re-encode its bitmap every half second.
    if (!*url) phone_qr_ready = false;
    else if (!phone_qr_ready) phone_qr_ready = lv_qrcode_update(phone_qr, url, strlen(url)) == LV_RESULT_OK;
    lv_obj_set_flag(lv_obj_get_parent(phone_qr), LV_OBJ_FLAG_HIDDEN, !phone_qr_ready);
}
#endif
#if CONFIG_METER_WIFI_STANDALONE
static void show_wifi_entry(bool password);
static char wifi_name[33], wifi_password[64];
static lv_obj_t *wifi_status, *wifi_input_label, *wifi_input_error, *wifi_edit, *wifi_phone;
static lv_obj_t *wifi_phone_info, *wifi_phone_action;
static char wifi_phone_instructions[384];
static bool wifi_phone_running;
static bool wifi_password_field;
static unsigned wifi_keys_page;

static void refresh_wifi_status(void)
{
    if (!wifi_status || lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) return;
    bool enabled;
    set_label_text(wifi_status, meter_wifi_setup_status(&enabled));
    if (enabled) {
        lv_obj_remove_flag(wifi_edit, LV_OBJ_FLAG_HIDDEN);
        lv_obj_remove_flag(wifi_phone, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_add_flag(wifi_edit, LV_OBJ_FLAG_HIDDEN);
        lv_obj_add_flag(wifi_phone, LV_OBJ_FLAG_HIDDEN);
    }
}

static void refresh_wifi_phone(void)
{
    if (!wifi_phone_running) return;
    char text[sizeof(wifi_phone_instructions)] = {0};
    wifi_phone_running = meter_wifi_phone_info(text, sizeof(text));
    if (!wifi_phone_running) {
        mbedtls_platform_zeroize(wifi_phone_instructions, sizeof(wifi_phone_instructions));
        lv_label_set_text_static(wifi_phone_info, "The setup hotspot is off.\nCheck Wi-Fi status or try again.");
        lv_label_set_text_static(wifi_phone_action, "Close");
    } else if (strcmp(text, wifi_phone_instructions) != 0) {
        memcpy(wifi_phone_instructions, text, sizeof(text));
        // Use owned text so LVGL does not keep a separate copy of the passphrase.
        lv_label_set_text_static(wifi_phone_info, wifi_phone_instructions);
    }
    mbedtls_platform_zeroize(text, sizeof(text));
}

static void leave_wifi_phone(void)
{
    if (!wifi_phone_running) return;
    meter_wifi_phone_cancel();
    wifi_phone_running = false;
    lv_label_set_text_static(wifi_phone_info, "");
    mbedtls_platform_zeroize(wifi_phone_instructions, sizeof(wifi_phone_instructions));
}
#endif

#if CONFIG_METER_OTA_ENABLED
static lv_obj_t *ota_status_label, *ota_install_button;
static lv_timer_t *ota_timer;
static lv_obj_t *ota_arc, *ota_value, *ota_phase, *ota_size, *ota_rate, *ota_version;

static lv_obj_t *ota_line(lv_obj_t *parent, int y, const lv_font_t *font, uint32_t color)
{
    lv_obj_t *label = make_label(parent, "", font, lv_color_hex(color));
    lv_obj_align(label, LV_ALIGN_TOP_MID, 0, y);
    return label;
}

static void paint_transfer(meter_ota_progress_t p)
{
    const bool writing = p.phase == METER_OTA_WRITING;
    const bool connecting = p.phase == METER_OTA_CONNECTING;
    const bool restarting = p.phase == METER_OTA_RESTARTING;
    const unsigned percent = p.total ? (unsigned)((uint64_t)p.written * 100 / p.total) : 0;
    lv_arc_set_value(ota_arc, percent);
    if (restarting) lv_obj_set_style_arc_color(ota_arc, lv_color_hex(0x61E5AE), LV_PART_INDICATOR);
    set_label_text_fmt(ota_version, "%s%s", strlen(p.version) > 10 ? "" : "Firmware ", p.version);
    set_label_text_fmt(ota_value, "%u%%", percent);
    set_label_text(ota_phase, connecting ? "Connecting..." : writing ? "Downloading & installing" :
                   restarting ? "Restarting..." : "Verifying firmware...");
    // Decimal MB, rounded for display only. Percentage uses exact committed bytes.
    unsigned done = (p.written + 5000) / 10000, total = (p.total + 5000) / 10000;
    if (p.total) set_label_text_fmt(ota_size, "%u.%02u / %u.%02u MB", done / 100, done % 100, total / 100, total % 100);
    else set_label_text(ota_size, "Preparing...");
    if (writing && p.bytes_per_sec && p.written < p.total) {
        unsigned rate = p.bytes_per_sec;
        unsigned seconds = 1 + (p.total - p.written - 1) / rate;
        char speed[32];
        if (rate < 1000) snprintf(speed, sizeof(speed), "%u B/s", rate);
        else snprintf(speed, sizeof(speed), "%u kB/s", rate / 1000);
        if (seconds >= 60) set_label_text_fmt(ota_rate, "%s   /   ~%u min left", speed, 1 + (seconds - 1) / 60);
        else set_label_text_fmt(ota_rate, "%s   /   ~%u s left", speed, seconds);
    } else {
        set_label_text(ota_rate, writing ? "Estimating time left..." : restarting ? "Firmware verified" : "Keep power connected");
    }
}

static void transfer_tick(lv_timer_t *timer)
{
    (void)timer;
    meter_ota_progress_t p = meter_ota_progress();
    if (p.phase == METER_OTA_NONE) show_settings(SETTINGS_UPDATE); // Restore retry controls on failure.
    else paint_transfer(p);
}

static void create_transfer(meter_ota_progress_t p)
{
    // One untextured arc, not the memory-intensive gradient quota rings.
    ota_arc = lv_arc_create(settings_page);
    lv_obj_set_size(ota_arc, 270, 270);
    lv_obj_align(ota_arc, LV_ALIGN_TOP_MID, 0, 68);
    lv_obj_remove_flag(ota_arc, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_remove_style(ota_arc, NULL, LV_PART_KNOB);
    lv_obj_set_style_pad_all(ota_arc, 0, 0);
    lv_arc_set_bg_angles(ota_arc, 0, 360);
    lv_arc_set_rotation(ota_arc, 270);
    lv_arc_set_range(ota_arc, 0, 100);
    lv_obj_set_style_arc_width(ota_arc, 15, LV_PART_MAIN);
    lv_obj_set_style_arc_width(ota_arc, 15, LV_PART_INDICATOR);
    lv_obj_set_style_arc_color(ota_arc, lv_color_hex(COLOR_TRACK), LV_PART_MAIN);
    lv_obj_set_style_arc_color(ota_arc, lv_color_hex(0x68C8FF), LV_PART_INDICATOR);
    lv_obj_set_style_arc_rounded(ota_arc, true, LV_PART_INDICATOR);
    ota_version = ota_line(settings_page, 130, &lv_font_montserrat_18, COLOR_SECONDARY_TEXT);
    ota_value = ota_line(settings_page, 171, &lv_font_montserrat_48, COLOR_PRIMARY_TEXT);
    ota_size = ota_line(settings_page, 247, &lv_font_montserrat_20, COLOR_SECONDARY_TEXT);
    ota_phase = ota_line(settings_page, 364, &lv_font_montserrat_24, COLOR_PRIMARY_TEXT);
    ota_rate = ota_line(settings_page, 410, &lv_font_montserrat_20, 0x61E5AE);
    paint_transfer(p);
    ota_timer = lv_timer_create(transfer_tick, 150, NULL);
}

static void show_update_success(void)
{
    lv_obj_t *toast = make_card(theme_root, 40, 184, 400, 112);
    set_label_text(ota_line(toast, 21, &lv_font_montserrat_28, 0x61E5AE), LV_SYMBOL_OK "  Update successful");
    set_label_text_fmt(ota_line(toast, 65, &lv_font_montserrat_20, COLOR_PRIMARY_TEXT), "Firmware %s", firmware_version);
    lv_obj_delete_delayed(toast, 4500);
}

static void refresh_ota_controls(void)
{
    if (!ota_status_label || lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) return;
    bool can_install;
    set_label_text(ota_status_label, meter_ota_status(&can_install));
    if (can_install) lv_obj_remove_flag(ota_install_button, LV_OBJ_FLAG_HIDDEN);
    else lv_obj_add_flag(ota_install_button, LV_OBJ_FLAG_HIDDEN);
}
#endif

static void show_brightness(void)
{
    if (night_mode) {
        set_label_text_fmt(settings_value, "Screen: %d%% (Night)\nNormal brightness: %u%%",
                           meter_ui_initial_brightness(), (unsigned)active_brightness);
    } else {
        set_label_text_fmt(settings_value, "Screen: %d%%  |  Night mode: Off", meter_ui_initial_brightness());
    }
}

static meter_display_preferences_t preferences(uint8_t level, bool night, bool dim, const char *order, bool light)
{
    meter_display_preferences_t prefs = {.brightness=level, .night=night, .auto_dim=dim, .light=light};
    strcpy(prefs.order, order);
    return prefs;
}

static bool set_preferences(uint8_t level, bool night, bool dim)
{
    meter_display_preferences_t old = preferences(active_brightness, night_mode, auto_dim, page_layout, light_mode);
    meter_display_preferences_t prefs = preferences(level, night, dim, page_layout, light_mode);
    active_brightness = level;
    night_mode = night;
    auto_dim = dim;
    if (apply_brightness_action(METER_ACTIVITY_WAKE) && (!save_display || save_display(prefs))) return true;
    active_brightness = old.brightness;
    night_mode = old.night;
    auto_dim = old.auto_dim;
    (void)apply_brightness_action(METER_ACTIVITY_WAKE);
    return false;
}

static char key_map[4] = METER_KEY_DEFAULT;
static bool (*save_key_map)(const char *);
static meter_key_sequence_t key_sequence;
static lv_obj_t *locator, *key_arrow;
static lv_timer_t *locator_timer;
static unsigned key_rotation;

/* Animate page objects only: header and activity policy remain untouched. */
static lv_obj_t *carousel_object;
static uint8_t carousel_next;

static lv_obj_t *carousel_page(void)
{
    if (s_active_page == 0) return s_ui.overview_page;
    if (s_active_page == 1) return s_ui.details_page;
    return s_active_page < 6 ? github_page : widget_page;
}

static void carousel_x(void *object, int32_t x) { lv_obj_set_x(object, x); }

static void carousel_cancel(void)
{
    if (!carousel_object) return;
    lv_anim_delete(carousel_object, carousel_x);
    lv_obj_set_x(carousel_object, 0);
    carousel_object = NULL;
}

static void carousel_arrived(lv_anim_t *animation)
{
    (void)animation;
    carousel_object = NULL;
    carousel_since = monotonic_ms();
}

static void carousel_slide(int from, int to, lv_anim_completed_cb_t done)
{
    lv_anim_t animation;
    lv_anim_init(&animation);
    lv_anim_set_var(&animation, carousel_object);
    lv_anim_set_exec_cb(&animation, carousel_x);
    lv_anim_set_values(&animation, from, to);
    lv_anim_set_duration(&animation, 220);
    lv_anim_set_path_cb(&animation, lv_anim_path_ease_in_out);
    lv_anim_set_completed_cb(&animation, done);
    if (!lv_anim_start(&animation)) {
        lv_obj_set_x(carousel_object, to);
        done(&animation);
    }
}

static void carousel_departed(lv_anim_t *animation)
{
    (void)animation;
    lv_obj_set_x(carousel_object, 0);
    carousel_object = NULL;
    set_active_page(carousel_next);
    carousel_object = carousel_page();
    lv_obj_set_x(carousel_object, 480);
    carousel_slide(480, 0, carousel_arrived);
}

static void automation_tick(lv_timer_t *timer)
{
    (void)timer;
    /* Schedule transitions never commit WAKE or change the idle deadline. */
    int brightness = meter_automation_brightness(automation, time(NULL), active_brightness,
        night_mode, meter_activity_policy_is_dimmed(&s_activity_policy), CONFIG_METER_IDLE_BRIGHTNESS);
    brightness = offline_brightness(brightness);
    if (brightness != applied_brightness && bsp_display_brightness_set(brightness) == ESP_OK)
        applied_brightness = brightness;
    if (!automation.seconds) return;
    bool paused = reset_restarting || reset_boot_error || locator || s_press_tracked ||
        !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN) ||
        (s_ui.onboarding && !lv_obj_has_flag(s_ui.onboarding, LV_OBJ_FLAG_HIDDEN));
#if CONFIG_METER_OTA_ENABLED
    paused = paused || meter_ota_progress().phase != METER_OTA_NONE;
#endif
    for (lv_indev_t *input = lv_indev_get_next(NULL); input; input = lv_indev_get_next(input))
        paused = paused || lv_indev_get_state(input) == LV_INDEV_STATE_PRESSED;
    if (paused) carousel_cancel();
    if (!meter_automation_due(automation.seconds, monotonic_ms(), &carousel_since,
                              paused || carousel_object != NULL)) return;
    unsigned count = (unsigned)strlen(page_layout), index = 0;
    if (count < 2) return;
    while (index < count && meter_order_page(page_layout, index) != s_active_page) ++index;
    carousel_next = meter_order_page(page_layout, (index + 1) % count);
    carousel_object = carousel_page();
    carousel_slide(0, -480, carousel_departed);
}

void meter_ui_configure_key(const char *map, bool (*save)(const char *))
{
    memcpy(key_map, meter_key_valid(map) ? map : METER_KEY_DEFAULT, sizeof(key_map));
    save_key_map = save;
}

void meter_ui_key_rotation(unsigned rotation)
{
    // Panel zero: USB-C right, speaker up. +/KEY is the upper left button,
    // 10 mm above centre (123 px). Anchor to the case, not the touch axes.
    static const char *const arrows[] = {LV_SYMBOL_LEFT, LV_SYMBOL_DOWN, LV_SYMBOL_RIGHT, LV_SYMBOL_UP};
    if (rotation > 3) return;
    key_rotation = rotation;
    if (!key_arrow) return;
    const unsigned panel = meter_panel_rotation((meter_rotation_t)rotation);
    set_label_text(key_arrow, arrows[panel]);
    int x = -198, y = -123;
    for (unsigned i = 0; i < panel; ++i) {
        int previous_x = x;
        x = y;
        y = -previous_x;
    }
    lv_obj_align(key_arrow, LV_ALIGN_CENTER, x, y);
}

static void close_locator(lv_timer_t *timer)
{
    (void)timer;
    if (locator_timer) lv_timer_delete(locator_timer);
    locator_timer = NULL;
    if (locator) lv_obj_delete(locator);
    locator = key_arrow = NULL;
}

#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18
static void locator_tap(lv_event_t *event)
{
    (void)event;
    close_locator(NULL);
}

static bool identify_key(void)
{
    if (settings_section == SETTINGS_RESET || settings_section == SETTINGS_OTA_CONFIRM) {
        if (!lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) return false;
    }
    key_sequence.waiting = false;
    (void)meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
    (void)apply_brightness_action(METER_ACTIVITY_WAKE);
    if (locator_timer) { lv_timer_reset(locator_timer); return true; }
    locator_timer = lv_timer_create(close_locator, 10000, NULL);
    if (!locator_timer) return false;
    locator = lv_obj_create(lv_layer_top());
    lv_obj_remove_style_all(locator);
    lv_obj_set_size(locator, 480, 480);
    lv_obj_remove_flag(locator, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(locator, lv_color_hex(0x081C19), 0);
    lv_obj_set_style_bg_opa(locator, LV_OPA_COVER, 0);
    lv_obj_add_event_cb(locator, locator_tap, LV_EVENT_CLICKED, NULL);
    const lv_color_t mint = lv_color_hex(0x86F4BE);
    key_arrow = make_label(locator, "", &lv_font_montserrat_48, mint);
    meter_ui_key_rotation(key_rotation);
    lv_obj_align(make_label(locator, "ACTION BUTTON", &lv_font_montserrat_20, mint), LV_ALIGN_CENTER, 0, -72);
    lv_obj_center(make_label(locator, "GPIO18", &lv_font_montserrat_48, lv_color_white()));
    lv_obj_align(make_label(locator, "+/KEY  (Key 3)", &lv_font_montserrat_24, mint), LV_ALIGN_CENTER, 0, 58);
    lv_obj_align(make_label(locator, "Tap to close", &lv_font_montserrat_20, lv_color_white()), LV_ALIGN_CENTER, 0, 132);
    return true;
}
#endif

static void run_key(char action)
{
    if (reset_restarting || reset_boot_error || locator || action == '0') return;
    bool settings = !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
    if (settings && settings_section != SETTINGS_HOME && settings_section != SETTINGS_ACCOUNT) return;
    if (s_ui.onboarding && !lv_obj_has_flag(s_ui.onboarding, LV_OBJ_FLAG_HIDDEN)) return;
    (void)meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
    (void)apply_brightness_action(METER_ACTIVITY_WAKE);
    switch (action) {
    case 'n': case 'p': if (step_account) step_account(action == 'n' ? 1 : -1); break;
    case 'f': case 'b': cycle_page(action == 'f' ? 1 : -1); break;
    case 'r': case 'u':
        if (!strchr(page_layout, action == 'r' ? 'r' : 'b')) break;
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(action == 'r' ? 0 : 1);
        break;
    case 's': show_settings(SETTINGS_HOME); break;
    case 't': meter_ui_remote_action(light_mode ? "theme-dark" : "theme-light"); break;
    case 'l': set_preferences(active_brightness, !night_mode, auto_dim); break;
    case 'd': set_preferences(active_brightness, night_mode, !auto_dim); break;
    }
}

void meter_ui_key_tick(uint32_t now)
{
    if (meter_key_due(&key_sequence, now)) run_key(key_map[0]);
}

void meter_ui_key_release(bool held, uint32_t now)
{
    carousel_since = monotonic_ms();
    carousel_cancel();
    if (locator) { close_locator(NULL); return; }
    meter_ui_key_tick(now);
    int gesture = meter_key_release(&key_sequence, now, held, key_map[2] != '0');
    if (gesture >= 0) run_key(key_map[gesture]);
}

const char *meter_ui_page_layout(void) { return page_layout; }

int meter_ui_remote_state(char *dst, size_t size, const char *ack, bool ok)
{
    int flags = (CONFIG_METER_IDLE_DIM_SECONDS > 0) | (s_recovery_callback ? 2 : 0) | (request_factory_reset ? 16 : 0);
    flags |= 64 | (light_mode ? 32 : 0); // Theme support and current selection.
    const char *ota = "Not available in this firmware.";
#if CONFIG_METER_OTA_ENABLED
    bool offered;
    ota = meter_ota_status(&offered);
    flags |= 4 | (offered ? 8 : 0);
#endif
    const char *bindings = "";
#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18
    bindings = key_map;
#endif
    return snprintf(dst, size, "%u:%d:%d:%d:%d:%d:%s:%d:%s:%s%s%s", (unsigned)active_brightness,
                    night_mode, auto_dim, flags, account_index, account_total, ack, ok, ota,
                    page_layout, *bindings ? ":" : "", bindings);
}

bool meter_ui_remote_action(const char *action)
{
    if (!action || !settings_page || reset_restarting || reset_boot_error) return false;
#if CONFIG_METER_OTA_ENABLED
    // Do not replace the progress view with a setup or reset confirmation during flash writes.
    if ((!strcmp(action, "reset") || !strcmp(action, "wifi")) && meter_ota_progress().phase != METER_OTA_NONE) return false;
#endif
    carousel_since = monotonic_ms();
    carousel_cancel();
    if (!strncmp(action, "schedule-", 9) || !strncmp(action, "carousel-", 9) || !strncmp(action, "offline-", 8)) {
        automation_load();
        meter_automation_t next;
        if (!meter_automation_parse(action, automation, &next)) return false;
        if (!automation_save(next)) return false;
        automation = next;
        automation_tick(NULL);
        return true;
    }
    if (meter_github_action_valid(action)) {
        if (!*gh.state || (gh_stale && strcmp(action, "gh-off"))) return false;
        ++gh_seq;
        strcpy(gh_action, action);
        forget_github_tiles();
        gh = (meter_github_t){.state="loading"};
        gh_time = lv_tick_get();
        gh_stale = false;
        render_github();
        return true;
    }
#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18
    if (!strcmp(action, "identify-key")) return identify_key();
    if (!strncmp(action, "key-", 4)) {
        const char *map = action + 4;
        if (!meter_key_valid(map)) return false;
        if (!strcmp(key_map, map)) return true;
        if (save_key_map && !save_key_map(map)) return false;
        key_sequence.waiting = false;
        memcpy(key_map, map, sizeof(key_map));
        return true;
    }
#endif
    if (!strcmp(action, "theme-light") || !strcmp(action, "theme-dark")) {
        bool light = !strcmp(action, "theme-light");
        meter_display_preferences_t prefs = preferences(active_brightness, night_mode, auto_dim, page_layout, light);
        if (light == light_mode) return true;
        if (save_display && !save_display(prefs)) return false;
        light_mode = light;
        apply_theme();
        if (settings_section == SETTINGS_DISPLAY && !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN))
            show_settings(SETTINGS_DISPLAY);
        return true;
    }
    if (!strncmp(action, "pages-", 6)) {
        const char *layout = action + 6;
        if (!meter_order_valid(layout)) return false;
        meter_display_preferences_t prefs = preferences(active_brightness, night_mode, auto_dim, layout, light_mode);
        if (save_display && !save_display(prefs)) return false;
        strcpy(page_layout, layout);
        // Keep every open settings section, including the phone session, intact.
        set_active_page(meter_order_page(page_layout, 0));
        if (settings_section == SETTINGS_WIDGETS && !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN))
            show_settings(SETTINGS_WIDGETS);
        return true;
    }
    // Navigate only: the physical buttons still authorize setup, install and erase.
    if (!strcmp(action, "wifi") && s_recovery_callback) { show_settings(SETTINGS_WIFI); return true; }
    if (!strcmp(action, "reset") && request_factory_reset) { show_settings(SETTINGS_RESET); return true; }
#if CONFIG_METER_OTA_ENABLED
    if (!strcmp(action, "check")) { meter_ota_request(false); return true; }
    if (!strcmp(action, "install")) {
        bool offered;
        meter_ota_status(&offered);
        if (offered) show_settings(SETTINGS_OTA_CONFIRM);
        return offered;
    }
#endif
    if (!strcmp(action, "previous") || !strcmp(action, "next"))
        return step_account && step_account(!strcmp(action, "next") ? 1 : -1);
    int level = active_brightness;
    bool night = night_mode, dim = auto_dim;
    if (!strncmp(action, "brightness-", 11)) {
        const char *p = action + 11;
        if (!*p || strlen(p) > 3 || strspn(p, "0123456789") != strlen(p)) return false;
        level = atoi(p);
        if (level < 5 || level > 100) return false;
    } else if (!strcmp(action, "night-0") || !strcmp(action, "night-1")) night = action[6] == '1';
    else if (CONFIG_METER_IDLE_DIM_SECONDS && (!strcmp(action, "dim-0") || !strcmp(action, "dim-1"))) dim = action[4] == '1';
    else return false;
    (void)meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
    if (!set_preferences(level, night, dim)) return false;
    if (settings_section == SETTINGS_DISPLAY && !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) show_settings(SETTINGS_DISPLAY);
    return true;
}

static void settings_click(lv_event_t *event)
{
    const int action = (int)(intptr_t)lv_event_get_user_data(event);
    if (reset_restarting) return;
    if (action == SETTINGS_RESET_APPLY) {
        if (request_factory_reset && request_factory_reset()) {
            reset_restarting = true;
            lv_obj_add_state(lv_event_get_current_target_obj(event), LV_STATE_DISABLED);
            lv_label_set_text(settings_value, "Restarting to reset settings...");
        } else {
            lv_label_set_text(settings_value, "Could not schedule reset. Try again.");
        }
        return;
    }
#if CONFIG_METER_PHONE_SETTINGS
    if (action == SETTINGS_FORGET_PHONES) { meter_phone_forget(); refresh_phone(NULL); return; }
#endif
#if CONFIG_METER_WIFI_STANDALONE
    if (action == SETTINGS_WIFI_EDIT) {
        bool enabled;
        (void)meter_wifi_setup_status(&enabled);
        if (enabled) show_wifi_entry(false);
        return;
    }
    if (action == SETTINGS_WIFI_NEXT) {
        if (*wifi_name) show_wifi_entry(true);
        else set_label_text(wifi_input_error, "Network name required.");
        return;
    }
    if (action == SETTINGS_WIFI_BACK) {
        mbedtls_platform_zeroize(wifi_password, sizeof(wifi_password));
        show_wifi_entry(false);
        return;
    }
    if (action == SETTINGS_WIFI_CONNECT) {
        if (strlen(wifi_password) < 8) set_label_text(wifi_input_error, "Use at least 8 characters.");
        else if (meter_wifi_setup_submit(wifi_name, wifi_password)) show_settings(SETTINGS_WIFI);
        else set_label_text(wifi_input_error, "Wi-Fi setup is busy. Try again.");
        return;
    }
#endif
#if CONFIG_METER_OTA_ENABLED
    if (action == SETTINGS_OTA_CHECK) {
        meter_ota_request(false);
        refresh_ota_controls();
        return;
    }
    if (action == SETTINGS_OTA_INSTALL) {
        meter_ota_request(true);
        show_settings(SETTINGS_UPDATE);
        return;
    }
#endif
    if (action == SETTINGS_CLOSE) {
#if CONFIG_METER_PHONE_SETTINGS
        leave_phone();
#endif
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(meter_order_page(page_layout, 0));
        (void)meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
        return;
    }
    if (action == SETTINGS_SETUP && s_recovery_callback) {
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(meter_order_page(page_layout, 0));
        s_recovery_callback(s_recovery_context);
        return;
    }
    if (action == SETTINGS_PREVIOUS || action == SETTINGS_NEXT) {
        if (step_account) step_account(action == SETTINGS_NEXT ? 1 : -1);
        return;
    }
    if (action == SETTINGS_THEME) {
        if (!meter_ui_remote_action(light_mode ? "theme-dark" : "theme-light"))
            lv_label_set_text(settings_value, "Could not save theme.");
        return;
    }
    if (action >= SETTINGS_LAYOUT_0 && action <= SETTINGS_LAYOUT_3) {
        char command[12];
        snprintf(command, sizeof(command), "pages-%s", meter_classic_layout(action - SETTINGS_LAYOUT_0));
        if (!meter_ui_remote_action(command)) lv_label_set_text(settings_value, "Could not save layout.");
        return;
    }
    if (action >= SETTINGS_DIMMER && action <= SETTINGS_AUTO_DIM) {
        int brightness = active_brightness + (action == SETTINGS_DIMMER ? -10 :
                                               action == SETTINGS_BRIGHTER ? 10 : 0);
        if (!set_preferences(brightness < 5 ? 5 : brightness > 100 ? 100 : brightness,
                             night_mode != (action == SETTINGS_NIGHT), auto_dim != (action == SETTINGS_AUTO_DIM))) {
            lv_label_set_text(settings_value, "Could not save. Previous setting kept.");
            return;
        }
        if (action == SETTINGS_AUTO_DIM) show_settings(SETTINGS_DISPLAY);
        else show_brightness();
        return;
    }
    show_settings(action);
}

static lv_obj_t *settings_button(lv_obj_t *parent, int x, int y, int width, int height,
                            const char *text, int action)
{
    lv_obj_t *button = make_card(parent, x, y, width, height);
    lv_obj_remove_flag(button, LV_OBJ_FLAG_EVENT_BUBBLE);
    lv_obj_add_flag(button, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_style_border_width(button, 1, LV_PART_MAIN);
    lv_obj_set_style_border_color(button, lv_color_hex(0x77777F), LV_PART_MAIN);
    lv_obj_set_style_bg_color(button, lv_color_hex(COLOR_TRACK), LV_STATE_PRESSED);
    lv_obj_center(make_label(button, text, &lv_font_montserrat_24,
                             lv_color_hex(COLOR_PRIMARY_TEXT)));
    lv_obj_add_event_cb(button, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(button, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(button, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(button, page_event_cb, LV_EVENT_CLICKED, (void *)(intptr_t)action);
    return button;
}

#if !CONFIG_METER_WIFI_STANDALONE && !CONFIG_METER_TRANSPORT_BLE
static char onboarding_qr_payload[80];

static void clear_onboarding_qr(void)
{
    if (!s_ui.onboarding_qr) return;
    lv_obj_delete(lv_obj_get_parent(s_ui.onboarding_qr));
    s_ui.onboarding_qr = NULL;
    memset(onboarding_qr_payload, 0, sizeof(onboarding_qr_payload));
}

static void show_onboarding_qr(const usage_snapshot_t *snapshot)
{
    char payload[sizeof(onboarding_qr_payload)];
    // Both fields come from the setup AP and use an alphabet without QR delimiters.
    int size = snprintf(payload, sizeof(payload), "WIFI:T:WPA;S:%s;P:%s;;",
                        snapshot->setup_ssid, snapshot->setup_psk);
    if (size < 0 || (size_t)size >= sizeof(payload) || !snapshot->setup_psk[0]) {
        clear_onboarding_qr();
        return;
    }
    if (s_ui.onboarding_qr && strcmp(payload, onboarding_qr_payload) == 0) return;
    if (!s_ui.onboarding_qr) {
        lv_obj_t *tile = make_card(s_ui.onboarding, 130, 116, 220, 220);
        lv_obj_set_style_bg_color(tile, lv_color_white(), 0);
        s_ui.onboarding_qr = lv_qrcode_create(tile);
        if (!s_ui.onboarding_qr) {
            lv_obj_delete(tile);
            return;
        }
        lv_qrcode_set_size(s_ui.onboarding_qr, 176);
        lv_qrcode_set_dark_color(s_ui.onboarding_qr, lv_color_black());
        lv_qrcode_set_light_color(s_ui.onboarding_qr, lv_color_white());
        lv_obj_center(s_ui.onboarding_qr);
    }
    if (lv_qrcode_update(s_ui.onboarding_qr, payload, (uint32_t)size) != LV_RESULT_OK) {
        clear_onboarding_qr();
        return;
    }
    memcpy(onboarding_qr_payload, payload, (size_t)size + 1);
}

static void move_onboarding_progress(void *indicator, int32_t x)
{
    lv_obj_set_x(indicator, x);
}

static void show_onboarding_progress(bool visible)
{
    lv_obj_t *indicator = s_ui.onboarding_progress;
    lv_obj_t *track = lv_obj_get_parent(indicator);
    if (visible == !lv_obj_has_flag(track, LV_OBJ_FLAG_HIDDEN)) return;
    lv_obj_set_flag(track, LV_OBJ_FLAG_HIDDEN, !visible);
    if (!visible) {
        lv_anim_delete(indicator, move_onboarding_progress);
        return;
    }

    lv_anim_t animation;
    lv_anim_init(&animation);
    lv_anim_set_var(&animation, indicator);
    lv_anim_set_exec_cb(&animation, move_onboarding_progress);
    lv_anim_set_values(&animation, 0, 216);
    lv_anim_set_duration(&animation, 950);
    lv_anim_set_reverse_duration(&animation, 950);
    lv_anim_set_path_cb(&animation, lv_anim_path_ease_in_out);
    lv_anim_set_repeat_count(&animation, LV_ANIM_REPEAT_INFINITE);
    lv_anim_start(&animation);
}

static void create_onboarding(lv_obj_t *layer)
{
    s_ui.onboarding = make_page(layer);
    lv_obj_set_style_bg_color(s_ui.onboarding, lv_color_hex(COLOR_BACKGROUND), 0);
    lv_obj_set_style_bg_opa(s_ui.onboarding, LV_OPA_COVER, 0);
    lv_obj_add_flag(s_ui.onboarding, LV_OBJ_FLAG_HIDDEN);
    s_ui.onboarding_step = make_label(s_ui.onboarding, "1/3", &lv_font_montserrat_24,
                                     lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_align(s_ui.onboarding_step, LV_ALIGN_TOP_MID, 0, 68);
    s_ui.onboarding_text = make_label(s_ui.onboarding, "", &lv_font_montserrat_20,
                                     lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_width(s_ui.onboarding_text, 406);
    lv_obj_set_style_text_align(s_ui.onboarding_text, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(s_ui.onboarding_text, LV_ALIGN_TOP_MID, 0, 139);
    s_ui.onboarding_instruction = make_label(s_ui.onboarding, "", &lv_font_montserrat_20,
                                             lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_align(s_ui.onboarding_instruction, LV_ALIGN_TOP_MID, 0, 75);

    lv_obj_t *track = make_card(s_ui.onboarding, 90, 250, 300, 14);
    lv_obj_set_style_bg_color(track, lv_color_hex(COLOR_TRACK), 0);
    lv_obj_add_flag(track, LV_OBJ_FLAG_HIDDEN);
    s_ui.onboarding_progress = make_card(track, 0, 0, 84, 14);
    lv_obj_set_style_bg_color(s_ui.onboarding_progress, lv_color_hex(COLOR_BLUE), 0);
}

static void render_onboarding(const usage_snapshot_t *snapshot)
{
    bool setup = snapshot->link_state == METER_LINK_SETUP && snapshot->setup_ssid[0];
    bool connecting = snapshot->link_state == METER_LINK_CONNECTING;
    bool finding_host = snapshot->link_state == METER_LINK_DISCOVERING;
    if (snapshot->valid || (!setup && !connecting && !finding_host)) {
        show_onboarding_progress(false);
        clear_onboarding_qr();
        lv_obj_add_flag(s_ui.onboarding, LV_OBJ_FLAG_HIDDEN);
        return;
    }
    lv_obj_remove_flag(s_ui.onboarding, LV_OBJ_FLAG_HIDDEN);
    show_onboarding_progress(connecting || finding_host);
    lv_obj_set_flag(s_ui.onboarding_instruction, LV_OBJ_FLAG_HIDDEN, !setup);
    set_label_text(s_ui.onboarding_step, setup ? "1/3" : (connecting ? "2/3" : "3/3"));
    lv_obj_align(s_ui.onboarding_step, LV_ALIGN_TOP_MID, 0, setup ? 34 : 68);
    lv_obj_align(s_ui.onboarding_text, LV_ALIGN_TOP_MID, 0, setup ? 353 : 139);
    if (setup) {
        show_onboarding_qr(snapshot);
        set_label_text(s_ui.onboarding_instruction, s_ui.onboarding_qr ?
                       "Scan the QR code with your phone" : "Join the display's Wi-Fi");
        set_label_text_fmt(s_ui.onboarding_text,
            "Wi-Fi: %s\nPassword: %s\nBrowser: 192.168.4.1",
            snapshot->setup_ssid, snapshot->setup_psk);
    } else {
        clear_onboarding_qr();
        set_label_text(s_ui.onboarding_text, connecting ? "Connecting to your home Wi-Fi..." :
                       "Finding your computer. Usage will appear automatically.");
    }
}
#endif

static lv_obj_t *settings_text(const char *text, int y)
{
    lv_obj_t *label = make_label(settings_page, text, &lv_font_montserrat_24,
                                 lv_color_hex(COLOR_PRIMARY_TEXT));
    lv_obj_set_width(label, 420);
    lv_label_set_long_mode(label, LV_LABEL_LONG_WRAP);
    lv_obj_set_style_text_align(label, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(label, 30, y);
    return label;
}

#if CONFIG_METER_WIFI_STANDALONE
static const char * const wifi_keys[][48] = {
    {"1","2","3","4","5","6","7","8","9","0","\n",
     "q","w","e","r","t","y","u","i","o","p","\n","a","s","d","f","g","h","j","k","l","\n",
     "z","x","c","v","b","n","m","\n","ABC / #","Space","Delete",""},
    {"Q","W","E","R","T","Y","U","I","O","P","\n","A","S","D","F","G","H","J","K","L","\n",
     "Z","X","C","V","B","N","M","\n","ABC / #","Space","Delete",""},
    {"!","\"","#","$","%","&","'","(",")","*","\n","+",",","-",".","/",":",";","<","=",">","\n",
     "?","@","[","\\","]","^","_","`","{","|","\n","}","~","\n","ABC / #","Space","Delete",""},
};

static void wifi_key(lv_event_t *event)
{
    lv_obj_t *matrix = lv_event_get_target_obj(event);
    const char *key = lv_buttonmatrix_get_button_text(matrix, lv_buttonmatrix_get_selected_button(matrix));
    if (!key) return;
    if (strcmp(key, "ABC / #") == 0) {
        wifi_keys_page = (wifi_keys_page + 1) % (sizeof(wifi_keys) / sizeof(wifi_keys[0]));
        lv_buttonmatrix_set_map(matrix, wifi_keys[wifi_keys_page]);
        return;
    }
    char *input = wifi_password_field ? wifi_password : wifi_name;
    size_t len = strlen(input), capacity = wifi_password_field ? sizeof(wifi_password) : sizeof(wifi_name);
    if (strcmp(key, "Delete") == 0) {
        if (len) input[--len] = '\0';
    } else if (len + 1 < capacity) {
        input[len++] = strcmp(key, "Space") == 0 ? ' ' : *key;
        input[len] = '\0';
    }
    set_label_text(wifi_input_error, "");
    if (wifi_password_field) lv_label_set_text_fmt(wifi_input_label, "Password: %u characters", (unsigned)len);
    else lv_label_set_text(wifi_input_label, input);
}

static void show_wifi_entry(bool password)
{
    wifi_status = NULL;
    wifi_password_field = password;
    wifi_keys_page = 0;
    lv_obj_clean(settings_page);
    lv_obj_t *title = settings_text(password ? "Wi-Fi password (hidden)" : "Wi-Fi network name (SSID)", 43);
    lv_obj_set_style_text_font(title, &lv_font_montserrat_24, 0);
    wifi_input_label = settings_text(password ? "Password: 0 characters" : wifi_name, 80);
    lv_label_set_long_mode(wifi_input_label, LV_LABEL_LONG_DOT);
    wifi_input_error = settings_text("", 376);
    lv_obj_t *matrix = lv_buttonmatrix_create(settings_page);
    lv_obj_set_pos(matrix, 9, 119);
    lv_obj_set_size(matrix, 462, 254);
    lv_obj_set_style_border_width(matrix, 0, LV_PART_MAIN);
    lv_obj_set_style_pad_all(matrix, 0, LV_PART_MAIN);
    lv_obj_set_style_pad_gap(matrix, 2, LV_PART_MAIN);
    lv_obj_set_style_bg_color(matrix, lv_color_hex(COLOR_BACKGROUND), LV_PART_MAIN);
    lv_obj_set_style_bg_color(matrix, lv_color_hex(COLOR_CARD), LV_PART_ITEMS);
    lv_obj_set_style_bg_color(matrix, lv_color_hex(COLOR_TRACK), LV_PART_ITEMS | LV_STATE_PRESSED);
    lv_obj_set_style_border_width(matrix, 1, LV_PART_ITEMS);
    lv_obj_set_style_border_color(matrix, lv_color_hex(0x77777F), LV_PART_ITEMS);
    lv_obj_set_style_text_color(matrix, lv_color_hex(COLOR_PRIMARY_TEXT), LV_PART_ITEMS);
    lv_obj_set_style_text_font(matrix, &lv_font_montserrat_24, LV_PART_ITEMS);
    lv_buttonmatrix_set_map(matrix, wifi_keys[0]);
    lv_obj_add_event_cb(matrix, wifi_key, LV_EVENT_VALUE_CHANGED, NULL);
    settings_button(settings_page, METER_FOOTER_LEFT, METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                    password ? "Edit name" : "Cancel", password ? SETTINGS_WIFI_BACK : SETTINGS_WIFI);
    settings_button(settings_page, METER_FOOTER_RIGHT, METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                    password ? "Connect" : "Next",
                    password ? SETTINGS_WIFI_CONNECT : SETTINGS_WIFI_NEXT);
}
#endif

static void show_settings(int section)
{
    static const char *const titles[] = {
        "Settings", "Wi-Fi", "Account", "Appearance", "Software update", "System", "Factory reset",
#if CONFIG_METER_WIFI_STANDALONE
        "Set up with phone",
#endif
#if CONFIG_METER_PHONE_SETTINGS
        "Phone settings",
#endif
        "Widgets", "Install update?"
    };
    if (reset_restarting || section < SETTINGS_HOME || section > SETTINGS_OTA_CONFIRM) return;
#if CONFIG_METER_PHONE_SETTINGS
    leave_phone();
#endif
    carousel_since = monotonic_ms();
    carousel_cancel();
    settings_section = section;
    account_name = account_previous = account_next = NULL;
#if CONFIG_METER_WIFI_STANDALONE
    leave_wifi_phone();
    wifi_status = NULL;
    mbedtls_platform_zeroize(wifi_name, sizeof(wifi_name));
    mbedtls_platform_zeroize(wifi_password, sizeof(wifi_password));
#endif
    (void)meter_activity_policy_on_touch(&s_activity_policy, monotonic_ms());
    (void)apply_brightness_action(METER_ACTIVITY_WAKE);
#if CONFIG_METER_OTA_ENABLED
    ota_status_label = NULL;
    if (ota_timer) {
        lv_timer_delete(ota_timer);
        ota_timer = NULL;
    }
#endif
    lv_obj_clean(settings_page);
    lv_obj_remove_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
    lv_obj_align(make_label(settings_page, titles[section], &lv_font_montserrat_28,
                            lv_color_hex(COLOR_PRIMARY_TEXT)), LV_ALIGN_TOP_MID, 0, 25);
#if CONFIG_METER_OTA_ENABLED
    if (section == SETTINGS_UPDATE) {
        meter_ota_progress_t p = meter_ota_progress();
        if (p.phase != METER_OTA_NONE) {
            create_transfer(p);
            return;
        }
    }
#endif
    if (section != SETTINGS_RESET && section != SETTINGS_OTA_CONFIRM
#if CONFIG_METER_WIFI_STANDALONE
        && section != SETTINGS_WIFI_PHONE
#endif
#if CONFIG_METER_PHONE_SETTINGS
        && section != SETTINGS_PHONE
#endif
    ) {
        settings_button(settings_page, (METER_SCREEN_WIDTH - METER_FOOTER_WIDTH) / 2,
                        METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                        section == SETTINGS_HOME ? "Close" : "Back",
                        section == SETTINGS_HOME ? SETTINGS_CLOSE :
                        section == SETTINGS_WIFI || section == SETTINGS_UPDATE ? SETTINGS_SYSTEM : SETTINGS_HOME);
    }
    switch (section) {
    case SETTINGS_HOME:
        settings_button(settings_page, 44, 76, 392, 58, "Widgets", SETTINGS_WIDGETS);
        settings_button(settings_page, 44, 143, 392, 58, "Appearance", SETTINGS_DISPLAY);
        settings_button(settings_page, 44, 210, 392, 58, "Account", SETTINGS_ACCOUNT);
        settings_button(settings_page, 44, 277, 392, 58, "System", SETTINGS_SYSTEM);
#if CONFIG_METER_PHONE_SETTINGS
        settings_button(settings_page, 44, 343, 392, 49, "Phone settings", SETTINGS_PHONE);
#endif
        break;
#if CONFIG_METER_PHONE_SETTINGS
    case SETTINGS_PHONE: {
        phone_qr_ready = false;
        phone_message = settings_text("Starting phone settings...", 66);
        lv_obj_set_style_text_font(phone_message, &lv_font_montserrat_18, 0);
        lv_obj_set_height(phone_message, 38);
        // 40 white pixels around the 176px symbol exceed four modules
        // of quiet zone even for the smallest QR version.
        lv_obj_t *tile = lv_obj_create(settings_page);
        lv_obj_remove_style_all(tile);
        lv_obj_set_pos(tile, 112, 108);
        lv_obj_set_size(tile, 256, 256);
        lv_obj_set_style_bg_color(tile, lv_color_white(), 0);
        lv_obj_set_style_bg_opa(tile, LV_OPA_COVER, 0);
        phone_qr = lv_qrcode_create(tile);
        lv_qrcode_set_size(phone_qr, 176);
        lv_qrcode_set_dark_color(phone_qr, lv_color_black());
        lv_qrcode_set_light_color(phone_qr, lv_color_white());
        lv_obj_center(phone_qr);
        phone_code = settings_text("", 365);
        settings_button(settings_page, 44, 410, 182, 58, "End / Back", SETTINGS_HOME);
        settings_button(settings_page, 239, 410, 197, 58, "Forget phones", SETTINGS_FORGET_PHONES);
        meter_phone_begin();
        phone_timer = lv_timer_create(refresh_phone, 500, NULL);
        refresh_phone(NULL);
        if (!phone_timer) {
            meter_phone_cancel();
            lv_obj_add_flag(phone_qr, LV_OBJ_FLAG_HIDDEN);
            set_label_text(phone_code, "");
            set_label_text(phone_message, "Unavailable. Go back and try again.");
        }
        break;
    }
#endif
    case SETTINGS_WIFI:
#if CONFIG_METER_WIFI_STANDALONE
        wifi_status = settings_text("", 111);
        wifi_phone = settings_button(settings_page, 44, 187, 392, 60, titles[SETTINGS_WIFI_PHONE], SETTINGS_WIFI_PHONE);
        wifi_edit = settings_button(settings_page, 44, 258, 392, 60, "Use device keyboard", SETTINGS_WIFI_EDIT);
        refresh_wifi_status();
#else
        settings_text("Connect this display to Wi-Fi and pair it with your computer.", 99);
        if (s_recovery_callback) {
            settings_button(settings_page, 44, 218, 392, 64, "Open local setup", SETTINGS_SETUP);
        } else {
            settings_text("Local setup is unavailable in this build.", 220);
        }
#endif
        break;
#if CONFIG_METER_WIFI_STANDALONE
    case SETTINGS_WIFI_PHONE:
        wifi_phone_running = meter_wifi_phone_request();
        wifi_phone_info = settings_text(wifi_phone_running ? "Starting the setup hotspot..." :
                                       "Could not start phone setup. Try again or use the on-device keyboard.", 116);
        lv_obj_set_style_text_line_space(wifi_phone_info, 5, 0);
        wifi_phone_action = lv_obj_get_child(settings_button(settings_page, (480 - METER_FOOTER_WIDTH)/2, METER_FOOTER_Y,
                                             METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                                             wifi_phone_running ? "Cancel" : "Close", SETTINGS_WIFI), 0);
        refresh_wifi_phone();
        break;
#endif
    case SETTINGS_WIDGETS: {
        static const char *const layouts[] = {"Rings then bars", "Bars then rings", "Rings only", "Bars only"};
        settings_value = settings_text(strpbrk(page_layout, "pvi" METER_WIDGET_KEYS) ? "Replace custom layout?" : "Choose your screen order", 77);
        for (int i = 0; i < 4; ++i) {
            char label[48];
            snprintf(label, sizeof(label), "%s%s", !strcmp(page_layout,meter_classic_layout(i)) ? LV_SYMBOL_OK "  " : "", layouts[i]);
            settings_button(settings_page, 44, 123 + i * 69, 392, 60, label, SETTINGS_LAYOUT_0 + i);
        }
        break;
    }
    case SETTINGS_ACCOUNT:
#if CONFIG_METER_WIFI_STANDALONE
        settings_text("This firmware cannot sign in to Codex.", 111);
#else
        account_name = settings_text(s_account_label[0] ? s_account_label : "No account reported", 92);
        lv_label_set_long_mode(account_name, LV_LABEL_LONG_SCROLL_CIRCULAR);
        account_previous = settings_button(settings_page, 44, 170, 188, 60, "Previous", SETTINGS_PREVIOUS);
        account_next = settings_button(settings_page, 248, 170, 188, 60, "Next", SETTINGS_NEXT);
        lv_obj_set_flag(account_previous, LV_OBJ_FLAG_HIDDEN, account_total < 2 || !step_account);
        lv_obj_set_flag(account_next, LV_OBJ_FLAG_HIDDEN, account_total < 2 || !step_account);
        settings_text("Sign in to Codex or Claude Code on your paired computer.\nYour login stays there.", 260);
#endif
        break;
    case SETTINGS_DISPLAY:
        settings_value = settings_text("", 76);
        show_brightness();
        settings_button(settings_page, 44, 145, 188, 60, "Dimmer", SETTINGS_DIMMER);
        settings_button(settings_page, 248, 145, 188, 60, "Brighter", SETTINGS_BRIGHTER);
        settings_button(settings_page, 44, 212, 392, 60, "Toggle night mode", SETTINGS_NIGHT);
        if (CONFIG_METER_IDLE_DIM_SECONDS > 0) {
            settings_button(settings_page, 44, 279, 392, 60, auto_dim ? "Auto-dim: On" : "Auto-dim: Off",
                            SETTINGS_AUTO_DIM);
        }
        settings_button(settings_page, 44, 346, 392, 54, light_mode ? "Theme: Light" : "Theme: Dark", SETTINGS_THEME);
        break;
    case SETTINGS_UPDATE:
#if CONFIG_METER_OTA_ENABLED
        ota_status_label = settings_text("", 88);
        settings_button(settings_page, 44, 187, 392, 60, "Check now", SETTINGS_OTA_CHECK);
        ota_install_button = settings_button(settings_page, 44, 258, 392, 60,
                                             "Install and restart...", SETTINGS_OTA_CONFIRM);
        refresh_ota_controls();
#else
        settings_text("OTA is not available in this preview. Use the USB installer and recovery guide.", 111);
#endif
        break;
#if CONFIG_METER_OTA_ENABLED
    case SETTINGS_OTA_CONFIRM:
        settings_text("The display will restart.\nKeep USB plugged in.", 120);
        settings_button(settings_page, METER_FOOTER_LEFT, METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                        "Cancel", SETTINGS_UPDATE);
        settings_button(settings_page, METER_FOOTER_RIGHT, METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                        "Install", SETTINGS_OTA_INSTALL);
        break;
#endif
    case SETTINGS_SYSTEM:
        settings_text("Glancivo / AMOLED 2.16", 72);
        lv_label_set_text_fmt(settings_text("", 105), "Firmware: %s", firmware_version);
        settings_button(settings_page, 44, 148, 392, 60, "Wi-Fi", SETTINGS_WIFI);
        settings_button(settings_page, 44, 218, 392, 60, "Software update", SETTINGS_UPDATE);
        if (reset_boot_error) settings_text("Reset incomplete. Retry reset.", 360);
        if (request_factory_reset) {
            settings_button(settings_page, 44, 288, 392, 58, "Factory reset...", SETTINGS_RESET);
        }
        break;
    case SETTINGS_RESET:
#if CONFIG_METER_WIFI_STANDALONE
        settings_text("Clears Wi-Fi and display settings. Set up Wi-Fi again after reset.", 92);
#else
        settings_text("Clears Wi-Fi, pairing and display settings. You will need to pair again.", 92);
#endif
        settings_text("Your firmware stays installed.\nThis cannot be undone.", 214);
        settings_value = settings_text("", 303);
        settings_button(settings_page, METER_FOOTER_LEFT, METER_FOOTER_Y, METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT,
                        "Cancel", SETTINGS_SYSTEM);
        lv_obj_t *confirm = settings_button(settings_page, METER_FOOTER_RIGHT, METER_FOOTER_Y,
                                             METER_FOOTER_WIDTH, METER_FOOTER_HEIGHT, "Reset", SETTINGS_RESET_APPLY);
        lv_obj_set_style_bg_color(confirm, lv_color_hex(0x842B2B), LV_STATE_DEFAULT);
        break;
    }
}

void meter_ui_create(lv_display_t *display)
{
    lv_obj_t *screen = lv_display_get_screen_active(display);
    theme_root = screen;
    apply_theme();
    lv_obj_set_style_bg_color(screen, lv_color_hex(COLOR_BACKGROUND), 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);
    lv_obj_remove_flag(screen, LV_OBJ_FLAG_SCROLLABLE);

    lv_obj_t *layer = make_page(screen);
    lv_obj_remove_flag(layer, LV_OBJ_FLAG_CLICKABLE);
    create_overview_page(layer);
    create_details_page(layer);
    create_github_page(layer);
    widget_page = make_page(layer);
    lv_obj_add_event_cb(widget_page, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(widget_page, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(widget_page, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(widget_page, page_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_add_event_cb(widget_page, page_event_cb, LV_EVENT_LONG_PRESSED, NULL);
    widget_create(widget_page);
    create_header(layer);
    lv_obj_move_foreground(s_ui.header);
    settings_page = make_page(layer);
    lv_obj_add_event_cb(settings_page, page_event_cb, LV_EVENT_PRESSED, NULL);
    lv_obj_add_event_cb(settings_page, page_event_cb, LV_EVENT_PRESSING, NULL);
    lv_obj_add_event_cb(settings_page, page_event_cb, LV_EVENT_PRESS_LOST, NULL);
    lv_obj_add_event_cb(settings_page, page_event_cb, LV_EVENT_CLICKED, NULL);
    lv_obj_set_style_bg_color(settings_page, lv_color_hex(COLOR_BACKGROUND), 0);
    lv_obj_set_style_bg_opa(settings_page, LV_OPA_COVER, 0);
    lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
#if !CONFIG_METER_WIFI_STANDALONE && !CONFIG_METER_TRANSPORT_BLE
    create_onboarding(layer);
#endif
    set_active_page(meter_order_page(page_layout, 0));
    apply_primary_level(QUOTA_LEVEL_UNKNOWN);
    apply_extra_level(QUOTA_LEVEL_UNKNOWN);
    apply_link_state(METER_LINK_CONNECTING);
    apply_battery_state(NULL);

    automation_load();
    meter_ui_connection(false);
    carousel_since = monotonic_ms();
    meter_activity_policy_init(&s_activity_policy, monotonic_ms());
    if (!lv_timer_create(automation_tick, 50, NULL))
        ESP_LOGW(TAG, "%s", "Could not create automation timer");
    s_press_tracked = false;
    s_press_action = METER_ACTIVITY_NONE;
    if (!lv_timer_create(idle_timer_cb, 1000, NULL)) {
        ESP_LOGW(TAG, "%s", "Could not create display idle timer");
    }
    if (!lv_timer_create(pixel_shift_cb, METER_PIXEL_SHIFT_MS, layer)) {
        ESP_LOGW(TAG, "%s", "Could not create pixel shift timer");
    }
    if (s_motion_query) {
        if (!lv_timer_create(
                motion_timer_cb, METER_MOTION_APPLY_PERIOD_MS, NULL)) {
            ESP_LOGW(TAG, "%s", "Could not create motion activity timer");
        }
    }
}

void meter_ui_render(
    const usage_snapshot_t *snapshot,
    const meter_battery_snapshot_t *battery)
{
#if CONFIG_METER_WIFI_STANDALONE
    refresh_wifi_status();
    refresh_wifi_phone();
#endif
#if CONFIG_METER_OTA_ENABLED
    if (meter_ota_take_success()) show_update_success();
    // Keep the normal 1 Hz refresh as a fallback if the fast timer could not be allocated.
    if (!ota_timer && !ota_status_label && settings_section == SETTINGS_UPDATE &&
        !lv_obj_has_flag(settings_page, LV_OBJ_FLAG_HIDDEN)) transfer_tick(NULL);
    refresh_ota_controls();
#endif
    apply_battery_state(battery);
    if (!snapshot) {
        return;
    }

    remember_account(snapshot);
    const bool claude = snapshot->selected_account < snapshot->account_count &&
        snapshot->selected_account < METER_MAX_ACCOUNTS &&
        strcmp(snapshot->accounts[snapshot->selected_account].id, METER_CLAUDE_ID) == 0;
    const usage_account_t *pair[2] = {NULL, NULL};
    for (unsigned i = 0; i < snapshot->account_count && i < METER_MAX_ACCOUNTS; i++) {
        const usage_account_t *a = &snapshot->accounts[i];
        if (!strcmp(a->id, METER_CLAUDE_ID)) pair[1] = a;
        else if (!pair[0] || i == snapshot->selected_account || (!pair[0]->valid && a->valid)) pair[0] = a;
    }
    const bool dual = pair[0] && pair[1] && !reset_boot_error;
    lv_obj_set_flag(s_ui.dual, LV_OBJ_FLAG_HIDDEN, !dual);
    show_single_provider(claude ? RING_CLAUDE : RING_CODEX);
    meter_glow_ring_set_hidden(&s_ui.single[s_single_provider], dual);
    lv_obj_set_flag(s_ui.single_name, LV_OBJ_FLAG_HIDDEN, snapshot->no_providers);
    set_label_text(s_ui.provider_title, dual || snapshot->no_providers ? "" : claude ? "Claude" : "Codex");
    if (dual) {
        int elapsed = (xTaskGetTickCount() - snapshot->received_tick) / configTICK_RATE_HZ;
        for (int i = 0; i < 2; i++) {
            const usage_account_t *a = pair[i];
            bool valid = a->valid && (a->resets_in < 0 || a->resets_in > elapsed);
            if (valid) {
                char duration[24];
                format_duration(a->resets_in < 0 ? -1 : a->resets_in - elapsed, duration, sizeof(duration));
                set_label_text_fmt(s_ui.dual_value[i], "%d%%", a->remaining);
                set_label_text_fmt(s_ui.dual_meta[i], a->link_state == METER_LINK_LIVE ? "Reset %s" : "Stale %s",
                                   duration);
            } else {
                set_label_text(s_ui.dual_value[i], "--%");
                set_label_text(s_ui.dual_meta[i], "No data");
            }
            lv_obj_set_style_text_color(s_ui.dual_value[i],
                                        valid ? lv_color_hex(RING_STOPS[i][2]) : lv_color_hex(COLOR_TERTIARY_TEXT), 0);
            meter_glow_ring_set_value(&s_ui.dual_ring[i], valid ? a->remaining : 0, true);
        }
    }
    apply_link_state(snapshot->link_state);
    bool cached = snapshot->valid && snapshot->link_state != METER_LINK_LIVE;
    if (dual) {
        cached = false;
        for (int i = 0; i < 2; i++)
            if (pair[i]->valid && pair[i]->link_state != METER_LINK_LIVE) cached = true;
    }
    quota_status = cached || (!snapshot->valid && !dual);
    layout_header(s_active_page < 3 && quota_status);
    set_label_text(s_ui.header_status, cached ? "CACHED" : snapshot->link_state == METER_LINK_LIVE ? "NO DATA" : lv_label_get_text(s_ui.link_state));
    lv_obj_set_flag(s_ui.sync, LV_OBJ_FLAG_HIDDEN, snapshot->valid && !reset_boot_error);
    if (reset_boot_error) {
        clear_quota_presentation();
        set_label_text(s_ui.reset, "Factory reset incomplete");
        set_label_text(s_ui.sync, "See Settings > System");
        set_label_text(s_ui.host_sync, "See Settings > System");
        return;
    }
#if !CONFIG_METER_WIFI_STANDALONE && !CONFIG_METER_TRANSPORT_BLE
    render_onboarding(snapshot);
#endif
#if CONFIG_METER_WIFI_STANDALONE
    if (!snapshot->valid) {
        clear_quota_presentation();
        set_label_text(s_ui.header_status, "NO DATA");
        set_label_text(s_ui.link_state, "NO DATA");
        set_label_text(s_ui.reset, "No Codex provider");
        set_label_text(s_ui.sync, "Wi-Fi status in Settings");
        set_label_text(s_ui.transport, "Standalone Wi-Fi");
        set_label_text(s_ui.host_sync, "No standalone Codex provider is installed.");
        return;
    }
#endif

    const char *source = transport_source_name(snapshot->source);
    set_label_text(s_ui.transport, source);

    TickType_t now = xTaskGetTickCount();
    int counter_elapsed =
        snapshot->valid ? (int)((now - snapshot->received_tick) / configTICK_RATE_HZ) : 0;
    int freshness_elapsed =
        snapshot->valid ? (int)((now - snapshot->freshness_tick) / configTICK_RATE_HZ) : 0;
    int reset_seconds =
        snapshot->resets_in >= 0 ? snapshot->resets_in - counter_elapsed : -1;
    int extra_reset_seconds =
        snapshot->extra_resets_in >= 0 ? snapshot->extra_resets_in - counter_elapsed : -1;
    if (reset_seconds < 0 && snapshot->resets_in >= 0) {
        reset_seconds = 0;
    }
    if (extra_reset_seconds < 0 && snapshot->extra_resets_in >= 0) {
        extra_reset_seconds = 0;
    }

    if (!snapshot->valid) {
        clear_quota_presentation();
        if (snapshot->no_providers) {
            set_label_text(s_ui.header_status, "NO DATA");
            set_label_text(s_ui.window, "NO PROVIDER");
            set_label_text(s_ui.detail_window, "NO PROVIDER");
            set_label_text(s_ui.sync, "No Codex or Claude client");
            set_label_text(s_ui.host_sync, "Check the signed-in user on the host");
        } else if (claude) {
            set_label_text(s_ui.window, "CLAUDE LIMIT");
            set_label_text(s_ui.detail_window, "CLAUDE LIMIT");
            set_label_text(s_ui.sync, "No Claude quota available");
            set_label_text(s_ui.host_sync, snapshot->plan[0] ? snapshot->plan : "Waiting for verified usage");
        } else if (snapshot->link_state == METER_LINK_SETUP && snapshot->setup_ssid[0] != '\0') {
            set_label_text(s_ui.transport, "Wi-Fi setup");
            set_label_text_fmt(s_ui.sync, "Join %s  /  SETUP", snapshot->setup_ssid);
            set_label_text_fmt(s_ui.host_sync, "192.168.4.1  /  Key %s",
                               snapshot->setup_psk);
        } else if (snapshot->link_state == METER_LINK_AUTH_REQUIRED) {
            set_label_text(s_ui.sync, "Pairing required  /  Host");
            set_label_text(s_ui.host_sync, "Reopen setup to update the token");
        } else if (snapshot->link_state == METER_LINK_DISCOVERING) {
            set_label_text(s_ui.transport, "Wi-Fi");
            set_label_text(s_ui.sync, "Finding paired host  /  mDNS");
            set_label_text(s_ui.host_sync, "Manual host remains available");
        } else if (snapshot->link_state == METER_LINK_OFFLINE) {
            set_label_text(s_ui.sync, "Host offline / no usage data");
            set_label_text(s_ui.host_sync, "No usage data from the host.");
        } else {
            set_label_text_fmt(s_ui.sync, "Connecting to host  /  %s", source);
            if (strcmp(source, "BLE") == 0) {
                set_label_text(s_ui.host_sync, "Waiting for paired BLE host");
            } else if (strcmp(source, "Wi-Fi") == 0) {
                set_label_text(s_ui.host_sync, "Waiting for network");
            } else {
                set_label_text(s_ui.host_sync, "Waiting for either transport");
            }
        }
        return;
    }

    char plan[sizeof(snapshot->plan)];
    snprintf(plan, sizeof(plan), "%s", snapshot->plan);
    for (size_t index = 0; plan[index] != '\0'; ++index) {
        plan[index] = (char)toupper((unsigned char)plan[index]);
    }
    set_label_text(s_ui.plan, plan);

    char window[32];
    format_window(snapshot->window_mins, window, sizeof(window));
    set_label_text(s_ui.window, window);
    set_label_text(s_ui.detail_window, window);

    char duration[24];
    if (reset_seconds == 0) {
        s_primary_level = QUOTA_LEVEL_UNKNOWN;
        apply_primary_level(s_primary_level);
        meter_glow_ring_set_value(&s_ui.single[s_single_provider], 0, true);
        lv_obj_add_flag(s_ui.detail_bar, LV_OBJ_FLAG_HIDDEN);
        set_label_text(s_ui.remaining, "--%");
        set_label_text(s_ui.detail_remaining, "--%");
        set_label_text(s_ui.detail_used, "");
        set_label_text(s_ui.reset, "Quota window ended");
        set_label_text(s_ui.detail_reset, "Awaiting refresh");
    } else {
        s_primary_level = stable_quota_level(s_primary_level, snapshot->remaining);
        apply_primary_level(s_primary_level);
        meter_glow_ring_set_value(&s_ui.single[s_single_provider], snapshot->remaining, true);
        lv_obj_remove_flag(s_ui.detail_bar, LV_OBJ_FLAG_HIDDEN);
        if (lv_bar_get_value(s_ui.detail_bar) != snapshot->remaining) {
            lv_bar_set_value(s_ui.detail_bar, snapshot->remaining, LV_ANIM_OFF);
        }
        set_label_text_fmt(s_ui.remaining, "%d%%", snapshot->remaining);
        set_label_text_fmt(s_ui.detail_remaining, "%d%%", snapshot->remaining);
        set_label_text_fmt(s_ui.detail_used, "%d%% used", snapshot->used);
        format_duration(reset_seconds, duration, sizeof(duration));
        set_label_text_fmt(s_ui.reset, "Reset %s", duration);
        set_label_text_fmt(s_ui.detail_reset, "Resets in %s", duration);
    }

    const char *freshness =
        snapshot->link_state == METER_LINK_LIVE ? "Updated" : "Cached";
    if (freshness_elapsed < 60) {
        set_label_text_fmt(s_ui.host_sync, "%s just now  /  %s", freshness, source);
    } else {
        set_label_text_fmt(s_ui.host_sync, "%s %dm ago  /  %s", freshness,
                           freshness_elapsed / 60, source);
    }

    if (snapshot->extra_remaining >= 0 && extra_reset_seconds != 0) {
        set_label_text(s_ui.extra_name, snapshot->extra_name);
        lv_obj_remove_flag(s_ui.extra_bar, LV_OBJ_FLAG_HIDDEN);
        s_extra_level = stable_quota_level(s_extra_level, snapshot->extra_remaining);
        apply_extra_level(s_extra_level);
        if (lv_bar_get_value(s_ui.extra_bar) != snapshot->extra_remaining) {
            lv_bar_set_value(s_ui.extra_bar, snapshot->extra_remaining, LV_ANIM_OFF);
        }
        set_label_text_fmt(s_ui.extra_remaining, "%d%%", snapshot->extra_remaining);
        int extra_used = 100 - snapshot->extra_remaining;
        if (extra_used < 0) {
            extra_used = 0;
        } else if (extra_used > 100) {
            extra_used = 100;
        }
        set_label_text_fmt(s_ui.extra_used, "%d%% used", extra_used);
        format_duration(extra_reset_seconds, duration, sizeof(duration));
        set_label_text_fmt(s_ui.extra_reset, "Resets in %s", duration);
    } else {
        const bool offered = snapshot->extra_remaining >= 0;
        set_label_text(s_ui.extra_name, offered ? snapshot->extra_name : "MODEL LIMIT");
        s_extra_level = QUOTA_LEVEL_UNKNOWN;
        apply_extra_level(s_extra_level);
        lv_obj_add_flag(s_ui.extra_bar, LV_OBJ_FLAG_HIDDEN);
        set_label_text(s_ui.extra_remaining, "--%");
        set_label_text(s_ui.extra_used, "");
        set_label_text(s_ui.extra_reset, offered ? "Awaiting refresh" : "No separate limit");
    }
}

#ifdef METER_UI_SIMULATOR
void meter_ui_simulator_set_page(uint8_t page)
{
    if (reset_restarting) return;
    if (page >= 110 && page-110 < (int)sizeof(METER_WIDGET_KEYS)-1) {
        tiles[page-110] = widget_fixture(METER_WIDGET_KEYS[page-110]);
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(page-110+6);
    } else if (page >= 100 && page <= 102) {
        char sample[] = "0|connected|octocat||7|CodexUsageDisplay|128|3|dev-tools|42|12|design-system|216";
        meter_github_t data;
        uint32_t seq;
        if (meter_github_parse(sample, &seq, &data)) meter_github_receive(seq, &data);
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(page - 97);
    } else if (page < 2) {
#if CONFIG_METER_PHONE_SETTINGS
        leave_phone();
#endif
#if CONFIG_METER_WIFI_STANDALONE
        leave_wifi_phone();
#endif
        lv_obj_add_flag(settings_page, LV_OBJ_FLAG_HIDDEN);
        set_active_page(page);
    } else {
        show_settings(page - 2);
    }
}
#endif

void meter_ui_set_recovery_callback(meter_ui_recovery_callback_t callback,
                                    void *context)
{
    s_recovery_callback = callback;
    s_recovery_context = context;
}

void meter_ui_set_motion_query(meter_ui_motion_query_t query, void *context)
{
    s_motion_query = query;
    s_motion_context = context;
}

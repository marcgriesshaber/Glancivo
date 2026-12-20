#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include "esp_err.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_system.h"
#include "bsp/display.h"
#include "bsp/esp-bsp.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/queue.h"
#include "esp_timer.h"
#include "freertos/task.h"
#include "lvgl.h"
#include "meter_account_selection.h"
#include "meter_battery.h"
#include "meter_buttons.h"
#include "meter_config.h"
#include "meter_display.h"
#include "meter_orientation.h"
#include "meter_ui.h"
#include "meter_automation_store.h"
#include "meter_phone_trust.h"
#include "meter_usb_setup.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "sdkconfig.h"
#include "transport.h"
#include "usage_model.h"
#if CONFIG_METER_WIFI_STANDALONE
#include "meter_codex_account_store.h"
#include "meter_wifi_setup.h"
#include "meter_wifi_standalone.h"
#endif
#if CONFIG_METER_OTA_ENABLED
#include "meter_ota.h"
#endif

#define DISPLAY_POWER_SETTLE_MS 250
#define STARTUP_REFRESH_PERIOD_MS 250
#define STARTUP_REFRESH_COUNT 4
#define ROTATION_APPLY_PERIOD_MS 100
#define DISPLAY_STORE "display"
#define DISPLAY_PREFERENCES "preferences"
#define DISPLAY_WIDGETS "preferences_v2"
#define DISPLAY_LINEUP "preferences_v3"
#define KEY_BINDINGS "key18"
#define RESET_PENDING "reset_pending"

static const char *TAG = "usage_meter";

static SemaphoreHandle_t s_snapshot_mutex;
static meter_account_selection_t s_account_selection;
static meter_link_state_t s_transport_link_state = METER_LINK_CONNECTING;
static usage_snapshot_t s_snapshot = {
    .valid = false,
    .link_state = METER_LINK_CONNECTING,
    .resets_in = -1,
    .extra_remaining = -1,
    .extra_resets_in = -1,
    .next_poll_in = 60,
    .plan = "",
    .extra_name = "ADDITIONAL LIMIT",
};
static meter_battery_snapshot_t s_battery = {
    .valid = false,
    .percent = -1,
};

/* Keep transport callbacks (including Wi-Fi provisioning) independent of LVGL.
 * Record replies separately: a cached quota can still prove host reachability. */
static bool companion_online, companion_replied;

static void snapshot_copy(
    usage_snapshot_t *target,
    meter_battery_snapshot_t *battery)
{
    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    *target = s_snapshot;
    *battery = s_battery;
    bool online = companion_online, replied = companion_replied;
    companion_replied = false;
    xSemaphoreGive(s_snapshot_mutex);
    /* A short reconnect between frames must also reset the deadline. */
    if (replied && !online) meter_ui_connection(true);
    meter_ui_connection(online);
}

static void on_transport_snapshot(const usage_snapshot_t *snapshot, void *context)
{
    (void)context;
    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    s_transport_link_state = snapshot->link_state;
    s_snapshot = *snapshot;
    meter_account_selection_reconcile(&s_account_selection, &s_snapshot);
    meter_account_selection_apply_transport_link(
        &s_snapshot, s_transport_link_state);
    companion_online = companion_replied = true;
    xSemaphoreGive(s_snapshot_mutex);
}

static void on_transport_link(meter_link_state_t state, void *context)
{
    (void)context;
    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    s_transport_link_state = state;
    meter_account_selection_apply_transport_link(
        &s_snapshot, s_transport_link_state);
    companion_online = state == METER_LINK_LIVE;
    xSemaphoreGive(s_snapshot_mutex);
}

static void on_transport_setup(const char *ssid, const char *password, void *context)
{
    (void)context;
    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    s_transport_link_state = METER_LINK_SETUP;
    s_snapshot.valid = false;
    s_snapshot.link_state = METER_LINK_SETUP;
    s_snapshot.account_count = 0;
    s_snapshot.no_providers = false;
    s_snapshot.selected_account = 0;
    snprintf(s_snapshot.setup_ssid, sizeof(s_snapshot.setup_ssid), "%s", ssid ? ssid : "");
    snprintf(s_snapshot.setup_psk, sizeof(s_snapshot.setup_psk), "%s",
             password ? password : "");
    companion_online = false;
    xSemaphoreGive(s_snapshot_mutex);
}

static bool step_display_account(int direction)
{
    unsigned selected = 0;
    unsigned count = 0;

    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    bool changed = meter_account_selection_step(
        &s_account_selection, &s_snapshot,
        direction);
    if (changed) {
        meter_account_selection_apply_transport_link(
            &s_snapshot, s_transport_link_state);
        selected = (unsigned)s_snapshot.selected_account + 1U;
        count = s_snapshot.account_count;
    }
    xSemaphoreGive(s_snapshot_mutex);

    if (changed) {
        /* The display already presents the requested identity. Keep email
         * addresses and aliases out of persistent serial logs. */
        ESP_LOGI(TAG, "Selected account %u/%u", selected, count);
    }
    return changed;
}

#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18 || CONFIG_METER_EXTERNAL_PREVIOUS_BUTTON_GPIO0
typedef struct {
    meter_account_button_action_t action;
    uint32_t time;
} key_event_t;
static QueueHandle_t key_events;

static void on_account_button(meter_account_button_action_t action, void *context)
{
    (void)context;
    key_event_t event = {action, (uint32_t)(esp_timer_get_time() / 1000)};
    xQueueSend(key_events, &event, 0);
}

// All navigation, display changes and persistence run on the LVGL thread.
static void handle_keys(lv_timer_t *timer)
{
    (void)timer;
    key_event_t event;
    while (xQueueReceive(key_events, &event, 0)) {
        if (event.action == METER_ACCOUNT_BUTTON_PREVIOUS) step_display_account(-1); // external GPIO0
        else meter_ui_key_release(event.action == METER_KEY_HOLD, event.time);
    }
    meter_ui_key_tick((uint32_t)(esp_timer_get_time() / 1000));
}
#endif

static void on_battery_snapshot(
    const meter_battery_snapshot_t *snapshot,
    void *context)
{
    (void)context;
    xSemaphoreTake(s_snapshot_mutex, portMAX_DELAY);
    s_battery = *snapshot;
    xSemaphoreGive(s_snapshot_mutex);
}

static void render_timer_cb(lv_timer_t *timer)
{
    (void)timer;
    usage_snapshot_t current;
    meter_battery_snapshot_t battery;
    snapshot_copy(&current, &battery);
    meter_ui_render(&current, &battery);
}

static void startup_refresh_timer_cb(lv_timer_t *timer)
{
    lv_display_t *display = lv_timer_get_user_data(timer);
    lv_obj_t *screen = lv_display_get_screen_active(display);
    if (screen) {
        lv_obj_invalidate(screen);
    }
}

#if !CONFIG_METER_WIFI_STANDALONE
static void setup_recovery_task(void *argument)
{
    (void)argument;
    esp_err_t result = meter_transport_request_setup();
    if (result != ESP_OK) {
        ESP_LOGE(TAG, "Unable to open physical recovery portal: %s",
                 esp_err_to_name(result));
    }
    vTaskDelete(NULL);
}

static void setup_recovery_requested(void *context)
{
    (void)context;
    if (xTaskCreate(setup_recovery_task, "setup_recovery", 6144, NULL, 5, NULL) !=
        pdPASS) {
        ESP_LOGE(TAG, "Unable to create setup recovery task");
    }
}
#endif

#if CONFIG_METER_AUTO_ROTATE
static void rotation_timer_cb(lv_timer_t *timer)
{
    (void)timer;
    meter_rotation_t rotation;
    if (meter_orientation_get_rotation(&rotation)) {
        if (meter_display_set_rotation(rotation) == ESP_OK) meter_ui_key_rotation(rotation);
    }
}
#endif

#if CONFIG_METER_MOTION_WAKE
static uint32_t s_last_motion_generation;

static bool motion_activity_query(void *context)
{
    (void)context;
    uint32_t generation;
    if (!meter_orientation_get_motion_generation(&generation) ||
        generation == s_last_motion_generation) {
        return false;
    }

    s_last_motion_generation = generation;
    return true;
}
#endif

static bool save_display_settings(meter_display_preferences_t prefs)
{
    uint8_t record[METER_RECORD_SIZE];
    if (!meter_record_write(record, prefs)) return false;
    nvs_handle_t handle;
    if (nvs_open(DISPLAY_STORE, NVS_READWRITE, &handle) != ESP_OK) return false;
    esp_err_t result = nvs_set_blob(handle, DISPLAY_LINEUP, record, sizeof(record));
    if (result == ESP_OK) result = nvs_commit(handle);
    nvs_close(handle);
    return result == ESP_OK;
}

static bool save_key(const char *map)
{
    nvs_handle_t handle;
    if (nvs_open(DISPLAY_STORE, NVS_READWRITE, &handle) != ESP_OK) return false;
    esp_err_t result = nvs_set_str(handle, KEY_BINDINGS, map);
    if (result == ESP_OK) result = nvs_commit(handle);
    nvs_close(handle);
    return result == ESP_OK;
}

static void load_display_settings(void)
{
    char map[4] = {0};
    size_t size = sizeof(map);
    uint32_t value = CONFIG_METER_BRIGHTNESS;
    meter_display_preferences_t prefs = meter_display_preferences_decode(value);
    nvs_handle_t handle;
    if (nvs_open(DISPLAY_STORE, NVS_READONLY, &handle) == ESP_OK) {
        uint16_t legacy;
        if (nvs_get_u32(handle, DISPLAY_WIDGETS, &value) != ESP_OK &&
            nvs_get_u16(handle, DISPLAY_PREFERENCES, &legacy) == ESP_OK) value = legacy;
        prefs = meter_display_preferences_decode(value);
        uint8_t record[METER_RECORD_SIZE] = {0};
        size_t len = sizeof(record);
        // Preserve both previous fixed-size lineup records.
        if (nvs_get_blob(handle, DISPLAY_LINEUP, record, &len) == ESP_OK &&
            (len == sizeof(record) || len == 30 || len == 33))
            (void)meter_record_read_sized(record, len, &prefs);
        if (nvs_get_str(handle, KEY_BINDINGS, map, &size) != ESP_OK) map[0] = 0;
        nvs_close(handle);
    }
    meter_ui_configure_key(map, save_key);
    meter_ui_configure_display(prefs,
                               save_display_settings, esp_app_get_description()->version);
}

static void reset_restart(lv_timer_t *timer)
{
    (void)timer;
    esp_restart();
}

static bool request_factory_reset(void)
{
    nvs_handle_t handle;
    if (nvs_open(DISPLAY_STORE, NVS_READWRITE, &handle) != ESP_OK) return false;
    esp_err_t result = nvs_set_u8(handle, RESET_PENDING, 1);
    if (result == ESP_OK) result = nvs_commit(handle);
    nvs_close(handle);
    if (result != ESP_OK) return false;
    if (!lv_timer_create(reset_restart, 750, NULL)) esp_restart();
    return true;
}

static const char *apply_pending_factory_reset(void)
{
    nvs_handle_t handle;
    esp_err_t result = nvs_open(DISPLAY_STORE, NVS_READONLY, &handle);
    if (result == ESP_OK) {
        uint8_t pending;
        result = nvs_get_u8(handle, RESET_PENDING, &pending);
        nvs_close(handle);
        if (result == ESP_OK && pending != 1) result = ESP_ERR_INVALID_STATE;
    }
    if (result == ESP_ERR_NVS_NOT_FOUND) return NULL;
    if (result != ESP_OK) goto failed;

    // Complete the reset before any network task can repopulate its credentials.
    if (!meter_phone_trust_clear()) {
        result = ESP_FAIL;
        goto failed;
    }
#if CONFIG_METER_WIFI_STANDALONE
    result = meter_codex_account_store_clear_saved();
    if (result == ESP_OK) result = meter_wifi_standalone_clear_saved();
#else
    result = meter_config_reset_connection();
#endif
    if (result != ESP_OK) goto failed;
    result = nvs_open(DISPLAY_STORE, NVS_READWRITE, &handle);
    if (result != ESP_OK) goto failed;
    result = nvs_erase_key(handle, DISPLAY_PREFERENCES);
    if (result == ESP_ERR_NVS_NOT_FOUND) result = ESP_OK;
    if (result == ESP_OK) result = nvs_erase_key(handle, DISPLAY_WIDGETS);
    if (result == ESP_ERR_NVS_NOT_FOUND) result = ESP_OK;
    if (result == ESP_OK) result = nvs_erase_key(handle, DISPLAY_LINEUP);
    if (result == ESP_ERR_NVS_NOT_FOUND) result = ESP_OK;
    if (result == ESP_OK) result = nvs_erase_key(handle, DISPLAY_AUTOMATION);
    if (result == ESP_ERR_NVS_NOT_FOUND) result = ESP_OK;
    if (result == ESP_OK) result = nvs_erase_key(handle, KEY_BINDINGS);
    if (result == ESP_ERR_NVS_NOT_FOUND) result = ESP_OK;
    if (result == ESP_OK) result = nvs_commit(handle);
    if (result == ESP_OK) result = nvs_erase_key(handle, RESET_PENDING);
    if (result == ESP_OK) result = nvs_commit(handle);
    nvs_close(handle);
    if (result == ESP_OK) return NULL;

failed:
    ESP_LOGE(TAG, "Factory reset incomplete: %s", esp_err_to_name(result));
    return "Reset incomplete. Network is paused. Retry factory reset.";
}

void app_main(void)
{
#if CONFIG_METER_OTA_ENABLED
    meter_ota_begin_boot();
#endif
    ESP_ERROR_CHECK(nvs_flash_init());
    const char *reset_error = apply_pending_factory_reset();
#if !CONFIG_METER_WIFI_STANDALONE && !CONFIG_METER_TRANSPORT_BLE
    // Allocate the USB receiver before the panel and network reserve internal memory.
    if (!reset_error) meter_usb_setup_init();
#endif
    load_display_settings();
    meter_ui_configure_reset(request_factory_reset, reset_error);

    s_snapshot_mutex = xSemaphoreCreateMutex();
    ESP_ERROR_CHECK(s_snapshot_mutex ? ESP_OK : ESP_ERR_NO_MEM);
    meter_account_selection_init(&s_account_selection);

    vTaskDelay(pdMS_TO_TICKS(DISPLAY_POWER_SETTLE_MS));
    lv_display_t *display = meter_display_start();
    ESP_ERROR_CHECK(display ? ESP_OK : ESP_FAIL);

    bsp_display_lock(-1);
#if CONFIG_METER_MOTION_WAKE
    meter_ui_set_motion_query(motion_activity_query, NULL);
#endif
    meter_ui_create(display);
    meter_ui_set_account_step(step_display_account);
#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18 || CONFIG_METER_EXTERNAL_PREVIOUS_BUTTON_GPIO0
    key_events = xQueueCreate(8, sizeof(key_event_t));
    ESP_ERROR_CHECK(key_events && lv_timer_create(handle_keys, 25, NULL) ? ESP_OK : ESP_ERR_NO_MEM);
#endif
#if !CONFIG_METER_WIFI_STANDALONE
    if (!reset_error) meter_ui_set_recovery_callback(setup_recovery_requested, NULL);
#if CONFIG_METER_TRANSPORT_BLE
    ESP_ERROR_CHECK(meter_display_set_touch_long_press_time(
        CONFIG_METER_BLE_SETUP_HOLD_SECONDS * 1000U));
#else
    ESP_ERROR_CHECK(meter_display_set_touch_long_press_time(5000U));
#endif
#endif
    lv_timer_create(render_timer_cb, 1000, NULL);
    render_timer_cb(NULL);
    lv_obj_invalidate(lv_display_get_screen_active(display));
    lv_refr_now(display);

    lv_timer_t *startup_refresh =
        lv_timer_create(startup_refresh_timer_cb, STARTUP_REFRESH_PERIOD_MS, display);
    ESP_ERROR_CHECK(startup_refresh ? ESP_OK : ESP_ERR_NO_MEM);
    lv_timer_set_repeat_count(startup_refresh, STARTUP_REFRESH_COUNT);
#if CONFIG_METER_AUTO_ROTATE
    lv_timer_t *rotation_timer =
        lv_timer_create(rotation_timer_cb, ROTATION_APPLY_PERIOD_MS, NULL);
    ESP_ERROR_CHECK(rotation_timer ? ESP_OK : ESP_ERR_NO_MEM);
#endif
    bsp_display_unlock();

    vTaskDelay(pdMS_TO_TICKS(STARTUP_REFRESH_PERIOD_MS + 100));
    ESP_ERROR_CHECK(bsp_display_brightness_set(meter_ui_initial_brightness()));

#if CONFIG_METER_AUTO_ROTATE || CONFIG_METER_MOTION_WAKE
    esp_err_t orientation_result = meter_orientation_start();
    if (orientation_result != ESP_OK) {
        ESP_LOGW(TAG,
                 "QMI8658 activity service unavailable; sensor-driven display features are disabled: %s",
                 esp_err_to_name(orientation_result));
    }
#endif

    esp_err_t battery_result = meter_battery_start(on_battery_snapshot, NULL);
    if (battery_result != ESP_OK) {
        ESP_LOGW(
            TAG, "Battery monitor unavailable; quota display continues: %s",
            esp_err_to_name(battery_result));
    }

#if CONFIG_METER_ACCOUNT_BUTTON_GPIO18 || CONFIG_METER_EXTERNAL_PREVIOUS_BUTTON_GPIO0
    esp_err_t buttons_result = meter_buttons_start(on_account_button, NULL);
    if (buttons_result != ESP_OK) {
        ESP_LOGW(TAG, "Account buttons unavailable: %s",
                 esp_err_to_name(buttons_result));
    }
#endif

    if (reset_error) {
        on_transport_link(METER_LINK_OFFLINE, NULL);
#if CONFIG_METER_OTA_ENABLED
        meter_ota_confirm_boot(false);
#endif
        return;
    }
#if CONFIG_METER_WIFI_STANDALONE
    const esp_err_t transport_result = meter_wifi_setup_start();
    on_transport_link(METER_LINK_OFFLINE, NULL);
#else
    const meter_transport_callbacks_t callbacks = {
        .on_snapshot = on_transport_snapshot,
        .on_link = on_transport_link,
        .on_setup = on_transport_setup,
        .context = NULL,
    };
    esp_err_t transport_result = meter_transport_start(&callbacks);
    if (transport_result != ESP_OK && transport_result != ESP_ERR_INVALID_STATE) {
        ESP_LOGE(TAG, "Transport start failed: %s", esp_err_to_name(transport_result));
        on_transport_link(METER_LINK_OFFLINE, NULL);
    }
#endif
#if CONFIG_METER_OTA_ENABLED
    meter_ota_confirm_boot(transport_result == ESP_OK);
#endif
}

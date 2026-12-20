#pragma once

#include <stdbool.h>

#include "lvgl.h"
#include "meter_battery_model.h"
#include "meter_display_preferences.h"
#include "usage_model.h"

typedef void (*meter_ui_recovery_callback_t)(void *context);
typedef bool (*meter_ui_motion_query_t)(void *context);
typedef bool (*meter_ui_save_display_t)(meter_display_preferences_t prefs);

void meter_ui_create(lv_display_t *display);
void meter_ui_configure_display(meter_display_preferences_t prefs,
                                meter_ui_save_display_t save, const char *version);
int meter_ui_initial_brightness(void);
/* Call under the display lock. Returns snprintf length (excluding NUL) for
 * S-START-END-CAP-ZONE-SECONDS-CLOCK-ACTIVE-MINUTES-CAP, all unpadded ASCII decimals.
 * Remote actions: schedule-S-START-END-CAP-ZONE, carousel-SECONDS and offline-MINUTES-CAP.
 * Each changes only its own settings; invalid/noncanonical input is rejected. */
int meter_ui_automation_state(char *dst, size_t size);
/* Call under the display lock. No network I/O or credential material. */
bool meter_ui_remote_action(const char *action);
const char *meter_ui_page_layout(void); // Read only while holding the UI lock.
int meter_ui_remote_state(char *dst, size_t size, const char *ack, bool ok);
void meter_ui_set_account_step(bool (*callback)(int));
void meter_ui_configure_key(const char *map, bool (*save)(const char *));
void meter_ui_key_release(bool held, uint32_t now);
void meter_ui_key_tick(uint32_t now);
void meter_ui_key_rotation(unsigned rotation);
void meter_ui_configure_reset(bool (*request_reset)(void), const char *boot_error);
void meter_ui_set_recovery_callback(meter_ui_recovery_callback_t callback,
                                    void *context);
void meter_ui_set_motion_query(meter_ui_motion_query_t query, void *context);
void meter_ui_render(
    const usage_snapshot_t *snapshot,
    const meter_battery_snapshot_t *battery);

/* Call with the LVGL lock held; companion reachability, independent of quota freshness. */
void meter_ui_connection(bool connected);

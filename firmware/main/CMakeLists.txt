set(ota_sources)
set(ota_key_args)
if(CONFIG_METER_OTA_ENABLED)
    if(NOT CONFIG_METER_OTA_RELEASE_URL OR NOT EXISTS "${METER_OTA_PUBLIC_KEY}")
        message(FATAL_ERROR "OTA needs a stable release URL and -DMETER_OTA_PUBLIC_KEY=/absolute/path/to/public.pem")
    endif()
    configure_file("${METER_OTA_PUBLIC_KEY}" "${CMAKE_CURRENT_BINARY_DIR}/meter_ota_public.pem" COPYONLY)
    list(APPEND ota_sources meter_ota_core.c meter_ota.c)
    list(APPEND ota_key_args EMBED_TXTFILES "${CMAKE_CURRENT_BINARY_DIR}/meter_ota_public.pem")
endif()

if(CONFIG_METER_WIFI_STANDALONE)
    list(APPEND ota_sources meter_wifi_setup.c meter_wifi_phone.c
         meter_codex_usage.c meter_codex_poll.c meter_codex_fetch.c
         meter_codex_https.c meter_codex_retry_after.c meter_codex_login.c
         meter_codex_account_worker.c meter_codex_account_store.c meter_codex_account_provider.c)
    set(phone_include "$ENV{IDF_PATH}/components/wifi_provisioning/proto-c")
endif()

if(CONFIG_METER_PHONE_SETTINGS)
    list(APPEND ota_sources meter_phone_access.c meter_phone_server.c)
endif()

if(NOT CONFIG_METER_TRANSPORT_WIFI)
    set(ble_source transport_ble_gatt.c)
    set(ble_component bt)
endif()

idf_component_register(
    SRCS
        "main.c"
        "meter_account_selection.c"
        "meter_activity_policy.c"
        "meter_battery.c"
        "meter_battery_policy.c"
        "meter_buttons.c"
        "meter_config.c"
        "meter_config_requirements.c"
        "meter_display.c"
        "meter_discovery.c"
        "meter_orientation.c"
        "meter_motion_policy.c"
        "meter_orientation_policy.c"
        "meter_phone_trust.c" # Every firmware variant must revoke remembered phones on factory reset.
        "meter_rotation.c"
        "meter_provisioning.c"
        "meter_setup_dns.c"
        "meter_ui.c"
        "meter_automation_store.c"
        "meter_glow_ring.c"
        "meter_ring_gradient.c"
        "fonts/meter_font_digits_84.c"
        "fonts/meter_font_euro_28.c"
        "meter_usb_setup.c"
        "meter_wifi_standalone.c"
        ${ble_source}
        "transport_manager.c"
        "transport_manager_policy.c"
        "transport_wifi_http.c"
        "usage_payload.c"
        ${ota_sources}
    ${ota_key_args}
    INCLUDE_DIRS "."
    PRIV_INCLUDE_DIRS ${phone_include}
    PRIV_REQUIRES wifi_provisioning protobuf-c esp-tls http_parser
    REQUIRES
        bootloader_support
        app_update
        ${ble_component}
        esp_app_format
        esp_driver_i2c
        esp_driver_usb_serial_jtag
        esp_event
        esp_http_client
        esp_http_server
        esp_netif
        esp_timer
        esp_wifi
        json
        mbedtls
        mdns
        nvs_flash
        waveshare__qmi8658
)

if(CONFIG_METER_PHONE_SETTINGS)
    foreach(asset phone.html phone.js settings.html settings.js styles.css)
        target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_LIST_DIR}/../../public/${asset}" TEXT)
    endforeach()
    target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_LIST_DIR}/../../public/tiles.webp" BINARY)
endif()

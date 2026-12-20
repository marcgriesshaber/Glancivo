cmake_minimum_required(VERSION 3.20)
project(codex_meter_ui_simulator LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

set(LV_BUILD_CONF_PATH "${CMAKE_CURRENT_LIST_DIR}/lv_conf.h" CACHE PATH "" FORCE)
set(CONFIG_LV_BUILD_DEMOS OFF CACHE BOOL "" FORCE)
set(CONFIG_LV_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(CONFIG_LV_USE_THORVG_INTERNAL OFF CACHE BOOL "" FORCE)

find_package(PkgConfig REQUIRED)
pkg_check_modules(SDL2 REQUIRED IMPORTED_TARGET sdl2)

include(FetchContent)
FetchContent_Declare(
    lvgl_source
    GIT_REPOSITORY https://github.com/lvgl/lvgl.git
    GIT_TAG 85aa60d18b3d5e5588d7b247abf90198f07c8a63 # v9.5.0
)
FetchContent_MakeAvailable(lvgl_source)
FetchContent_Declare(cjson_source GIT_REPOSITORY https://github.com/DaveGamble/cJSON.git
    GIT_TAG c859b25da02955fef659d658b8f324b5cde87be3 SOURCE_SUBDIR no-cmake-project)
FetchContent_MakeAvailable(cjson_source)
target_link_libraries(lvgl PUBLIC PkgConfig::SDL2)

add_executable(
    codex_meter_ui_simulator
    main.c
    ${cjson_source_SOURCE_DIR}/cJSON.c
    ../firmware/main/usage_payload.c
    ../firmware/main/meter_account_selection.c
    ../firmware/main/meter_ui.c
    ../firmware/main/meter_glow_ring.c
    ../firmware/main/meter_ring_gradient.c
    ../firmware/main/fonts/meter_font_digits_84.c
    ../firmware/main/fonts/meter_font_euro_28.c
    ../firmware/main/meter_activity_policy.c
    ../firmware/main/meter_battery_policy.c
)
target_include_directories(
    codex_meter_ui_simulator
    PRIVATE
        "${CMAKE_CURRENT_LIST_DIR}/compat"
        "${cjson_source_SOURCE_DIR}"
        "${CMAKE_CURRENT_LIST_DIR}/../firmware/main"
)
target_compile_definitions(codex_meter_ui_simulator PRIVATE METER_UI_SIMULATOR=1)
option(METER_SIMULATOR_STANDALONE "Render standalone Wi-Fi and OTA controls with fixtures" OFF)
if(METER_SIMULATOR_STANDALONE)
    target_compile_definitions(codex_meter_ui_simulator PRIVATE CONFIG_METER_WIFI_STANDALONE=1 CONFIG_METER_OTA_ENABLED=1)
endif()
if(MSVC)
    target_compile_options(
        codex_meter_ui_simulator
        PRIVATE "/FI${CMAKE_CURRENT_LIST_DIR}/compat/sdkconfig.h"
    )
else()
    target_compile_options(
        codex_meter_ui_simulator
        PRIVATE "-include${CMAKE_CURRENT_LIST_DIR}/compat/sdkconfig.h"
    )
endif()
target_link_libraries(
    codex_meter_ui_simulator
    PRIVATE
        lvgl
        PkgConfig::SDL2
)

if(MSVC)
    target_compile_options(codex_meter_ui_simulator PRIVATE /W4)
else()
    target_compile_options(
        codex_meter_ui_simulator
        PRIVATE -Wall -Wextra -Wpedantic
    )
endif()

option(METER_SIMULATOR_PHONE_SETTINGS "Render companion Phone settings with synthetic fixtures" OFF)
if(METER_SIMULATOR_PHONE_SETTINGS)
    target_compile_definitions(codex_meter_ui_simulator PRIVATE CONFIG_METER_PHONE_SETTINGS=1)
endif()

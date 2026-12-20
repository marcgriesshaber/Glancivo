cmake_minimum_required(VERSION 3.16)
project(meter_firmware_host_tests C)

enable_testing()

add_executable(phone_access_test phone_access_test.c ../main/meter_phone_access.c)
target_include_directories(phone_access_test PRIVATE ../main)
target_compile_features(phone_access_test PRIVATE c_std_11)
add_test(NAME phone_access COMMAND phone_access_test)

add_executable(
    orientation_policy_test
    orientation_policy_test.c
    ../main/meter_orientation_policy.c
    ../main/meter_rotation.c
)
target_include_directories(orientation_policy_test PRIVATE ../main)
target_compile_features(orientation_policy_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(orientation_policy_test PRIVATE /W4 /WX)
else()
    target_compile_options(orientation_policy_test PRIVATE -Wall -Wextra -Werror)
endif()

add_test(NAME orientation_policy COMMAND orientation_policy_test)

add_executable(
    battery_policy_test
    battery_policy_test.c
    ../main/meter_battery_policy.c
)
target_include_directories(battery_policy_test PRIVATE ../main)
target_compile_features(battery_policy_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(battery_policy_test PRIVATE /W4 /WX)
else()
    target_compile_options(battery_policy_test PRIVATE -Wall -Wextra -Werror)
endif()

add_test(NAME battery_policy COMMAND battery_policy_test)

add_executable(
    transport_manager_policy_test
    transport_manager_policy_test.c
    ../main/transport_manager_policy.c
)
target_include_directories(
    transport_manager_policy_test PRIVATE ../main stubs
)
target_compile_features(transport_manager_policy_test PRIVATE c_std_11)

add_executable(
    meter_config_requirements_test
    meter_config_requirements_test.c
    ../main/meter_config_requirements.c
)
target_include_directories(meter_config_requirements_test PRIVATE ../main)
target_compile_features(meter_config_requirements_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(transport_manager_policy_test PRIVATE /W4 /WX)
    target_compile_options(meter_config_requirements_test PRIVATE /W4 /WX)
else()
    target_compile_options(transport_manager_policy_test PRIVATE -Wall -Wextra -Werror)
    target_compile_options(meter_config_requirements_test PRIVATE -Wall -Wextra -Werror)
endif()

add_test(NAME transport_manager_policy COMMAND transport_manager_policy_test)
add_test(NAME meter_config_requirements COMMAND meter_config_requirements_test)

add_executable(
    activity_policy_test
    activity_policy_test.c
    ../main/meter_activity_policy.c
)
target_include_directories(activity_policy_test PRIVATE ../main)
target_compile_features(activity_policy_test PRIVATE c_std_11)

add_executable(
    motion_policy_test
    motion_policy_test.c
    ../main/meter_motion_policy.c
)
target_include_directories(motion_policy_test PRIVATE ../main)
target_compile_features(motion_policy_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(activity_policy_test PRIVATE /W4 /WX)
    target_compile_options(motion_policy_test PRIVATE /W4 /WX)
else()
    target_compile_options(activity_policy_test PRIVATE -Wall -Wextra -Werror)
    target_compile_options(motion_policy_test PRIVATE -Wall -Wextra -Werror)
endif()

add_test(NAME activity_policy COMMAND activity_policy_test)
add_test(NAME motion_policy COMMAND motion_policy_test)

add_executable(display_preferences_test display_preferences_test.c)
target_include_directories(display_preferences_test PRIVATE ../main)
target_compile_features(display_preferences_test PRIVATE c_std_11)
add_test(NAME display_preferences COMMAND display_preferences_test)
add_executable(meter_key_test meter_key_test.c)
target_include_directories(meter_key_test PRIVATE ../main)
target_compile_features(meter_key_test PRIVATE c_std_11)
add_test(NAME gpio18_shortcuts COMMAND meter_key_test)

add_executable(
    account_selection_test
    account_selection_test.c
    ../main/meter_account_selection.c
)
target_include_directories(account_selection_test PRIVATE ../main stubs)
target_compile_features(account_selection_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(account_selection_test PRIVATE /W4 /WX)
else()
    target_compile_options(account_selection_test PRIVATE -Wall -Wextra -Werror)
endif()

add_test(NAME account_selection COMMAND account_selection_test)

add_executable(
    ring_gradient_test
    ring_gradient_test.c
    ../main/meter_ring_gradient.c
)
target_include_directories(ring_gradient_test PRIVATE ../main)
target_compile_features(ring_gradient_test PRIVATE c_std_11)

if(MSVC)
    target_compile_options(ring_gradient_test PRIVATE /W4 /WX)
else()
    target_compile_options(ring_gradient_test PRIVATE -Wall -Wextra -Werror)
    target_link_libraries(ring_gradient_test PRIVATE m)
endif()

add_test(NAME ring_gradient COMMAND ring_gradient_test)

add_executable(automation_test automation_test.c)
target_include_directories(automation_test PRIVATE ../main)
target_compile_features(automation_test PRIVATE c_std_11)
if(NOT MSVC)
    target_compile_options(automation_test PRIVATE -Wall -Wextra -Werror)
endif()
add_test(NAME automation COMMAND automation_test)

add_executable(automation_store_test automation/store_test.c ../main/meter_automation_store.c)
target_include_directories(automation_store_test PRIVATE ../main automation)
target_compile_features(automation_store_test PRIVATE c_std_11)
if(NOT MSVC)
    target_compile_options(automation_store_test PRIVATE -Wall -Wextra -Werror)
endif()
add_test(NAME automation_store COMMAND automation_store_test)

add_executable(widgets_test widgets_test.c)
target_include_directories(widgets_test PRIVATE ../main)
target_compile_features(widgets_test PRIVATE c_std_11)
# Assertions are part of this test even in Release builds.
if(MSVC)
    target_compile_options(widgets_test PRIVATE /UNDEBUG)
else()
    target_compile_options(widgets_test PRIVATE -UNDEBUG -Wall -Wextra -Werror)
endif()
add_test(NAME source_widgets COMMAND widgets_test)

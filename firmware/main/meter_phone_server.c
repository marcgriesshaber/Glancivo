/* Temporary HTTP endpoint for one phone on trusted home Wi-Fi. */
#include "meter_phone_server.h"
#include "meter_key.h"
#include "meter_display_preferences.h"
#include "meter_github.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_err.h"
#include "esp_heap_caps.h"
#include "freertos/idf_additions.h"
#include "esp_lv_adapter.h"
#include "cJSON.h"
#include "esp_app_desc.h"
#include "esp_http_server.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lwip/sockets.h"
#include "mbedtls/platform_util.h"
#include "meter_config.h"
#include "meter_phone_access.h"
#include "meter_phone_trust.h"
#include "meter_ui.h"

#define COOKIE "meterphone="
#define TRUST_COOKIE "metertrusted="
#define ASSET(name) extern const char name[] asm("_binary_" #name "_start")
ASSET(phone_html);
ASSET(phone_js);
ASSET(settings_html);
ASSET(settings_js);
ASSET(styles_css);
ASSET(tiles_webp);
extern const char tiles_webp_end[] asm("_binary_tiles_webp_end");
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
static meter_phone_access_t access_state;
static bool worker, wanted, reopen, pin_login;
// Both stacks compete with Wi-Fi and the display DMA buffer for contiguous internal RAM.
#define PHONE_STACK_CAPS (MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT)
static char address[16];
static const char *notice = "Open phone settings to start.";
static int64_t seconds(void) { return esp_timer_get_time() / 1000000; }
/* Availability is independent of which pages the companion rendered. Expire
 * it after missed polls so an unreachable companion cannot authorize additions. */
#define SOURCE_KEYS "EIJLGUVNO" METER_GRAFANA_METRIC_KEYS
static char source_keys[sizeof(SOURCE_KEYS)];
typedef char metric_names_t[sizeof(METER_GRAFANA_METRIC_KEYS)-1][21];
static metric_names_t metric_names;
static int64_t source_deadline;
void meter_phone_sources_receive(const char *catalog)
{
    // Both receive and snapshot run under the UI lock. Fail closed on malformed input.
    source_deadline = 0;
    if (!catalog) return;
    size_t n = strcspn(catalog, "|");
    if (n >= sizeof(source_keys)) return;
    memcpy(source_keys, catalog, n);
    source_keys[n] = 0;
    for (const char *p = source_keys; *p; ++p)
        if (!strchr(SOURCE_KEYS, *p) || strchr(p + 1, *p)) return;
    memset(metric_names, 0, sizeof(metric_names));
    const char *ids = METER_GRAFANA_METRIC_KEYS;
    for (const char *p = catalog + n; *p; ) {
        ++p;
        const char *id = strchr(ids, *p);
        if (!*p || !id || !strchr(source_keys, *p)) return;
        ++p;
        size_t len = strcspn(p, "|");
        if (!len || len > 20 || metric_names[id-ids][0]) return;
        memcpy(metric_names[id-ids], p, len);
        p += len;
    }
    source_deadline = seconds() + 120;
}
static void sources_snapshot(char out[METER_ORDER_SIZE])
{
    snprintf(out, METER_ORDER_SIZE, "%s", seconds() < source_deadline ? source_keys : "");
}
static bool layout_action(const char *action, const char *current, const char *keys,
                          const meter_github_t *gh)
{
    if (strncmp(action, "pages-", 6)) return true;
    const char *next = action + 6;
    if (!meter_order_valid(next) || !meter_order_valid(current)) return false;
    bool github = !strcmp(gh->state, "connected") || !strcmp(gh->state, "cached");
    for (const char *p = next; *p; ++p) {
        if (strchr(current, *p) || strchr("rb", *p)) continue;
        if (strchr("pvi" METER_GITHUB_EXTRA, *p)) {
            if (!github) return false;
        } else if (strchr(SOURCE_KEYS, *p) && !strchr(keys, *p)) return false;
    }
    return true;
}
static void expire_locked(int64_t now)
{
    if (access_state.phase != PHONE_CLOSED && now >= access_state.deadline) {
        meter_phone_close(&access_state);
        wanted = false;
        notice = "Access expired. Open again for a new code.";
    }
}
static void hex(char dst[65], const uint8_t src[32])
{
    static const char digits[] = "0123456789abcdef";
    for (int i = 0; i < 32; i++) {
        dst[i * 2] = digits[src[i] >> 4];
        dst[i * 2 + 1] = digits[src[i] & 15];
    }
    dst[64] = 0;
}
static bool decode(const char *text, uint8_t out[32])
{
    if (strlen(text) != 64)
        return false;
    for (unsigned i = 0; i < 64; i++) {
        unsigned char c = text[i];
        int v = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
        if (v < 0)
            return false;
        if (i % 2)
            out[i / 2] |= (uint8_t)v;
        else
            out[i / 2] = (uint8_t)(v << 4);
    }
    return true;
}
static bool station(char ip[16])
{
    wifi_mode_t mode;
    esp_netif_ip_info_t info;
    esp_netif_t *net = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF");
    if (!net || esp_wifi_get_mode(&mode) != ESP_OK || mode != WIFI_MODE_STA || !esp_netif_is_netif_up(net) ||
        esp_netif_get_ip_info(net, &info) != ESP_OK || !info.ip.addr)
        return false;
    snprintf(ip, 16, IPSTR, IP2STR(&info.ip));
    return true;
}
static bool on_station_socket(httpd_req_t *r, const char *ip)
{
    struct sockaddr_storage local = {0};
    socklen_t len = sizeof(local);
    if (getsockname(httpd_req_to_sockfd(r), (struct sockaddr *)&local, &len) != 0)
        return false;
    uint32_t expected = inet_addr(ip);
    if (local.ss_family == AF_INET)
        return ((struct sockaddr_in *)&local)->sin_addr.s_addr == expected;
#if defined(AF_INET6) && (!defined(ESP_PLATFORM) || CONFIG_LWIP_IPV6)
    if (local.ss_family == AF_INET6) {
        const struct in6_addr *v6 = &((struct sockaddr_in6 *)&local)->sin6_addr;
        return IN6_IS_ADDR_V4MAPPED(v6) && !memcmp(v6->s6_addr + 12, &expected, sizeof(expected));
    }
#endif
    return false;
}
static bool permitted(httpd_req_t *r)
{
    char h[32], ip[16], origin[48], expected[48];
    if (!station(ip) || strcmp(ip, address) || !on_station_socket(r, ip) ||
        httpd_req_get_hdr_value_str(r, "Host", h, sizeof(h)) != ESP_OK || strcmp(h, ip))
        return false;
    if (r->method != HTTP_POST)
        return true;
    snprintf(expected, sizeof(expected), "http://%s", ip);
    return httpd_req_get_hdr_value_str(r, "Origin", origin, sizeof(origin)) == ESP_OK &&
           !strcmp(origin, expected) &&
           httpd_req_get_hdr_value_str(r, "X-Meter-Dashboard", h, sizeof(h)) == ESP_OK && !strcmp(h, "1");
}
static bool cookie(httpd_req_t *r, const char *name, uint8_t out[32])
{
    char buf[512];
    if (httpd_req_get_hdr_value_str(r, "Cookie", buf, sizeof(buf)) != ESP_OK)
        return false;
    bool found = false;
    char *save = NULL;
    for (char *p = strtok_r(buf, ";", &save); p; p = strtok_r(NULL, ";", &save)) {
        while (*p == ' ')
            ++p;
        if (!strncmp(p, name, strlen(name))) {
            if (found || !decode(p + strlen(name), out))
                return false;
            found = true;
        }
    }
    return found;
}
static esp_err_t deny(httpd_req_t *r)
{
    httpd_resp_set_status(r, "403 Forbidden");
    return httpd_resp_sendstr(r, "Access unavailable. Scan a new code on the display.");
}
static bool authorized(const uint8_t session[32])
{
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    expire_locked(now);

    bool ok = meter_phone_allowed(&access_state, now, session);
    portEXIT_CRITICAL(&lock);
    return ok;
}
static esp_err_t issue_cookie(httpd_req_t *r, const uint8_t token[32], bool persistent)
{
    char text[65], header[192];
    hex(text, token);
    snprintf(header, sizeof(header), "%s%s; HttpOnly; SameSite=Strict; Path=%s",
             persistent ? TRUST_COOKIE : COOKIE, text, persistent ? "/phone/resume; Max-Age=2592000" : "/");
    httpd_resp_set_hdr(r, "Set-Cookie", header);
    httpd_resp_set_type(r, "application/json");
    return httpd_resp_sendstr(r, "{}");
}
static esp_err_t claim(httpd_req_t *r)
{
    char body[5] = {0};
    uint8_t session[32];
    size_t used = 0;
    if (r->content_len != 4)
        return deny(r);
    while (used < 4) {
        int n = httpd_req_recv(r, body + used, 4 - used);
        if (n <= 0)
            return ESP_FAIL;
        used += n;
    }

    esp_fill_random(session, 32);
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    bool ok = meter_phone_claim(&access_state, now, body, session);
    if (ok) pin_login = true;
    if (!ok && access_state.phase == PHONE_CLOSED && wanted) {
        wanted = false;
        notice = "Access closed. Reopen for a new PIN.";
    }
    portEXIT_CRITICAL(&lock);
    if (!ok)
        return deny(r);
    return issue_cookie(r, session, false);
}
static esp_err_t resume(httpd_req_t *r)
{
    uint8_t token[32], session[32];
    if (!cookie(r, TRUST_COOKIE, token) || !meter_phone_trust_valid(token)) return deny(r);
    esp_fill_random(session, sizeof(session));
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    bool ok = wanted && meter_phone_resume(&access_state, now, session);
    if (ok) pin_login = false;
    portEXIT_CRITICAL(&lock);
    return ok ? issue_cookie(r, session, false) : deny(r);
}
static esp_err_t remember(httpd_req_t *r, const uint8_t session[32])
{
    /* Serialize enrollment with the physical Forget button; never persist a PIN. */
    if (esp_lv_adapter_lock(150) != ESP_OK) return deny(r);
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    bool ok = pin_login && meter_phone_allowed(&access_state, now, session);
    if (ok) pin_login = false;
    portEXIT_CRITICAL(&lock);
    uint8_t token[32];
    if (ok) {
        esp_fill_random(token, sizeof(token));
        ok = meter_phone_trust_save(token);
    }
    esp_lv_adapter_unlock();
    return ok ? issue_cookie(r, token, true) : deny(r);
}
/* The automation wire format is canonical, unpadded ASCII, never locale data. */
static bool automation_parse(const char *text, int v[10])
{
    const int maximum[10] = {1, 1439, 1439, 100, 1561, 3600, 1, 1, 1440, 100};
    for (int i = 0; i < 10; ++i) {
        size_t digits = strspn(text, "0123456789");
        if (!digits || digits > 4 || (digits > 1 && *text == '0') ||
            text[digits] != (i == 9 ? '\0' : '-')) return false;
        v[i] = atoi(text);
        if (v[i] > maximum[i]) return false;
        text += digits + 1;
    }
    return v[1] != v[2] && v[3] >= 5 && (v[5] == 0 || v[5] >= 3) && v[9] >= 5;
}

static bool automation_action(const char *action, bool capable)
{
    int v[10];
    char text[48];
    if (!strncmp(action, "schedule-", 9)) {
        int n = snprintf(text, sizeof(text), "%s-0-0-0-0-10", action + 9);
        return capable && n > 0 && (size_t)n < sizeof(text) && automation_parse(text, v);
    }
    if (!strncmp(action, "offline-", 8)) {
        int n = snprintf(text, sizeof(text), "0-0-1-5-0-0-0-0-%s", action + 8);
        return capable && n > 0 && (size_t)n < sizeof(text) && automation_parse(text, v);
    }
    if (!strncmp(action, "carousel-", 9)) {
        const char *value = action + 9;
        size_t n = strspn(value, "0123456789");
        return capable && n > 0 && n <= 4 && !value[n] && (n == 1 || *value != '0') &&
               (atoi(value) == 0 || (atoi(value) >= 3 && atoi(value) <= 3600));
    }
    return true; /* Other actions retain the runtime's existing validation. */
}

static esp_err_t settings(httpd_req_t *r, const uint8_t session[32])
{

    if (esp_lv_adapter_lock(150) != ESP_OK) {
        httpd_resp_set_status(r, "503 Service Unavailable");
        return httpd_resp_sendstr(r, "Display busy. Try again.");
    }
    if (!authorized(session)) {
        esp_lv_adapter_unlock();
        return deny(r);
    }
    bool ok = true;
    char report[128 + METER_ORDER_SIZE], automation[48];
    int av[10];
    int an = meter_ui_automation_state(automation, sizeof(automation));
    bool automation_ok = an > 0 && (size_t)an < sizeof(automation) &&
                         automation[an] == 0 && strlen(automation) == (size_t)an && automation_parse(automation, av);
    meter_github_t gh = {0};
    int n = -1;
    char keys[METER_ORDER_SIZE];
    metric_names_t names;
    sources_snapshot(keys);
    if (r->method == HTTP_POST) {
        char query[64 + METER_ORDER_SIZE], id[12], action[6 + METER_ORDER_SIZE];
        ok = httpd_req_get_url_query_str(r, query, sizeof(query)) == ESP_OK &&
             httpd_query_key_value(query, "id", id, sizeof(id)) == ESP_OK && !strcmp(id, "local") &&
             httpd_query_key_value(query, "action", action, sizeof(action)) == ESP_OK &&
             automation_action(action, automation_ok) && layout_action(action, meter_ui_page_layout(), keys, meter_github_view()) &&
             meter_ui_remote_action(action);
    } else {
        n = meter_ui_remote_state(report, sizeof(report), "-", true);
        gh = *meter_github_view();
        memcpy(names, metric_names, sizeof(names));
    }
    esp_lv_adapter_unlock();
    if (!ok) {
        httpd_resp_set_status(r, "409 Conflict");
        return httpd_resp_sendstr(r, "The display could not apply this setting.");
    }
    httpd_resp_set_type(r, "application/json");
    if (r->method == HTTP_POST)
        return httpd_resp_sendstr(r, "{}");
    /* Bound every numeric token before conversion, including malformed firmware reports. */
    if (n <= 0 || (size_t)n >= sizeof(report) || report[n] != '\0' || strlen(report) != (size_t)n)
        return ESP_FAIL;
    int values[6];
    char *tail = report;
    for (int i = 0; i < 6; i++) {
        size_t digits = strspn(tail, "0123456789");
        if (!digits || digits > (i == 0 || i == 3 ? 3 : 2) || tail[digits] != ':')
            return ESP_FAIL;
        values[i] = atoi(tail);
        tail += digits + 1;
    }
    int b = values[0], night = values[1], dim = values[2], flags = values[3],
        index = values[4], count = values[5];
    if (b < 5 || b > 100 || night > 1 || dim > 1 || flags > 127 || (flags & 96) == 32 || index > count ||
        (index == 0) != (count == 0) || strncmp(tail, "-:1:", 4))
        return ESP_FAIL;
    tail += 4;
    char *bindings = NULL;
    char *pages = strchr(tail, ':');
    if (pages) {
        *pages++ = '\0';
        bindings = strchr(pages, ':');
        if (bindings) {
            *bindings++ = '\0';
            if (!meter_key_valid(bindings)) return ESP_FAIL;
        }
        if (!meter_order_valid(pages))
            return ESP_FAIL;
    }
    size_t ota_len = strlen(tail);
    if (!ota_len || ota_len > 80 || strspn(tail, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .?!-") != ota_len)
        return ESP_FAIL;
    cJSON *root = cJSON_CreateObject(), *devices = cJSON_AddArrayToObject(root, "devices"),
          *d = cJSON_CreateObject();
    if (!root || !devices || !d) {
        cJSON_Delete(root);
        cJSON_Delete(d);
        return ESP_ERR_NO_MEM;
    }
    cJSON *sources = cJSON_AddObjectToObject(root, "sources");
    cJSON *metrics = cJSON_AddObjectToObject(root, "grafanaMetrics");
    if (!sources || !metrics) { cJSON_Delete(root); cJSON_Delete(d); return ESP_ERR_NO_MEM; }
    const char *ids[] = {"agents", "grafana", "trello", "azure", "aws"};
    const char *groups[] = {"EIJL", "G" METER_GRAFANA_METRIC_KEYS, "UV", "N", "O"};
    for (unsigned i = 0; i < 5; ++i)
        cJSON_AddStringToObject(sources, ids[i], strpbrk(keys, groups[i]) ? "connected" : "off");
    for (unsigned i = 0; METER_GRAFANA_METRIC_KEYS[i]; ++i) {
        char key[2] = {METER_GRAFANA_METRIC_KEYS[i], 0};
        if (!strchr(keys, key[0])) continue;
        cJSON *metric = cJSON_AddObjectToObject(metrics, key);
        if (!metric) { cJSON_Delete(root); cJSON_Delete(d); return ESP_ERR_NO_MEM; }
        if (!names[i][0]) snprintf(names[i], sizeof(names[i]), "Metric %u", i + 1);
        cJSON_AddStringToObject(metric, "name", names[i]);
    }
    cJSON_AddItemToArray(devices, d);
    cJSON_AddStringToObject(d, "id", "local");
    if (pages) cJSON_AddNumberToObject(d, "widgets", 9);
    if (*gh.state || (pages && strpbrk(pages, "pvi" METER_GITHUB_EXTRA))) {
        cJSON *account = cJSON_AddObjectToObject(d, "github");
        if (!account) { cJSON_Delete(root); return ESP_ERR_NO_MEM; }
        cJSON_AddStringToObject(account, "state", *gh.state ? gh.state : "error");
        if (*gh.login) cJSON_AddStringToObject(account, "login", gh.login);
        if (gh.authenticated) cJSON_AddBoolToObject(account, "authenticated", true);
        if (*gh.code) cJSON_AddStringToObject(account, "code", gh.code);
    }
    if (automation_ok) {
        cJSON *a = cJSON_AddObjectToObject(d, "automation");
        if (!a) { cJSON_Delete(root); return ESP_ERR_NO_MEM; }
        cJSON_AddBoolToObject(a, "enabled", av[0]);
        cJSON_AddNumberToObject(a, "start", av[1]);
        cJSON_AddNumberToObject(a, "end", av[2]);
        cJSON_AddNumberToObject(a, "cap", av[3]);
        cJSON_AddNumberToObject(a, "zone", av[4]);
        cJSON_AddNumberToObject(a, "seconds", av[5]);
        cJSON_AddBoolToObject(a, "clock", av[6]);
        cJSON_AddBoolToObject(a, "active", av[7]);
        cJSON_AddNumberToObject(a, "minutes", av[8]);
        cJSON_AddNumberToObject(a, "offlineCap", av[9]);
    }
    cJSON_AddStringToObject(d, "address", address);
    cJSON_AddBoolToObject(d, "online", true);
    cJSON_AddNumberToObject(d, "brightness", b);
    cJSON_AddBoolToObject(d, "night", night);
    cJSON_AddBoolToObject(d, "autoDim", dim);
    cJSON_AddNumberToObject(d, "flags", flags);
    cJSON_AddNumberToObject(d, "index", index);
    cJSON_AddNumberToObject(d, "count", count);
    cJSON_AddStringToObject(d, "ota", tail);
    if (bindings) cJSON_AddStringToObject(d, "bindings", bindings);
    if (pages)
        cJSON_AddStringToObject(d, "pages", pages);
    cJSON_AddStringToObject(d, "release", esp_app_get_description()->version);
    char *json = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (!json)
        return ESP_ERR_NO_MEM;
    esp_err_t ret = httpd_resp_sendstr(r, json);
    cJSON_free(json);
    return ret;
}
struct route {
    const char *uri;
    httpd_method_t method;
    const char *type, *asset;
    bool protected;
    const char *asset_end; /* Binary assets have no text terminator. */
};
static const struct route routes[] = {{"/phone", HTTP_GET, "text/html", phone_html, false},
                                      {"/phone.js", HTTP_GET, "text/javascript", phone_js, false},
                                      {"/styles.css", HTTP_GET, "text/css", styles_css, false},
                                      {"/phone/settings", HTTP_GET, "text/html", settings_html, true},
                                      {"/settings.js", HTTP_GET, "text/javascript", settings_js, true},
                                      {"/tiles.webp", HTTP_GET, "image/webp", tiles_webp, true, tiles_webp_end},
                                      {"/phone/claim", HTTP_POST},
                                      {"/phone/resume", HTTP_POST},
                                      {"/phone/remember", HTTP_POST},
                                      {"/phone/end", HTTP_POST},
                                      {"/api/display-settings", HTTP_GET},
                                      {"/api/display-settings", HTTP_POST}};
static esp_err_t handle(httpd_req_t *r)
{
    const struct route *t = r->user_ctx;
    httpd_resp_set_hdr(r, "Cache-Control", "no-store");
    httpd_resp_set_hdr(r, "Referrer-Policy", "no-referrer");
    httpd_resp_set_hdr(r, "X-Content-Type-Options", "nosniff");
    httpd_resp_set_hdr(
        r, "Content-Security-Policy",
        "default-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if (!permitted(r))
        return deny(r);
    uint8_t session[32] = {0};
    bool ok = cookie(r, COOKIE, session) && authorized(session);
    if (t->asset) {
        if (t->protected && !ok)
            return deny(r);
        httpd_resp_set_type(r, t->type);
        if (t->asset_end) {
            size_t length = t->asset_end - t->asset;
            if (r->content_len || !length || length > 256 * 1024)
                return deny(r);
            return httpd_resp_send(r, t->asset, length);
        }
        return httpd_resp_sendstr(r, t->asset);
    }
    if (!strcmp(t->uri, "/phone/claim"))
        return claim(r);
    if (!strcmp(t->uri, "/phone/resume")) {
        if (ok) return httpd_resp_sendstr(r, "{}"); /* reload in the same live session */
        return resume(r);
    }
    if (!ok)
        return deny(r);
    httpd_resp_set_type(r, "application/json");
    if (!strcmp(t->uri, "/phone/remember")) return remember(r, session);

    if (!strcmp(t->uri, "/phone/end")) {
        meter_phone_cancel();
        httpd_resp_set_hdr(r, "Set-Cookie", COOKIE "; Max-Age=0; HttpOnly; SameSite=Strict; Path=/");
        return httpd_resp_sendstr(r, "{}");
    }
    return settings(r, session);
}
static const char *serve_once(void)
{
    char ip[16];
    meter_config_t cfg = {0};
    httpd_handle_t server = NULL;
    const char *error = "Pair the display and connect to home Wi-Fi first.";
    bool ready = station(ip) && meter_config_load(&cfg) == ESP_OK && meter_config_is_complete(&cfg);
    mbedtls_platform_zeroize(&cfg, sizeof(cfg));

    if (!ready)
        goto done;
    error = "Could not open phone settings. Close and retry.";
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.max_req_hdr_len = 2048;
    config.max_resp_headers = 10;
    config.max_uri_handlers = sizeof(routes) / sizeof(routes[0]);
    config.max_open_sockets = 3;
    config.lru_purge_enable = true;
    config.stack_size = 8192;
    config.task_caps = PHONE_STACK_CAPS;
    memcpy(address, ip, sizeof(address));
    if (httpd_start(&server, &config) != ESP_OK)
        goto done;
    for (size_t i = 0; i < sizeof(routes) / sizeof(routes[0]); i++) {
        httpd_uri_t u = {.uri = routes[i].uri,
                         .method = routes[i].method,
                         .handler = handle,
                         .user_ctx = (void *)&routes[i]};
        if (httpd_register_uri_handler(server, &u) != ESP_OK)
            goto done;
    }
    char pin[5];
    snprintf(pin, sizeof(pin), "%04u", (unsigned)(esp_random() % 10000));
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    if (wanted)
        meter_phone_open(&access_state, now, pin);
    portEXIT_CRITICAL(&lock);
    mbedtls_platform_zeroize(pin, sizeof(pin));
    error = NULL;
    for (;;) {
        char current[16];
        bool same = station(current) && !strcmp(current, ip);
        now = seconds();
        portENTER_CRITICAL(&lock);
        expire_locked(now);
        bool keep = wanted && same && access_state.phase != PHONE_CLOSED;
        if (!keep)
            meter_phone_close(&access_state);
        portEXIT_CRITICAL(&lock);
        if (!keep)
            break;
        vTaskDelay(pdMS_TO_TICKS(250));
    }
done:
    if (server)
        httpd_stop(server);
    return error;
}

static void serve(void *arg)
{
    (void)arg;
    for (;;) {
        const char *error = serve_once();
        portENTER_CRITICAL(&lock);
        meter_phone_close(&access_state);
        if (error && wanted)
            notice = error;
        // A new physical open during httpd_stop must get a fresh grant.
        worker = wanted = reopen;
        reopen = false;
        bool restart = worker;
        portEXIT_CRITICAL(&lock);
        if (!restart)
            break;
    }
    vTaskDeleteWithCaps(xTaskGetCurrentTaskHandle());
}
void meter_phone_begin(void)
{
    portENTER_CRITICAL(&lock);
    bool start = !worker;
    if (start || !wanted) {
        reopen = !start;
        if (start)
            worker = wanted = true;
        notice = "Opening phone settings...";
    }
    portEXIT_CRITICAL(&lock);
    if (start && xTaskCreateWithCaps(serve, "phone-settings", 6144, NULL, 4, NULL, PHONE_STACK_CAPS) != pdPASS) {
        portENTER_CRITICAL(&lock);
        worker = wanted = false;
        notice = "Not enough memory. Close and retry.";
        portEXIT_CRITICAL(&lock);
    }
}
void meter_phone_cancel(void)
{
    portENTER_CRITICAL(&lock);
    wanted = reopen = false;
    meter_phone_close(&access_state);
    notice = "Phone access ended.";
    portEXIT_CRITICAL(&lock);
}
void meter_phone_status(char url[160], char code[5], char message[96])
{
    meter_phone_access_t state;
    char ip[16] = {0};
    int64_t now = seconds();
    portENTER_CRITICAL(&lock);
    expire_locked(now);
    state = access_state;
    const char *msg = notice;
    if (state.phase != PHONE_CLOSED)
        memcpy(ip, address, sizeof(ip));
    memcpy(code, state.pin, sizeof(state.pin));
    portEXIT_CRITICAL(&lock);
    url[0] = 0;
    if (state.phase == PHONE_QR) {
        snprintf(url, 160, "http://%s/phone", ip);
        msg = "Scan and enter this PIN on your phone.";
    }

    if (state.phase == PHONE_ACTIVE)
        msg = "Phone connected. Access ends in 10 minutes.";
    snprintf(message, 96, "%s", msg);
    mbedtls_platform_zeroize(&state, sizeof(state));
}
void meter_phone_forget(void)
{
    meter_phone_cancel();
    bool ok = meter_phone_trust_clear();
    portENTER_CRITICAL(&lock);
    notice = ok ? "Saved phones forgotten." : "Could not forget phones. Try again.";
    portEXIT_CRITICAL(&lock);
}

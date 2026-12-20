/* Include the unchanged production translation unit to reach its static handler.
 * No production visibility, routing, authorization or state logic is replaced. */
#include "host.h"
#include <assert.h>
#include <unistd.h>
#define getsockname fake_getsockname
static int fake_getsockname(int fd, struct sockaddr *out, socklen_t *len)
{
    (void)fd;
    struct sockaddr_in local = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    memcpy(out, &local, sizeof(local));
    *len = sizeof(local);
    return 0;
}
#include "../../main/meter_phone_server.c"
static meter_github_t gh_fixture;
const meter_github_t *meter_github_view(void) { return &gh_fixture; }
#undef getsockname
int64_t test_now = 100;
char header_values[16][512];
static int reads, actions, brightness = 65, listener, checks;
static const char *report_override;
static const char *layout = "rb";
static bool legacy_report;
static esp_err_t expected_result = ESP_OK;
/* Synthetic storage boundary only: production routes/access remain unchanged.
 * Expiry and revocation are fixture outcomes, not NVS/clock implementation tests. */
static uint8_t trusted_token[32];
static bool trust_present;
static int64_t trust_deadline;
static unsigned trust_saves, trust_clears;
bool meter_phone_trust_valid(const uint8_t token[32])
{
    return trust_present && test_now < trust_deadline && !memcmp(token, trusted_token, 32);
}
bool meter_phone_trust_save(const uint8_t token[32])
{
    memcpy(trusted_token, token, 32);
    trust_present = true;
    trust_deadline = test_now + 2592000;
    trust_saves++;
    return true;
}
bool meter_phone_trust_clear(void)
{
    memset(trusted_token, 0, sizeof(trusted_token));
    trust_present = false;
    trust_clears++;
    return true;
}
/* Production display action; deliberately not replaced with a host stub. */
extern void meter_phone_forget(void);
#define CHECK(x)                                                                                             \
    do {                                                                                                     \
        checks++;                                                                                            \
        if (!(x)) {                                                                                          \
            fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #x);                                             \
            exit(1);                                                                                         \
        }                                                                                                    \
    } while (0)
esp_err_t meter_config_load(meter_config_t *c)
{
    memset(c, 0, sizeof(*c));
    return ESP_OK;
}
bool meter_config_is_complete(const meter_config_t *c)
{
    (void)c;
    return true;
}
static char last_automation_action[48];
static const char *automation_report = "1-1320-420-20-0-15-1-0-0-10";
int meter_ui_automation_state(char *d, size_t n)
{
    return snprintf(d, n, "%s", automation_report);
}
const char *meter_ui_page_layout(void) { return legacy_report ? "" : layout; }
int meter_ui_remote_state(char *d, size_t n, const char *a, bool ok)
{
    (void)a;
    (void)ok;
    reads++;
    if (report_override) return snprintf(d, n, "%s", report_override);
    return snprintf(d, n, "%d:0:1:0:1:1:-:1:idle%s%s", brightness,
                    legacy_report ? "" : ":", legacy_report ? "" : layout);
}
bool meter_ui_remote_action(const char *a)
{
    actions++;
    if (!strncmp(a, "schedule-", 9) || !strncmp(a, "carousel-", 9) || !strncmp(a, "offline-", 8)) {
        snprintf(last_automation_action, sizeof(last_automation_action), "%s", a);
        return true;
    }
    if (!legacy_report && !strncmp(a, "pages-", 6) && meter_order_valid(a + 6)) {
        static char saved_layout[METER_ORDER_SIZE];
        snprintf(saved_layout, sizeof(saved_layout), "%s", a + 6);
        layout = saved_layout;
        return true;
    }
    if (strcmp(a, "brightness-55"))
        return false;
    brightness -= 10;
    return true;
}
static const char *hdr(httpd_req_t *r, const char *k)
{
    for (int i = 0; i < r->out_n; i++)
        if (!strcmp(r->out[i].key, k))
            return r->out[i].value;
    return "";
}
static httpd_req_t request(const char *uri, httpd_method_t method, const char *session, const char *body,
                           const char *origin)
{
    httpd_req_t r = {.method = method, .fd = listener, .body = body, .content_len = body ? strlen(body) : 0};
    r.in[0] = (header_t){"Host", "127.0.0.1"};
    r.in[1] = (header_t){"Origin", origin ? origin : "http://127.0.0.1"};
    r.in[2] = (header_t){"X-Meter-Dashboard", "1"};
    r.in[3] = (header_t){"Cookie", session ? session : ""};
    const char *q = strchr(uri, '?');
    size_t len = q ? (size_t)(q - uri) : strlen(uri);
    r.query = q ? q + 1 : NULL;
    for (size_t i = 0; i < sizeof(routes) / sizeof(routes[0]); i++)
        if (routes[i].method == method && strlen(routes[i].uri) == len && !strncmp(routes[i].uri, uri, len))
            r.user_ctx = (void *)&routes[i];
    CHECK(r.user_ctx);
    CHECK(handle(&r) == expected_result);
    CHECK(!display_locked);
    CHECK(!strcmp(hdr(&r, "Cache-Control"), "no-store"));
    CHECK(!strcmp(hdr(&r, "Referrer-Policy"), "no-referrer"));
    CHECK(!strcmp(hdr(&r, "X-Content-Type-Options"), "nosniff"));
    CHECK(strstr(hdr(&r, "Content-Security-Policy"), "frame-ancestors 'none'"));
    return r;
}
static void denied(const char *u, httpd_method_t m, const char *c)
{
    int oldr = reads, olda = actions;
    unsigned olds = trust_saves, oldc = trust_clears;
    httpd_req_t r = request(u, m, c, NULL, NULL);
    CHECK(!strcmp(r.status, "403 Forbidden"));
    CHECK(!strcmp(r.response, "Access unavailable. Scan a new code on the display."));
    CHECK(!*hdr(&r, "Set-Cookie"));
    CHECK(reads == oldr && actions == olda);
    CHECK(trust_saves == olds && trust_clears == oldc);
}
static void open_qr(char pin[5])
{
    test_now += 1000;
    wanted = true;
    strcpy(address, "127.0.0.1");
    CHECK(meter_phone_open(&access_state, test_now, "0042"));
    char url[160], code[7], msg[96];
    meter_phone_status(url, code, msg);
    CHECK(!strcmp(url, "http://127.0.0.1/phone"));
    CHECK(!strcmp(code, "0042"));
    strcpy(pin, code);
}
static void claim_qr(const char *pin, char session[128])
{
    httpd_req_t r = request("/phone/claim", HTTP_POST, NULL, pin, NULL);
    CHECK(!*r.status);
    CHECK(!strcmp(r.response, "{}"));
    const char *h = hdr(&r, "Set-Cookie");
    CHECK(!strncmp(h, "meterphone=", 11));
    CHECK(strstr(h, "; HttpOnly; SameSite=Strict; Path=/"));
    CHECK(!strstr(h, "Secure"));
    CHECK(!strstr(h, "metertrusted="));
    CHECK(!strstr(h, "Max-Age="));
    size_t n = strcspn(h, ";");
    CHECK(n == 11 + 64);
    memcpy(session, h, n);
    session[n] = 0;
    CHECK(!strstr(r.response, pin));
    CHECK(!strstr(r.response, session + strlen(COOKIE)));
}
static void session_cookie(httpd_req_t *r, char session[128])
{
    CHECK(!*r->status || !strcmp(r->status, "200 OK"));
    CHECK(!strcmp(r->response, "{}"));
    const char *h = hdr(r, "Set-Cookie");
    CHECK(!strncmp(h, "meterphone=", 11));
    CHECK(strstr(h, "; HttpOnly; SameSite=Strict; Path=/"));
    size_t n = strcspn(h, ";");
    CHECK(n == 11 + 64);
    for (size_t i = 11; i < n; i++)
        CHECK((h[i] >= '0' && h[i] <= '9') || (h[i] >= 'a' && h[i] <= 'f'));
    memcpy(session, h, n);
    session[n] = 0;
    CHECK(!strstr(r->response, session + 11));
}
static void remembered_devices(void)
{
    char pin[5], session[128], old_session[128], trusted[128], resumed[128];
    const char *unknown = "metertrusted=ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    CHECK(!trust_present && trust_saves == 0);
    denied("/phone/resume", HTTP_POST, unknown);
    denied("/phone/remember", HTTP_POST, NULL);
    open_qr(pin);
    denied("/phone/resume", HTTP_POST, NULL);
    denied("/phone/resume", HTTP_POST, unknown);
    denied("/phone/remember", HTTP_POST, NULL);
    claim_qr(pin, old_session);
    CHECK(!trust_present && trust_saves == 0); /* PIN claim never opts in. */
    httpd_req_t r = request("/phone/end", HTTP_POST, old_session, NULL, NULL);
    CHECK(!strcmp(r.response, "{}"));
    open_qr(pin);
    claim_qr(pin, session);
    CHECK(strcmp(old_session, session));
    denied("/phone/remember", HTTP_POST, old_session);
    denied("/phone/remember", HTTP_POST, unknown);
    r = request("/phone/remember", HTTP_POST, session, NULL, "http://other.invalid");
    CHECK(!strcmp(r.status, "403 Forbidden"));
    CHECK(!*hdr(&r, "Set-Cookie") && trust_saves == 0);
    r = request("/phone/remember", HTTP_POST, session, NULL, NULL);
    CHECK(!*r.status || !strcmp(r.status, "200 OK"));
    CHECK(!strcmp(r.response, "{}"));
    CHECK(trust_present && trust_saves == 1);
    const char *h = hdr(&r, "Set-Cookie");
    CHECK(!strncmp(h, "metertrusted=", 13));
    size_t n = strcspn(h, ";");
    CHECK(n == 13 + 64);
    for (size_t i = 13; i < n; i++)
        CHECK((h[i] >= '0' && h[i] <= '9') || (h[i] >= 'a' && h[i] <= 'f'));
    CHECK(!strcmp(h + n, "; HttpOnly; SameSite=Strict; Path=/phone/resume; Max-Age=2592000"));
    memcpy(trusted, h, n);
    trusted[n] = 0;
    uint8_t decoded[32];
    CHECK(decode(trusted + 13, decoded));
    CHECK(!memcmp(decoded, trusted_token, 32));
    CHECK(strcmp(trusted + 13, session + 11));
    CHECK(!strstr(r.response, trusted + 13));
    denied("/api/display-settings", HTTP_GET, trusted);
    r = request("/phone/end", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(r.response, "{}"));
    CHECK(access_state.phase == PHONE_CLOSED && trust_present);
    denied("/phone/resume", HTTP_POST, trusted); /* Physical opening is mandatory. */
    open_qr(pin);
    denied("/phone/resume", HTTP_POST, unknown);
    int64_t saved_deadline = trust_deadline;
    trust_deadline = test_now; /* Storage reports exact expiry, without expiring the QR window. */
    denied("/phone/resume", HTTP_POST, trusted);
    trust_deadline = saved_deadline;
    trust_present = false; /* Storage reports a revoked credential. */
    denied("/phone/resume", HTTP_POST, trusted);
    trust_present = true;
    r = request("/phone/resume", HTTP_POST, trusted, NULL, "http://other.invalid");
    CHECK(!strcmp(r.status, "403 Forbidden"));
    CHECK(!*hdr(&r, "Set-Cookie"));
    r = request("/phone/resume", HTTP_POST, trusted, NULL, NULL);
    session_cookie(&r, resumed);
    CHECK(strcmp(resumed, session) && strcmp(resumed + 11, trusted + 13));
    CHECK(trust_saves == 1); /* Resume never enrolls or rotates a credential implicitly. */
    denied("/api/display-settings", HTTP_GET, session);
    r = request("/api/display-settings", HTTP_GET, resumed, NULL, NULL);
    CHECK(!*r.status || !strcmp(r.status, "200 OK"));
    CHECK(strstr(r.response, "\"brightness\""));
    denied("/phone/remember", HTTP_POST, resumed); /* Fresh PIN required to enroll. */
    r = request("/phone/end", HTTP_POST, resumed, NULL, NULL);
    CHECK(!strcmp(r.response, "{}"));
    denied("/phone/resume", HTTP_POST, trusted);
    open_qr(pin);
    unsigned clears = trust_clears;
    meter_phone_forget(); /* Actual production display-triggered revocation. */
    CHECK(trust_clears == clears + 1 && !trust_present);
    denied("/phone/resume", HTTP_POST, trusted);
    open_qr(pin);
    denied("/phone/resume", HTTP_POST, trusted); /* Still revoked after physical reopening. */
    meter_phone_cancel();
}
static void vTaskDelay(int n)
{
    CHECK(n == 250 && access_state.phase == PHONE_QR);
    meter_phone_cancel();
    if (server_starts == 1) meter_phone_begin();
    CHECK(server_starts <= 2);
}

int main(int argc, char **argv)
{
    fail_worker = true;
    meter_phone_begin();
    CHECK(!worker && !wanted);
    fail_worker = false;
    fail_server = true;
    meter_phone_begin();
    serve(NULL);
    CHECK(!worker && !wanted);
    fail_server = false;
    meter_phone_begin();
    serve(NULL);
    CHECK(server_starts == 2 && !worker && !wanted && !reopen);
    listener = 42; /* Fake httpd socket: the sandbox disallows opening sockets. */
    char grant[5], session[128];
    for (size_t i = 0; i < sizeof(routes) / sizeof(routes[0]); i++) {
        CHECK(!strstr(routes[i].uri, "status"));
        CHECK(!strstr(routes[i].uri, "approve"));
        CHECK(!strstr(routes[i].uri, "pending"));
    }
    open_qr(grant);
    for (int i = 0; i < 3; i++) {
        httpd_req_t wrong = request("/phone/claim", HTTP_POST, NULL, "0043", NULL);
        CHECK(!strcmp(wrong.status, "403 Forbidden"));
        CHECK(!*hdr(&wrong, "Set-Cookie"));
    }
    httpd_req_t blocked = request("/phone/claim", HTTP_POST, NULL, grant, NULL);
    CHECK(!strcmp(blocked.status, "403 Forbidden"));
    CHECK(!*hdr(&blocked, "Set-Cookie"));
    open_qr(grant);
    httpd_req_t page = request("/phone", HTTP_GET, NULL, NULL, NULL);
    CHECK(strstr(page.response, "phone.js"));
    CHECK(!strstr(page.response, grant));
    denied("/tiles.webp", HTTP_GET, NULL);
    denied("/tiles.webp", HTTP_GET, COOKIE "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff");
    denied("/phone/settings", HTTP_GET, NULL);
    denied("/api/display-settings", HTTP_GET, NULL);
    for (int i = 0; i < 2; i++) {
        httpd_req_t wrong = request("/phone/claim", HTTP_POST, NULL, "0043", NULL);
        CHECK(!strcmp(wrong.status, "403 Forbidden"));
        CHECK(!*hdr(&wrong, "Set-Cookie"));
    }
    claim_qr(grant, session);
    httpd_req_t second = request("/phone/claim", HTTP_POST, NULL, grant, NULL);
    CHECK(!strcmp(second.status, "403 Forbidden"));
    CHECK(!*hdr(&second, "Set-Cookie"));
    denied("/api/display-settings", HTTP_GET,
           COOKIE "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff");
    /* Text assets must still use the original strings, excluding their linker NUL. */
    const char *text_routes[] = {"/phone", "/phone.js", "/styles.css", "/phone/settings", "/settings.js"};
    const char *text_assets[] = {phone_html, phone_js, styles_css, settings_html, settings_js};
    for (size_t i = 0; i < sizeof(text_routes) / sizeof(text_routes[0]); i++) {
        httpd_req_t text = request(text_routes[i], HTTP_GET, session, NULL, NULL);
        CHECK(text.response_len == strlen(text_assets[i]));
        CHECK(!memcmp(text.response, text_assets[i], text.response_len));
    }
    CHECK(argc == 2);
    FILE *asset_file = fopen(argv[1], "rb");
    CHECK(asset_file);
    static unsigned char expected_asset[131072];
    size_t expected_length = fread(expected_asset, 1, sizeof(expected_asset), asset_file);
    CHECK(feof(asset_file) && !ferror(asset_file));
    fclose(asset_file);
    CHECK(expected_length > 0 && memchr(expected_asset, 0, expected_length));
    httpd_req_t image = request("/tiles.webp", HTTP_GET, session, NULL, NULL);
    CHECK(!strcmp(hdr(&image, "Content-Type"), "image/webp"));
    CHECK(strstr(hdr(&image, "Content-Security-Policy"), "img-src 'self'"));
    CHECK(image.response_len == expected_length);
    CHECK(!memcmp(image.response, expected_asset, expected_length));
    image = request("/tiles.webp", HTTP_GET, session, "x", NULL);
    CHECK(!strcmp(image.status, "403 Forbidden"));
    page = request("/phone/settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(page.response, "settings.js"));
    CHECK(!strstr(page.response, grant));
    CHECK(!strstr(page.response, session + strlen(COOKIE)));
    display_busy = true;
    httpd_req_t list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(!strcmp(list.status, "503 Service Unavailable"));
    display_busy = false;
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(list.response, "\"automation\":{\"enabled\":true,\"start\":1320,\"end\":420,\"cap\":20,\"zone\":0,\"seconds\":15,\"clock\":true,\"active\":false,\"minutes\":0,\"offlineCap\":10}"));
    CHECK(strstr(list.response, "\"sources\":{\"agents\":\"off\""));
    CHECK(strstr(list.response, "\"grafanaMetrics\":{}"));
    meter_phone_sources_receive("EQXZUVNO|QLatency|XCPU load");
    char available[METER_ORDER_SIZE];
    sources_snapshot(available);
    CHECK(!strcmp(available, "EQXZUVNO"));
    httpd_req_t catalog = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(catalog.response, "\"grafana\":\"connected\""));
    CHECK(strstr(catalog.response, "\"Q\":{\"name\":\"Latency\"}"));
    CHECK(strstr(catalog.response, "\"X\":{\"name\":\"CPU load\"}"));
    CHECK(!strstr(catalog.response, "query"));
    CHECK(!strstr(catalog.response, "uid"));
    CHECK(strstr(catalog.response, "\"widgets\":9"));
    meter_phone_sources_receive(METER_GRAFANA_METRIC_KEYS);
    catalog = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    for (unsigned i = 0; METER_GRAFANA_METRIC_KEYS[i]; ++i) {
        char expected[64];
        snprintf(expected, sizeof(expected), "\"%c\":{\"name\":\"Metric %u\"}", METER_GRAFANA_METRIC_KEYS[i], i+1);
        CHECK(strstr(catalog.response, expected));
    }
    int saved_actions = actions;
    httpd_req_t many = request("/api/display-settings?id=local&action=pages-r" METER_GRAFANA_METRIC_KEYS,
                              HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(many.response, "{}"));
    CHECK(!strcmp(layout, "r" METER_GRAFANA_METRIC_KEYS));
    layout = "rbpvi" METER_WIDGET_KEYS;
    many = request("/api/display-settings?id=local&action=pages-rbpvi" METER_WIDGET_KEYS,
                   HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(many.response, "{}"));
    CHECK(!strcmp(layout, "rbpvi" METER_WIDGET_KEYS));
    catalog = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(catalog.response, "\"pages\":\"rbpvi" METER_WIDGET_KEYS "\""));
    layout = "rb";
    actions = saved_actions;
    meter_phone_sources_receive("EQXZUVNO");
    meter_github_t off = {0};
    const char *report = "rbQ";
    CHECK(layout_action("pages-bQr", report, "", &off));
    CHECK(layout_action("pages-r", report, "", &off));
    CHECK(layout_action("pages-rzF", report, "", &off));
    CHECK(!layout_action("pages-rQX", report, "", &off));
    CHECK(layout_action("pages-rQX", report, available, &off));
    CHECK(!layout_action("pages-rY", report, available, &off));
    CHECK(!layout_action("pages-rE", "legacy", available, &off));
    CHECK(!layout_action("pages-rp", report, available, &off));
    snprintf(off.state, sizeof(off.state), "connected");
    CHECK(layout_action("pages-rp", report, available, &off));
    const char *bad_keys[] = {NULL, "QQ", "rQ", "Q?", "Q X", "Q|", "Q|XCPU", "Q|QCPU|QCPU", "Q|Q123456789012345678901"};
    for (unsigned i = 0; i < sizeof(bad_keys)/sizeof(*bad_keys); ++i) {
        meter_phone_sources_receive(bad_keys[i]);
        sources_snapshot(available);
        CHECK(!*available);
    }
    meter_phone_sources_receive("Q");
    source_deadline = seconds();
    sources_snapshot(available);
    CHECK(!*available);
    int before_sources = actions;
    httpd_req_t source_blocked = request("/api/display-settings?id=local&action=pages-rQ", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(source_blocked.status, "409 Conflict"));
    CHECK(actions == before_sources);
    meter_phone_sources_receive("Q");
    httpd_req_t added = request("/api/display-settings?id=local&action=pages-rbQ", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(added.response, "{}"));
    meter_phone_sources_receive("");
    added = request("/api/display-settings?id=local&action=pages-Qbr", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(added.response, "{}"));
    added = request("/api/display-settings?id=local&action=pages-rb", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(added.response, "{}"));
    added = request("/api/display-settings?id=local&action=pages-rbQ", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(added.status, "409 Conflict"));
    actions = before_sources;
    meter_phone_sources_receive(NULL);
    CHECK(strstr(list.response, "\"brightness\":65"));
    CHECK(strstr(list.response, "\"id\":\"local\""));
    CHECK(!strstr(list.response, grant));
    CHECK(!strstr(list.response, session + strlen(COOKIE)));
    CHECK(!strstr(list.response, "password"));
    CHECK(!strstr(list.response, "token"));
    httpd_req_t action =
        request("/api/display-settings?id=local&action=brightness-55", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(action.response, "{}"));
    CHECK(actions == 1);
    const char *invalid_automation[] = {"schedule-1-1-1-20-0", "schedule-1-0-1440-20-0",
        "schedule-1-0-1-4-0", "schedule-1-0-1-20-1562", "schedule-01-0-1-20-0",
        "carousel-2", "carousel-3601", "carousel-03", "carousel-3x", "offline-1441-10", "offline-1-4", "offline-0-101",
        "offline-01-10", "offline-1-010", "offline--1-10", "offline-1-10x", "offline-1-10\n"};
    for (size_t i = 0; i < sizeof(invalid_automation)/sizeof(*invalid_automation); ++i) {
        char uri[128];
        snprintf(uri, sizeof(uri), "/api/display-settings?id=local&action=%s", invalid_automation[i]);
        httpd_req_t bad = request(uri, HTTP_POST, session, NULL, NULL);
        CHECK(!strcmp(bad.status, "409 Conflict"));
        CHECK(actions == 1);
    }
    automation_report = "1-0-0-20-0-15-1-0-0-10";
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(!strstr(list.response, "\"automation\""));
    httpd_req_t unsupported = request("/api/display-settings?id=local&action=carousel-3", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(unsupported.status, "409 Conflict"));
    CHECK(actions == 1);
    const char *bad_automation_reports[] = {"", "1-0-1-5-0-2-1-0-0-10", "1-0-1-5-0-0-2-0-0-10",
        "1-0-1-5-0-0-0-2-0-10", "1-0-1-5-0-0-0-0-1441-10",
        "1-0-1-5-0-0-0-0-1-4", "1-0-1-5-0-0-0-0-0-101", "1-0-1-5-0-0-0-0", "1-0-1-5-1562-0-0-0-0-10", "1-00-1-5-0-0-0-0-0-10",
        "1-0-1-5-0-0-0-0-0-10\n", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"};
    for (size_t i = 0; i < sizeof(bad_automation_reports)/sizeof(*bad_automation_reports); ++i) {
        automation_report = bad_automation_reports[i];
        list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
        CHECK(!strstr(list.response, "\"automation\""));
    }
    automation_report = "1-1320-420-20-0-15-1-0-0-10";
    const char *offline_reports[] = {"0-0-1-5-0-0-0-0-1-5", "0-0-1-5-0-0-0-0-1440-100"};
    const char *offline_json[] = {"\"minutes\":1,\"offlineCap\":5", "\"minutes\":1440,\"offlineCap\":100"};
    for (size_t i = 0; i < 2; ++i) {
        automation_report = offline_reports[i];
        list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
        CHECK(strstr(list.response, offline_json[i]));
    }
    automation_report = "0-0-1-5-0-0-0-0-0-10";
    const char *good_actions[] = {"schedule-0-0-1439-5-0", "schedule-1-1439-0-100-1561",
        "carousel-0", "carousel-3", "carousel-3600", "offline-0-10", "offline-1-5", "offline-1440-100"};
    for (size_t i = 0; i < sizeof(good_actions)/sizeof(*good_actions); ++i) {
        char uri[128];
        snprintf(uri, sizeof(uri), "/api/display-settings?id=local&action=%s", good_actions[i]);
        httpd_req_t good = request(uri, HTTP_POST, session, NULL, NULL);
        CHECK(!strcmp(good.response, "{}"));
        CHECK(!strcmp(last_automation_action, good_actions[i]));
    }

    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(list.response, "\"brightness\":55"));
    const char *layouts[] = {"rb", "br", "r", "b"};
    for (size_t i = 0; i < 4; i++) {
        char uri[96];
        snprintf(uri, sizeof(uri), "/api/display-settings?id=local&action=pages-%s", layouts[i]);
        action = request(uri, HTTP_POST, session, NULL, NULL);
        CHECK(!strcmp(action.response, "{}"));
        list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
        char field[32];
        snprintf(field, sizeof(field), "\"pages\":\"%s\"", layouts[i]);
        CHECK(strstr(list.response, field));
        CHECK(strstr(list.response, "\"ota\":\"idle\""));
    }
    const char *invalid_actions[] = {"", "rr", "bb", "RB", "rb:r"};
    for (size_t i = 0; i < 5; i++) {
        char uri[96];
        snprintf(uri, sizeof(uri), "/api/display-settings?id=local&action=pages-%s", invalid_actions[i]);
        action = request(uri, HTTP_POST, session, NULL, NULL);
        CHECK(!strcmp(action.status, "409 Conflict"));
    }
    legacy_report = true;
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(!strstr(list.response, "\"pages\""));
    CHECK(strstr(list.response, "\"ota\":\"idle\""));
    action = request("/api/display-settings?id=local&action=pages-rb", HTTP_POST, session, NULL, NULL);
    CHECK(!strcmp(action.status, "409 Conflict"));
    legacy_report = false;
    report_override = "65:0:1:127:1:1:-:1:idle:rb";
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(list.response, "\"flags\":127"));
    report_override = "65:0:1:127:1:1:-:1:idle:rb:fst";
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(list.response, "\"bindings\":\"fst\""));
    report_override = "65:0:1:127:1:1:-:1:idle:prvib:fst";
    gh_fixture = (meter_github_t){.state="connected", .login="octocat"};
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(strstr(list.response, "\"pages\":\"prvib\""));
    CHECK(strstr(list.response, "\"github\":{\"state\":\"connected\",\"login\":\"octocat\"}"));
    gh_fixture = (meter_github_t){0};
    const char *bad_reports[] = {
        "65:0:1:127:1:1:-:1:idle:rb:xyz", "65:0:1:127:1:1:-:1:idle:rb:np0:abc",
        "65:0:1:128:1:1:-:1:idle:rb", "65:0:1:63:1:1:-:1:idle:rb",
        "65:0:1:0:1:1:-:1:idle:", "65:0:1:0:1:1:-:1:idle:rr",
        "65:0:1:0:1:1:-:1:idle:bb", "65:0:1:0:1:1:-:1:idle:rb:r",
        "65:0:1:0:1:1:-:1:idle:RB", "65:0:1:0:1:1:-:1::rb",
        "65:0:1:0:1:1:-:1:idle:rb\n", "65:0:1:0:1:1:-:1:idle\n",
        "9999999999999999:0:1:0:1:1:-:1:idle:rb", "65:2:1:0:1:1:-:1:idle:rb",
        "65:0:1:32:1:1:-:1:idle:rb", "65:0:1:0:2:1:-:1:idle:rb",
        "65:0:1:0:0:1:-:1:idle:rb", "65:0:1:0:1:1:-:0:idle:rb"
    };
    expected_result = ESP_FAIL;
    for (size_t i = 0; i < sizeof(bad_reports) / sizeof(bad_reports[0]); i++) {
        report_override = bad_reports[i];
        list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
        CHECK(!*list.response);
    }
    report_override = NULL;
    expected_result = ESP_OK;
    int previous_actions = actions;
    action = request("/api/display-settings?id=local&action=brightness-55", HTTP_POST, session, NULL,
                     "http://other.invalid");
    CHECK(!strcmp(action.status, "403 Forbidden"));
    CHECK(actions == previous_actions);
    httpd_req_t end = request("/phone/end", HTTP_POST, session, NULL, NULL);
    CHECK(strstr(hdr(&end, "Set-Cookie"), "Max-Age=0"));
    CHECK(access_state.phase == PHONE_CLOSED);
    denied("/api/display-settings", HTTP_GET, session);
    open_qr(grant);
    claim_qr(grant, session);
    meter_phone_cancel();
    denied("/api/display-settings", HTTP_GET, session);
    open_qr(grant);
    test_now += 90;
    second = request("/phone/claim", HTTP_POST, NULL, grant, NULL);
    CHECK(!strcmp(second.status, "403 Forbidden"));
    open_qr(grant);
    claim_qr(grant, session);
    test_now += 599;
    list = request("/api/display-settings", HTTP_GET, session, NULL, NULL);
    CHECK(!*list.status);
    test_now++;
    denied("/api/display-settings", HTTP_GET, session);
    CHECK(access_state.phase == PHONE_CLOSED);
    remembered_devices();
    printf("PASS: %d assertions; real production server/access, real assets and cJSON; fake IDF/httpd/UI.\n",
           checks);
    return 0;
}

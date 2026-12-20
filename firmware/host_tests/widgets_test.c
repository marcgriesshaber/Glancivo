#include "meter_widgets.h"
#include <assert.h>
#include <stdio.h>

int main(void)
{
    const char *keys = "EIJLGUVNO" METER_GRAFANA_METRIC_KEYS;
    for (unsigned i = 0; keys[i]; ++i) {
        char wire[256];
        meter_widget_data_t out = {0};
        snprintf(wire, sizeof(wire), "%c|0|$12345678.90|Month-to-date actual cost|Engineering / USD|Dec 1-20 / updated 6h ago|0123456789", keys[i]);
        assert(meter_widget_parse(wire, &out));
        assert(!strcmp(out.value, "$12345678.90") && !out.stale);
        snprintf(wire, sizeof(wire), "%c|1|--|Unavailable|Waiting for provider||", keys[i]);
        assert(meter_widget_parse(wire, &out) && out.stale);
        snprintf(wire, sizeof(wire), "%c|0|1234567890123||||", keys[i]);
        assert(!meter_widget_parse(wire, &out));
        snprintf(wire, sizeof(wire), "%c|0|1||||12x", keys[i]);
        assert(!meter_widget_parse(wire, &out));
        snprintf(wire, sizeof(wire), "%c|0|1||||%084d", keys[i], 0);
        assert(meter_widget_parse(wire, &out) && strlen(out.chart) == 84);
        strcat(wire, "0");
        assert(!meter_widget_parse(wire, &out));
    }
    assert(!strcmp(METER_GRAFANA_METRIC_KEYS, "QXYZefjkquwy0123456789"));
    meter_widget_data_t slots[sizeof(METER_GRAFANA_METRIC_KEYS)-1] = {0};
    char order[METER_ORDER_SIZE] = "r";
    strcat(order, METER_GRAFANA_METRIC_KEYS);
    assert(meter_order_valid(order));
    for (unsigned i = 0; METER_GRAFANA_METRIC_KEYS[i]; ++i) {
        char wire[256];
        snprintf(wire, sizeof(wire), "%c|%u|%u|Metric %u|unit %u|range %u|%u%u",
                 METER_GRAFANA_METRIC_KEYS[i], i % 2, i, i, i, i, i % 10, (i+1) % 10);
        assert(meter_widget_parse(wire, &slots[i]));
        assert(METER_PAGE_KEYS[meter_order_page(order, i+1)] == METER_GRAFANA_METRIC_KEYS[i]);
    }
    for (unsigned i = 0; METER_GRAFANA_METRIC_KEYS[i]; ++i) {
        char value[13], label[27], chart[85];
        snprintf(value, sizeof(value), "%u", i);
        snprintf(label, sizeof(label), "Metric %u", i);
        snprintf(chart, sizeof(chart), "%u%u", i % 10, (i+1) % 10);
        assert(!strcmp(slots[i].value, value));
        assert(!strcmp(slots[i].label, label));
        assert(!strcmp(slots[i].chart, chart));
        snprintf(label, sizeof(label), "unit %u", i);
        assert(!strcmp(slots[i].detail, label));
        snprintf(label, sizeof(label), "range %u", i);
        assert(!strcmp(slots[i].note, label));
        assert(slots[i].stale == (bool)(i % 2));
    }
    const char *legacy_keys = "rbspvi" METER_GITHUB_EXTRA "FBHRPMCSATzDWKEIJLGQUVNOXYZ";
    for (unsigned i = 0; legacy_keys[i]; ++i) assert(METER_PAGE_KEYS[i] == legacy_keys[i]);
    const char *alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    assert(strlen(METER_PAGE_KEYS) == 62);
    for (unsigned i = 0; alnum[i]; ++i) {
        const char *found = strchr(METER_PAGE_KEYS, alnum[i]);
        assert(found && !strchr(found + 1, alnum[i]));
    }
    const unsigned limits[] = {12, 26, 28, 28, 84};
    for (unsigned field = 0; field < 5; ++field) {
        char wire[512], contents[86];
        memset(contents, '1', limits[field]);
        contents[limits[field]] = 0;
        snprintf(wire, sizeof(wire), "9|0|%s|%s|%s|%s|%s",
                 field == 0 ? contents : "1", field == 1 ? contents : "",
                 field == 2 ? contents : "", field == 3 ? contents : "", field == 4 ? contents : "");
        meter_widget_data_t bounded = {0};
        assert(meter_widget_parse(wire, &bounded));
        contents[limits[field]] = '1';
        contents[limits[field]+1] = 0;
        snprintf(wire, sizeof(wire), "9|0|%s|%s|%s|%s|%s",
                 field == 0 ? contents : "1", field == 1 ? contents : "",
                 field == 2 ? contents : "", field == 3 ? contents : "", field == 4 ? contents : "");
        assert(!meter_widget_parse(wire, &bounded));
    }
    meter_widget_data_t empty = {0};
    char short_record[] = "Q";
    assert(!meter_widget_parse(short_record, &empty));
    puts("All source keys accept complete values and reject overflow/invalid charts.");
}

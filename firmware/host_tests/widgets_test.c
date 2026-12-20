#include "meter_widgets.h"
#include <assert.h>
#include <stdio.h>

int main(void)
{
    const char *keys = "EIJLGQUVNOXYZ";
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
    puts("All source keys accept complete values and reject overflow/invalid charts.");
}

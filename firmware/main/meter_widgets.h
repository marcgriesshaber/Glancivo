#pragma once
#include "meter_display_preferences.h"
#include <stdio.h>

typedef struct {
    char value[13], label[27], detail[29], note[29], chart[85];
    bool stale;
} meter_widget_data_t;

char meter_widget_active(void);
bool meter_widgets_receive(char *text);

static inline bool meter_widget_parse(char *record, meter_widget_data_t *out)
{
    if (!record || !out || strlen(record) < 4 || !strchr(METER_WIDGET_KEYS, record[0]) || record[1] != '|' ||
        (record[2] != '0' && record[2] != '1') || record[3] != '|') return false;
    out->stale = record[2] == '1';
    char *fields[] = {out->value, out->label, out->detail, out->note, out->chart};
    const size_t sizes[] = {sizeof(out->value), sizeof(out->label), sizeof(out->detail), sizeof(out->note), sizeof(out->chart)};
    char *p = record + 4;
    for (unsigned i = 0; i < 5; ++i) {
        size_t n = strcspn(p,"|");
        if (n >= sizes[i] || (p[n] == '|') != (i < 4)) return false;
        for (size_t j = 0; j < n; ++j) {
            if (p[j] < 32 || p[j] > 125 || (i == 4 && (p[j] < '0' || p[j] > '9'))) return false;
        }
        memcpy(fields[i], p, n);
        fields[i][n] = 0;
        p += n + (i < 4);
    }
    return true;
}

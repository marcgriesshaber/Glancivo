#pragma once
#include <stdbool.h>

/* Only a physical UI event may start a new PIN window. */
void meter_phone_begin(void);
void meter_phone_status(char url[160], char code[5], char message[96]);
void meter_phone_cancel(void);
void meter_phone_forget(void);

/* Companion JSON contract: optional top-level "sourceKeys":"EQX..." lists
 * connected widget keys, including unused pages; include Q/X/Y/Z only for
 * configured Grafana metric slots. No values, queries or credentials.
 * Call after accepting a validated companion snapshot on either transport.
 * Missing/invalid keys clear availability; received availability expires after
 * 120 seconds. Empty string explicitly reports no connected widget sources.
 * Phone GET exposes slot names as safe fixed labels (Metric 1 through 4). */
void meter_phone_sources_receive(const char *source_keys);

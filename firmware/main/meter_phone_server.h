#pragma once
#include <stdbool.h>

/* Only a physical UI event may start a new PIN window. */
void meter_phone_begin(void);
void meter_phone_status(char url[160], char code[5], char message[96]);
void meter_phone_cancel(void);
void meter_phone_forget(void);

/* Under the UI lock, after verifying the encrypted widget header. The catalog
 * contains available keys and optional display titles, never queries or tokens. */
void meter_phone_sources_receive(const char *catalog);

// wdt.h - task watchdog for the main loop. IDENTICAL COPIES in robot/, controller/ and ref/.
// Timeout is LOOP_WDT_TIMEOUT_MS (3000), longer than the 5 ms I2C timeout.
#pragma once
#include <esp_task_wdt.h>

static inline void loop_wdt_begin() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  // Core 3.x takes seconds + panic. Core 4 / IDF 5 uses a config struct when available.
#endif
#if defined(ESP_IDF_VERSION_MAJOR) && ESP_IDF_VERSION_MAJOR >= 5
  esp_task_wdt_config_t cfg = {};
  cfg.timeout_ms = LOOP_WDT_TIMEOUT_MS;
  cfg.idle_core_mask = 0;
  cfg.trigger_panic = true;
  if (esp_task_wdt_init(&cfg) == ESP_ERR_INVALID_STATE) esp_task_wdt_reconfigure(&cfg);
#else
  esp_task_wdt_init((LOOP_WDT_TIMEOUT_MS + 999) / 1000, true);
#endif
  esp_task_wdt_add(NULL);
}

static inline void loop_wdt_feed() { esp_task_wdt_reset(); }

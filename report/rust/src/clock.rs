// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
pub(crate) fn now_epoch_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_secs()).ok())
        .unwrap_or(0)
}

#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
pub(crate) fn now_epoch_seconds() -> i64 {
    let milliseconds = js_sys::Date::now();
    if milliseconds.is_finite() && milliseconds >= 0.0 {
        (milliseconds / 1_000.0).floor() as i64
    } else {
        0
    }
}

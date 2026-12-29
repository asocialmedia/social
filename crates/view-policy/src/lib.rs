// Only elapsed times and flags from the locked reader claim enter this module.
// Bit 0 advances the display count. Bit 1 grants lifetime milestone eligibility.
const DAY_MS: f64 = 86_400_000.0;
const DISPLAY: u32 = 1;
const QUALIFY: u32 = 2;

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn view_delta(
    has_claim: bool,
    elapsed_ms: f64,
    verified: bool,
    account_age_ms: f64,
    already_qualified: bool,
) -> u32 {
    let mut delta = 0;
    if !has_claim || elapsed_ms >= DAY_MS {
        delta |= DISPLAY;
    }
    if verified && !already_qualified && account_age_ms >= 2.0 * DAY_MS {
        delta |= QUALIFY;
    }
    delta
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_and_milestone_windows_are_independent() {
        assert_eq!(view_delta(false, 0., false, 0., false), DISPLAY);
        assert_eq!(
            view_delta(false, 0., true, 2. * DAY_MS, false),
            DISPLAY | QUALIFY
        );
        assert_eq!(
            view_delta(true, DAY_MS - 1., true, 2. * DAY_MS, false),
            QUALIFY
        );
        assert_eq!(view_delta(true, DAY_MS, true, 3. * DAY_MS, true), DISPLAY);
        assert_eq!(view_delta(true, -1., true, DAY_MS, false), 0);
        assert_eq!(view_delta(true, 0., true, 3. * DAY_MS, true), 0);
    }
}

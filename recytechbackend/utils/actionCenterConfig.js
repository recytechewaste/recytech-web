/**
 * Smart Operations Threshold Configuration
 * Centralized thresholds for all prescriptive checks so they are easy to tune
 * and transparent for auditing and reporting.
 */
module.exports = {
    // Pillar 1: Urgent Pickups (Compact Smart Scheduling)
    URGENT_DISPATCH: {
        MAX_ITEMS_SHOWN: 6,
        AGING_DAYS_THRESHOLD: 3
    },

    // Pillar 2: Reward Points Adjustment
    REWARD_OPTIMIZATION: {
        LOOKBACK_DAYS: 30,
        DROP_THRESHOLD_PCT: 25,       // Flag category if last 30d drop-offs fell >= 25% vs prior 30d
        MIN_BASELINE_DROPOFFS: 2,     // Avoid noise on categories with < 2 prior drop-offs
        BOOST_MULTIPLIER: 1.4,        // Recommend +40% points (min +2, max +25)
        MIN_BOOST_DELTA: 2,
        MAX_BOOST_DELTA: 25,
        REVERT_WINDOW_DAYS: 14,       // Two consecutive 14-day periods at/above pre-boost rate
        REVERT_RECOVERY_RATIO: 0.95,  // >= 95% of pre-boost rate counts as recovered
        DISMISS_COOLDOWN_DAYS: 14
    },

    // Pillar 3: Bin Network Optimization (Collection Frequency & Usage)
    BIN_NETWORK: {
        LOOKBACK_DAYS: 30,
        HIGH_REQUEST_ABS_MIN: 4,      // >= 4 collection requests in 30 days
        HIGH_REQUEST_AVG_RATIO: 1.8,  // OR >= 1.8x network avg (with at least 3 requests)
        HIGH_REQUEST_RATIO_MIN: 3,
        MIN_BIN_AGE_DAYS: 30,         // Bin must exist >= 30 days before suggesting relocation
        LOW_REQUEST_MAX: 0,           // 0 collection requests in 30 days
        LOW_DROPOFF_MAX: 2,           // AND <= 2 drop-offs in 30 days
        DISMISS_COOLDOWN_DAYS: 14
    },

    // Completing Bin Network recommendations inside Smart Operations
    BIN_PLANNING: {
        MIN_MOVE_METERS: 10,          // new pin must be at least this far from the original
        NEARBY_WARN_METERS: 1000,     // UI warns if a "nearby" companion bin is farther than this
        NEARBY_MAX_METERS: 3000,      // server rejects companion bins farther than this
        RECENT_RELOCATION_DAYS: 30    // how long a relocation stays listed as "undo-able"
    }
};

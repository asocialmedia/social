use contracts::{Task, WorldMix, WorldSignal};
use std::collections::HashMap;

const OUTLET_WINDOW: usize = 18;
const CATEGORY_WINDOW: usize = 12;
const TOPIC_WINDOW: usize = 18;
const SIMHASH_WINDOW: usize = 40;
const MEDIA_WINDOW: usize = 18;
const SIMHASH_MAX_DISTANCE: u32 = 10;
const EXPLORATION_SLOTS: usize = 36;
const ACTIVE_SCAN_LIMIT: usize = 256;

fn freshness(age_hours: f64) -> f64 {
    0.55 / (1.0 + age_hours / 10.0).powf(0.85) + 0.45 / (1.0 + age_hours / 42.0)
}

fn completeness(has_image: bool, has_summary: bool, engagement: f64) -> f64 {
    let img = if has_image { 0.18 } else { 0.0 };
    let sum = if has_summary { 0.10 } else { 0.0 };
    let eng = if engagement > 0.0 {
        0.22 * (1.0 - (-engagement / 3.0).exp())
    } else {
        0.0
    };
    img + sum + eng
}

fn outlet_balance(count: usize) -> f64 {
    1.0 / (1.0 + ((count as f64) / 25.0).ln_1p())
}

fn intrinsic_score(signal: WorldSignal, outlet_count: usize) -> f64 {
    let prior = signal.1.clamp(-5.0, 20.0);
    let fresh = freshness(signal.0);
    let quality = completeness(signal.3, signal.4, signal.7);
    let balance = outlet_balance(outlet_count);
    prior * 0.65 + (fresh * 1.6 + quality) * balance
}

fn hamming(a_hi: u32, a_lo: u32, b_hi: u32, b_lo: u32) -> u32 {
    (a_hi ^ b_hi).count_ones() + (a_lo ^ b_lo).count_ones()
}

// Mixes World "All" stories with multi-objective diversity: volume-normalized
// outlet fairness, smooth two-tier recency, category rhythm, topic saturation,
// sliding-window media dedup, and 64-bit SimHash near-duplicate suppression.
// Uses only dense equality groups and numeric signals — never raw text or IDs.
pub fn order(task: &Task, mix: &WorldMix) -> Vec<usize> {
    let size = task.rows.len();
    let mut outlet_totals: HashMap<u16, usize> = HashMap::new();
    for &(outlet, _, _) in &task.rows {
        *outlet_totals.entry(outlet).or_insert(0) += 1;
    }

    let intrinsic: Vec<f64> = (0..size)
        .map(|i| {
            let outlet = task.rows[i].0;
            intrinsic_score(mix.signals[i], outlet_totals[&outlet])
        })
        .collect();

    let mut remaining: Vec<usize> = (0..size).collect();
    remaining.sort_by(|&a, &b| {
        intrinsic[b]
            .total_cmp(&intrinsic[a])
            .then_with(|| a.cmp(&b))
    });

    let mut result = Vec::with_capacity(size);
    let mut outlet_last: HashMap<u16, usize> = HashMap::new();
    let mut outlet_seen: HashMap<u16, usize> = HashMap::new();
    let mut category_last: HashMap<u16, usize> = HashMap::new();

    // Recent placement histories for exact sliding-window counts.
    let mut recent_outlets: Vec<u16> = Vec::with_capacity(size);
    let mut recent_categories: Vec<u16> = Vec::with_capacity(size);
    let mut recent_topics: Vec<&[u16]> = Vec::with_capacity(size);
    let mut recent_media: Vec<&[u16]> = Vec::with_capacity(size);
    let mut recent_hashes: Vec<(u32, u32)> = Vec::with_capacity(size);

    let mut outlet_win: HashMap<u16, usize> = HashMap::new();
    let mut category_win: HashMap<u16, usize> = HashMap::new();
    let mut topic_win: HashMap<u16, usize> = HashMap::new();
    let mut media_win: HashMap<u16, usize> = HashMap::new();

    while !remaining.is_empty() {
        let pos = result.len();
        let scan_len = remaining.len().min(ACTIVE_SCAN_LIMIT);
        let mut best_pos = 0;
        let mut best_score = f64::NEG_INFINITY;
        let mut best_index = usize::MAX;

        for (slot, &i) in remaining.iter().take(scan_len).enumerate() {
            let (outlet, tags, media) = &task.rows[i];
            let signal = mix.signals[i];
            let category = signal.2;

            let mut penalty = 0.0;

            if let Some(&last) = outlet_last.get(outlet) {
                let gap = pos - last;
                penalty += match gap {
                    1 => 10.0,
                    2 => 4.5,
                    3..=5 => 1.8,
                    6..=9 => 0.6,
                    _ => 0.0,
                };
            }
            penalty += 1.4 * (*outlet_win.get(outlet).unwrap_or(&0) as f64);

            if let Some(&last) = category_last.get(&category) {
                let gap = pos - last;
                penalty += match gap {
                    1 => 2.8,
                    2 => 1.15,
                    3..=4 => 0.4,
                    _ => 0.0,
                };
            }
            penalty += 0.75 * (*category_win.get(&category).unwrap_or(&0) as f64);

            let max_topic = tags
                .iter()
                .map(|tag| *topic_win.get(tag).unwrap_or(&0))
                .max()
                .unwrap_or(0);
            penalty += 0.65 * (max_topic as f64);

            if media.iter().any(|key| media_win.contains_key(key)) {
                penalty += 6.0;
            }

            if (signal.5 != 0 || signal.6 != 0)
                && recent_hashes
                    .iter()
                    .rev()
                    .take(SIMHASH_WINDOW)
                    .any(|&(hi, lo)| hamming(signal.5, signal.6, hi, lo) <= SIMHASH_MAX_DISTANCE)
            {
                penalty += 8.0;
            }

            let bonus = if pos < EXPLORATION_SLOTS && !outlet_seen.contains_key(outlet) {
                0.65
            } else {
                0.0
            };

            let score = intrinsic[i] + bonus - penalty;
            if score > best_score || (score == best_score && i < best_index) {
                best_score = score;
                best_pos = slot;
                best_index = i;
            }
        }

        let chosen = remaining.remove(best_pos);
        let (outlet, tags, media) = &task.rows[chosen];
        let signal = mix.signals[chosen];
        let category = signal.2;

        outlet_last.insert(*outlet, pos);
        *outlet_seen.entry(*outlet).or_insert(0) += 1;
        category_last.insert(category, pos);

        recent_outlets.push(*outlet);
        *outlet_win.entry(*outlet).or_insert(0) += 1;
        if recent_outlets.len() > OUTLET_WINDOW {
            let evicted = recent_outlets[recent_outlets.len() - OUTLET_WINDOW - 1];
            if let Some(count) = outlet_win.get_mut(&evicted) {
                *count -= 1;
                if *count == 0 {
                    outlet_win.remove(&evicted);
                }
            }
        }

        recent_categories.push(category);
        *category_win.entry(category).or_insert(0) += 1;
        if recent_categories.len() > CATEGORY_WINDOW {
            let evicted = recent_categories[recent_categories.len() - CATEGORY_WINDOW - 1];
            if let Some(count) = category_win.get_mut(&evicted) {
                *count -= 1;
                if *count == 0 {
                    category_win.remove(&evicted);
                }
            }
        }

        recent_topics.push(tags.as_slice());
        for tag in tags {
            *topic_win.entry(*tag).or_insert(0) += 1;
        }
        if recent_topics.len() > TOPIC_WINDOW {
            for tag in recent_topics[recent_topics.len() - TOPIC_WINDOW - 1] {
                if let Some(count) = topic_win.get_mut(tag) {
                    *count -= 1;
                    if *count == 0 {
                        topic_win.remove(tag);
                    }
                }
            }
        }

        recent_media.push(media.as_slice());
        for key in media {
            *media_win.entry(*key).or_insert(0) += 1;
        }
        if recent_media.len() > MEDIA_WINDOW {
            for key in recent_media[recent_media.len() - MEDIA_WINDOW - 1] {
                if let Some(count) = media_win.get_mut(key) {
                    *count -= 1;
                    if *count == 0 {
                        media_win.remove(key);
                    }
                }
            }
        }

        if signal.5 != 0 || signal.6 != 0 {
            recent_hashes.push((signal.5, signal.6));
        }

        result.push(chosen);
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Rank;
    use contracts::permutation;

    #[test]
    fn interleaves_outlets_and_categories_over_bursty_publisher() {
        // Outlet 0 posts 8 breaking News stories (category 0); outlets 1..5
        // represent distinct categories (Science, Music, Design, Sports, Art).
        let mut rows: Vec<(u16, Vec<u16>, Vec<u16>)> = Vec::new();
        let mut signals = Vec::new();
        for i in 0..8 {
            rows.push((0_u16, vec![0_u16], vec![]));
            signals.push(WorldSignal(
                0.5 + i as f64 * 0.1,
                1.0,
                0,
                true,
                true,
                0,
                0,
                0.0,
            ));
        }
        for outlet in 1..=5_u16 {
            rows.push((outlet, vec![outlet], vec![]));
            signals.push(WorldSignal(4.0, 1.0, outlet, true, true, 0, 0, 0.0));
        }
        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 13 },
            "rows": rows,
            "world": { "signals": signals }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        assert!(permutation(&ranked, 13));
        // Every single distinct outlet appears in the first 6 slots — no outlet hoarding.
        let mut first_six_outlets: Vec<u16> = ranked[..6].iter().map(|&i| task.rows[i].0).collect();
        first_six_outlets.sort();
        assert_eq!(first_six_outlets, vec![0, 1, 2, 3, 4, 5]);
        // Never back-to-back from the bursty outlet in the head.
        for pair in ranked[..6].windows(2) {
            assert_ne!(task.rows[pair[0]].0, task.rows[pair[1]].0);
        }
    }

    #[test]
    fn suppresses_near_duplicate_headlines_across_different_outlets() {
        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 4 },
            "rows": [
                [0, [0], []],
                [1, [1], []],
                [2, [2], []],
                [3, [3], []]
            ],
            "world": {
                "signals": [
                    [1.0, 1.0, 0, true, true, 0xAAAA_BBBB_u32, 0x1111_2222_u32, 0.0],
                    // 2 bits different -> near-duplicate breaking story.
                    [1.1, 1.0, 1, true, true, 0xAAAA_BBBB_u32, 0x1111_2221_u32, 0.0],
                    [2.0, 1.0, 2, true, true, 0x0000_FFFF_u32, 0xCCCC_DDDD_u32, 0.0],
                    [2.2, 1.0, 3, true, true, 0x5555_0000_u32, 0x9999_8888_u32, 0.0]
                ]
            }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        assert_eq!(ranked[0], 0);
        // Near-duplicate index 1 is pushed to the very end behind distinct stories 2 and 3.
        assert_eq!(ranked[3], 1);
    }

    #[test]
    fn boosts_low_volume_outlet_over_high_volume_flood() {
        let mut rows: Vec<(u16, Vec<u16>, Vec<u16>)> = Vec::new();
        let mut signals = Vec::new();
        // Outlet 0 flooded 40 items in the same category.
        for _ in 0..40 {
            rows.push((0_u16, vec![], vec![]));
            signals.push(WorldSignal(2.0, 0.5, 0, true, true, 0, 0, 0.0));
        }
        // Outlet 1 has only 1 high-craft item, slightly older.
        rows.push((1_u16, vec![], vec![]));
        signals.push(WorldSignal(5.0, 0.5, 1, true, true, 0, 0, 0.0));

        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 18 },
            "rows": rows,
            "world": { "signals": signals }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        assert!(permutation(&ranked, 41));
        assert_eq!(ranked[0], 40);
    }
}

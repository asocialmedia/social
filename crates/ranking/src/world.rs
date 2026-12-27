use contracts::{Task, WorldMix, WorldSignal};
use std::collections::{HashMap, HashSet};

const OUTLET_WINDOW: usize = 18;
const CATEGORY_WINDOW: usize = 12;
const TOPIC_WINDOW: usize = 18;
const SIMHASH_WINDOW: usize = 40;
const MEDIA_WINDOW: usize = 18;
const SIMHASH_MAX_DISTANCE: u32 = 10;
const EXPLORATION_SLOTS: usize = 36;
const ROTATION_SLOTS: usize = 24;
const ACTIVE_SCAN_LIMIT: usize = 256;

fn freshness(relative_age: f64) -> f64 {
    0.55 / (1.0 + relative_age / 10.0).powf(0.85) + 0.45 / (1.0 + relative_age / 42.0)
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

fn median_cadence(ages: &mut [f64]) -> f64 {
    if ages.len() < 2 {
        return 1.0;
    }
    ages.sort_by(f64::total_cmp);
    let mid = ages.len() / 2;
    let median = if ages.len().is_multiple_of(2) {
        (ages[mid - 1] + ages[mid]) / 2.0
    } else {
        ages[mid]
    };
    (median.clamp(4.0, 96.0) / 18.0).clamp(0.45, 3.0)
}

fn intrinsic_score(signal: WorldSignal, outlet_count: usize, cadence: f64) -> f64 {
    let prior = signal.1.clamp(-5.0, 20.0);
    let fresh = freshness(signal.0 / cadence);
    let quality = completeness(signal.3, signal.4, signal.7);
    let balance = outlet_balance(outlet_count);
    prior * 0.65 + (fresh * 1.6 + quality) * balance
}

fn hamming(a_hi: u32, a_lo: u32, b_hi: u32, b_lo: u32) -> u32 {
    (a_hi ^ b_hi).count_ones() + (a_lo ^ b_lo).count_ones()
}

fn visual_pacing_penalty(recent_visual: &[bool], is_visual: bool) -> f64 {
    let len = recent_visual.len();
    if len < 2 {
        return 0.0;
    }
    let last2 = recent_visual[len - 1] == is_visual && recent_visual[len - 2] == is_visual;
    if !last2 {
        return 0.0;
    }
    let last3 = len >= 3 && recent_visual[len - 3] == is_visual;
    if is_visual {
        if last3 { 0.85 } else { 0.35 }
    } else if last3 {
        1.0
    } else {
        0.45
    }
}

// Mixes World "All" stories with multi-objective diversity:
// - Per-outlet cadence normalization (weekly magazines stay fresh vs wires)
// - Breaking-news SimHash clustering with corroboration boost for leads
// - Volume-normalized outlet fairness & exploration bonus
// - Category rhythm, topic/keyword saturation, and visual-vs-text pacing
// - Cross-refresh rotation from recent served outlet/category counts
// Uses only dense equality groups and numeric signals — never raw text or IDs.
pub fn order(task: &Task, mix: &WorldMix) -> Vec<usize> {
    let size = task.rows.len();
    let mut outlet_ages: HashMap<u16, Vec<f64>> = HashMap::new();
    for i in 0..size {
        outlet_ages
            .entry(task.rows[i].0)
            .or_default()
            .push(mix.signals[i].0);
    }
    let mut outlet_totals: HashMap<u16, usize> = HashMap::new();
    let mut outlet_cadence: HashMap<u16, f64> = HashMap::new();
    for (outlet, mut ages) in outlet_ages {
        outlet_totals.insert(outlet, ages.len());
        outlet_cadence.insert(outlet, median_cadence(&mut ages));
    }

    let mut intrinsic: Vec<f64> = (0..size)
        .map(|i| {
            let outlet = task.rows[i].0;
            intrinsic_score(
                mix.signals[i],
                outlet_totals[&outlet],
                outlet_cadence[&outlet],
            )
        })
        .collect();

    // Greedy leader clustering over non-zero SimHashes across distinct outlets.
    // Leads get a corroboration boost; duplicates get collapsed toward the tail.
    let mut by_base: Vec<usize> = (0..size).collect();
    by_base.sort_by(|&a, &b| {
        intrinsic[b]
            .total_cmp(&intrinsic[a])
            .then_with(|| a.cmp(&b))
    });
    let mut leaders: Vec<(usize, u32, u32, HashSet<u16>)> = Vec::new();
    let mut collapsed = vec![false; size];
    for &i in &by_base {
        let sig = mix.signals[i];
        if sig.5 == 0 && sig.6 == 0 {
            continue;
        }
        let outlet = task.rows[i].0;
        let matched = leaders
            .iter_mut()
            .find(|(_, hi, lo, _)| hamming(sig.5, sig.6, *hi, *lo) <= SIMHASH_MAX_DISTANCE);
        if let Some((_, _, _, outlets)) = matched {
            if outlets.insert(outlet) {
                collapsed[i] = true;
            }
        } else {
            let mut outlets = HashSet::new();
            outlets.insert(outlet);
            leaders.push((i, sig.5, sig.6, outlets));
        }
    }
    for (lead, _, _, outlets) in leaders {
        let extra = outlets.len().saturating_sub(1);
        if extra > 0 {
            intrinsic[lead] += 0.35 * (extra as f64).ln_1p();
        }
    }

    let recent_outlet_map: HashMap<u16, u16> = mix
        .recent_outlets
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .copied()
        .collect();
    let recent_category_map: HashMap<u16, u16> = mix
        .recent_categories
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .copied()
        .collect();

    let mut remaining: Vec<usize> = (0..size).collect();
    remaining.sort_by(|&a, &b| {
        let sa = intrinsic[a] - if collapsed[a] { 10.0 } else { 0.0 };
        let sb = intrinsic[b] - if collapsed[b] { 10.0 } else { 0.0 };
        sb.total_cmp(&sa).then_with(|| a.cmp(&b))
    });

    let mut result = Vec::with_capacity(size);
    let mut outlet_last: HashMap<u16, usize> = HashMap::new();
    let mut outlet_seen: HashMap<u16, usize> = HashMap::new();
    let mut category_last: HashMap<u16, usize> = HashMap::new();

    let mut recent_outlets: Vec<u16> = Vec::with_capacity(size);
    let mut recent_categories: Vec<u16> = Vec::with_capacity(size);
    let mut recent_topics: Vec<&[u16]> = Vec::with_capacity(size);
    let mut recent_media: Vec<&[u16]> = Vec::with_capacity(size);
    let mut recent_hashes: Vec<(u32, u32)> = Vec::with_capacity(size);
    let mut recent_visual: Vec<bool> = Vec::with_capacity(size);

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

            let mut penalty = if collapsed[i] { 10.0 } else { 0.0 };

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

            if !collapsed[i]
                && (signal.5 != 0 || signal.6 != 0)
                && recent_hashes
                    .iter()
                    .rev()
                    .take(SIMHASH_WINDOW)
                    .any(|&(hi, lo)| hamming(signal.5, signal.6, hi, lo) <= SIMHASH_MAX_DISTANCE)
            {
                penalty += 8.0;
            }

            penalty += visual_pacing_penalty(&recent_visual, signal.3);

            if pos < ROTATION_SLOTS {
                let prev_outlet = (*recent_outlet_map.get(outlet).unwrap_or(&0)).min(4);
                let prev_cat = (*recent_category_map.get(&category).unwrap_or(&0)).min(4);
                penalty += 0.45 * f64::from(prev_outlet) + 0.30 * f64::from(prev_cat);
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
        recent_visual.push(signal.3);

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
    use std::time::Instant;

    #[test]
    fn interleaves_outlets_and_categories_over_bursty_publisher() {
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
        let mut first_six_outlets: Vec<u16> = ranked[..6].iter().map(|&i| task.rows[i].0).collect();
        first_six_outlets.sort();
        assert_eq!(first_six_outlets, vec![0, 1, 2, 3, 4, 5]);
        for pair in ranked[..6].windows(2) {
            assert_ne!(task.rows[pair[0]].0, task.rows[pair[1]].0);
        }
    }

    #[test]
    fn clusters_and_boosts_corroborated_breaking_story() {
        // Items 0, 1, 2 are the same story covered by 3 distinct outlets.
        // Item 3 is an unrelated slightly fresher story.
        // Corroboration lifts lead item 0 above item 3 and collapses 1 & 2 to the tail.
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
                    [3.0, 1.0, 0, true, true, 0xAAAA_BBBB_u32, 0x1111_2222_u32, 0.0],
                    [3.2, 1.0, 1, true, true, 0xAAAA_BBBB_u32, 0x1111_2221_u32, 0.0],
                    [3.5, 1.0, 2, true, true, 0xAAAA_BBBB_u32, 0x1111_2223_u32, 0.0],
                    [2.5, 1.0, 3, true, true, 0x5555_0000_u32, 0x9999_8888_u32, 0.0]
                ]
            }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        assert_eq!(ranked[0], 0);
        assert_eq!(ranked[1], 3);
        assert!(ranked[2..].contains(&1) && ranked[2..].contains(&2));
    }

    #[test]
    fn normalizes_weekly_magazine_cadence_against_wire_flood() {
        // Outlet 0 posts every ~4h (wire); outlet 1 posts every ~48h (magazine).
        // A 20h magazine essay stays fresher relative to its cadence than a 20h wire story.
        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 5 },
            "rows": [
                [0, [], []],
                [0, [], []],
                [0, [], []],
                [1, [], []],
                [1, [], []]
            ],
            "world": {
                "signals": [
                    [4.0, 1.0, 0, true, true, 0, 0, 0.0],
                    [5.0, 1.0, 0, true, true, 0, 0, 0.0],
                    [20.0, 1.0, 0, true, true, 0, 0, 0.0],
                    [20.0, 1.0, 1, true, true, 0, 0, 0.0],
                    [72.0, 1.0, 1, true, true, 0, 0, 0.0]
                ]
            }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        assert_eq!(ranked[0], 3);
    }

    #[test]
    fn paces_visual_and_text_only_cards_and_rotates_on_refresh() {
        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 4 },
            "rows": [
                [0, [], []],
                [1, [], []],
                [2, [], []],
                [3, [], []]
            ],
            "world": {
                "signals": [
                    [1.0, 1.0, 0, true, true, 0, 0, 0.0],
                    [1.0, 1.0, 1, true, true, 0, 0, 0.0],
                    [1.0, 1.0, 2, true, true, 0, 0, 0.0],
                    [1.0, 1.0, 3, false, true, 0, 0, 0.0]
                ],
                "recent_outlets": [[0, 3], [1, 2]]
            }
        }))
        .unwrap();
        assert!(task.valid());
        let ranked = task.rank();
        // Fresh unseen outlet 2 wins slot 0; outlets 0 & 1 rotate behind.
        assert_eq!(ranked[0], 2);
        assert!(ranked.iter().position(|&x| x == 0).unwrap() > 1);
    }

    #[test]
    fn benchmarks_1200_items_under_strict_bound() {
        let size = 1200_usize;
        let rows: Vec<(u16, Vec<u16>, Vec<u16>)> = (0..size)
            .map(|i| ((i % 32) as u16, vec![(i % 24) as u16], vec![]))
            .collect();
        let signals: Vec<WorldSignal> = (0..size)
            .map(|i| {
                WorldSignal(
                    (i % 72) as f64,
                    ((i % 10) as f64) * 0.2,
                    (i % 12) as u16,
                    i % 3 != 0,
                    true,
                    (i as u32).wrapping_mul(2_654_435_761),
                    (i as u32).wrapping_mul(2_246_822_519),
                    (i % 5) as f64,
                )
            })
            .collect();
        let task: Task = serde_json::from_value(serde_json::json!({
            "config": { "pageSize": 18 },
            "rows": rows,
            "world": { "signals": signals }
        }))
        .unwrap();
        assert!(task.valid());
        let started = Instant::now();
        let ranked = task.rank();
        let elapsed = started.elapsed();
        assert!(permutation(&ranked, size));
        assert!(
            elapsed.as_millis() < 2000,
            "World mixer took too long in debug test: {:?}",
            elapsed
        );
    }

    #[test]
    fn matches_shared_parity_fixture() {
        let fixture = include_str!("../../../packages/protocols/src/world-mix-parity.json");
        let parsed: serde_json::Value = serde_json::from_str(fixture).unwrap();
        let task: Task = serde_json::from_value(parsed["task"].clone()).unwrap();
        let expected: Vec<usize> = serde_json::from_value(parsed["expected"].clone()).unwrap();
        assert!(task.valid());
        assert_eq!(task.rank(), expected);
    }
}

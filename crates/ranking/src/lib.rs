mod external;
mod neighborhood;
mod world;
use contracts::Task;
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
// Preserve descending score inside each pool. Deficits redistribute missing slots.
fn mix(order: &mut Vec<usize>, masks: &[u8], weights: &[u8; 7]) {
    let mut pools: [Vec<usize>; 7] = std::array::from_fn(|_| Vec::new());
    for &row in order.iter().rev() {
        for (i, pool) in pools.iter_mut().enumerate() {
            if masks[row] & (1 << i) != 0 {
                pool.push(row);
            }
        }
    }
    let mut used = vec![false; order.len()];
    let mut deficit = [0_i32; 7];
    let mut result = Vec::with_capacity(order.len());
    loop {
        let mut best = None;
        let mut total = 0;
        for (i, pool) in pools.iter_mut().enumerate() {
            while pool.last().is_some_and(|&row| used[row]) {
                pool.pop();
            }
            if pool.is_empty() || weights[i] == 0 {
                continue;
            }
            let weight = i32::from(weights[i]);
            deficit[i] += weight;
            total += weight;
            if best.is_none_or(|b: usize| deficit[i] > deficit[b]) {
                best = Some(i)
            }
        }
        let Some(index) = best else { break };
        deficit[index] -= total;
        if let Some(row) = pools[index].pop() {
            used[row] = true;
            result.push(row);
        }
    }
    result.extend(order.iter().copied().filter(|&i| !used[i]));
    *order = result;
}

fn score(f: &[f64; 11]) -> f64 {
    let base = f[0] * 40.
        + f[1] * 30.
        + f[2] * 20.
        + f[3] * 10.
        + f[4] * 12.
        + f[5] * 4.
        + f[6] * 8.
        + f[7] * 14.;
    (base * f[8] * f[9] * f[10]).min(100.)
}
// Cumulative interactions estimate pace, not a time series. Discount tiny samples
// and bound discussion lift so one long argument cannot dominate a quiet feed.
fn momentum(
    [
        age,
        votes,
        saves,
        comments,
        responses,
        relevance,
        seen,
        demotion,
    ]: [f64; 8],
) -> f64 {
    let endorsements = votes + 2.5 * saves;
    let activity = endorsements + (comments + 1.5 * responses).min(2. + endorsements);
    let confidence = activity / (activity + 3.);
    let pace = activity * confidence / (1. + age / 6.).powf(1.2);
    (pace.ln_1p() * (1. + relevance) * (1. - seen)) - demotion
}
pub trait Rank {
    fn rank(&self) -> Vec<usize>;
}
impl Rank for Task {
    fn rank(&self) -> Vec<usize> {
        if let Some(signals) = &self.external {
            return external::order(self, signals);
        }
        if let Some(neighborhood) = &self.neighborhood {
            return neighborhood::order(neighborhood);
        }
        if let Some(world) = &self.world {
            return world::order(self, world);
        }
        let c = &self.config;
        let mut remaining: Vec<_> = (0..self.rows.len()).collect();
        if let Some(rows) = &self.momentum {
            let scores: Vec<_> = rows.iter().copied().map(momentum).collect();
            remaining.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
        } else if let Some(features) = &self.features {
            let scores: Vec<_> = features
                .par_iter()
                .enumerate()
                .with_min_len(256)
                .map(|(index, row)| {
                    let base = score(row);
                    if let Some(native) = &self.native {
                        let [scale, fit, boost, seen, demotion] = native[index];
                        let value = base * scale + fit * 20. + boost;
                        value - value.abs() * seen - demotion
                    } else {
                        base
                    }
                })
                .collect();
            remaining.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
        }
        if let (Some(sources), Some(weights)) = (&self.sources, &self.weights) {
            mix(&mut remaining, sources, weights);
        }
        let author_cap =
            ((c.page_size as f64 * c.max_single_author_share.unwrap_or(0.3)) as usize).max(1);
        let topic_cap =
            ((c.page_size as f64 * c.max_single_topic_share.unwrap_or(0.6)) as usize).max(2);
        let mut result = Vec::with_capacity(remaining.len());
        let mut selected = vec![false; remaining.len()];
        let mut authors = HashMap::new();
        let mut topics = HashMap::new();
        let mut media = HashSet::<u16>::new();
        while !remaining.is_empty() {
            let end = (result.len() + c.page_size).min(self.rows.len());
            authors.clear();
            topics.clear();
            media.clear();
            let mut last = None;
            let mut run = 0;
            while result.len() < end {
                let before = result.len();
                for &i in &remaining {
                    if result.len() == end {
                        break;
                    }
                    if selected[i] {
                        continue;
                    }
                    let (author, tags, keys) = &self.rows[i];
                    if last == Some(*author) && run >= c.max_consecutive_per_author.unwrap_or(2)
                        || authors.get(author).copied().unwrap_or(0) >= author_cap
                        || tags
                            .iter()
                            .any(|key| topics.get(key).copied().unwrap_or(0) >= topic_cap)
                        || keys.iter().any(|key| media.contains(key))
                    {
                        continue;
                    }
                    selected[i] = true;
                    result.push(i);
                    media.extend(keys);
                    *authors.entry(*author).or_insert(0) += 1;
                    for tag in tags {
                        *topics.entry(*tag).or_insert(0) += 1
                    }
                    run = if last == Some(*author) { run + 1 } else { 1 };
                    last = Some(*author);
                }
                if result.len() == before {
                    break;
                }
            }
            while result.len() < end {
                let mut best = 4;
                let mut choice = 0;
                for &i in &remaining {
                    if selected[i] {
                        continue;
                    }
                    let (author, _, keys) = &self.rows[i];
                    let penalty = 2 * usize::from(keys.iter().any(|key| media.contains(key)))
                        + usize::from(last == Some(*author));
                    if penalty < best {
                        best = penalty;
                        choice = i;
                        if best == 0 {
                            break;
                        }
                    }
                }
                selected[choice] = true;
                result.push(choice);
                last = Some(self.rows[choice].0);
                media.extend(&self.rows[choice].2);
            }
            remaining.retain(|&i| !selected[i]);
        }
        result
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use contracts::permutation;
    #[test]
    fn native_trending_uses_live_evidence_and_preserves_ties() {
        let mut task: Task = serde_json::from_str(r#"{"config":{"pageSize":4,"maxSingleAuthorShare":1},"rows":[[0,[],[]],[1,[],[]],[2,[],[]],[3,[],[]]],"momentum":[[1,1,0,0,0,0,0,0],[3,7,1,0,0,0,0,0],[1200,40,3,0,0,0,0,0],[1,1,0,0,0,0,0,0]]}"#).unwrap();
        assert!(task.valid());
        assert_eq!(task.rank(), [1, 0, 3, 2]);
        let rows = task.momentum.as_mut().unwrap();
        rows[1][7] = 15.;
        assert_eq!(task.rank(), [0, 3, 2, 1]);
        task.momentum.as_mut().unwrap()[0][2] = -1.;
        assert!(!task.valid());
        task.momentum = Some(vec![]);
        assert!(!task.valid());
    }
    #[test]
    fn diversity_and_completion() {
        let mut t:Task=serde_json::from_str(r#"{"config":{"pageSize":3,"maxConsecutivePerAuthor":1},"rows":[[0,[],[1]],[0,[],[1]],[1,[],[2]]]}"#).unwrap();
        assert!(t.valid());
        assert_eq!(t.rank(), [0, 2, 1]);
        t.config.page_size = 0;
        assert!(!t.valid());
        assert!(!permutation(&[0, 0], 2));
        assert!(!permutation(&[0, 2], 2));
    }
    #[test]
    fn native_adjustments_require_valid_aligned_rows() {
        let mut task:Task=serde_json::from_str(r#"{"config":{"pageSize":2},"rows":[[0,[],[]],[1,[],[]]],"native":[[1,0,0,0.65,15],[1,1,0,0,0]]}"#).unwrap();
        assert!(!task.valid());
        task.features = Some(vec![[1.; 11]; 2]);
        assert!(task.valid());
        assert_eq!(task.rank(), [1, 0]);
        task.native.as_mut().unwrap()[0][3] = 2.;
        assert!(!task.valid());
        task.native.as_mut().unwrap().pop();
        assert!(!task.valid());
    }
    #[test]
    fn weights_and_cooldown() {
        let mut f = [1.; 11];
        assert_eq!(score(&f), 100.);
        f[10] = 0.35;
        assert!((score(&f) - 48.3).abs() < 0.00001);
    }
}

#[test]
fn mix_redistributes_and_deduplicates() {
    let mut order: Vec<usize> = (0..140).collect();
    let masks: Vec<u8> = (0..140).map(|i| 1 << (i / 20)).collect();
    mix(&mut order, &masks, &[30, 20, 15, 10, 10, 10, 5]);
    let mut counts = [0; 7];
    for &i in &order[..20] {
        counts[i / 20] += 1;
    }
    assert_eq!(counts, [6, 4, 3, 2, 2, 2, 1]);
    assert!(contracts::permutation(&order, 140));
    let mut order = vec![0, 1, 2, 3];
    mix(&mut order, &[3, 1, 1, 0], &[1, 8, 2, 0, 0, 0, 0]);
    assert_eq!(order, [0, 1, 2, 3]);
}

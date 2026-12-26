use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    page_size: usize,
    max_consecutive_per_author: Option<usize>,
    max_single_author_share: Option<f64>,
    max_single_topic_share: Option<f64>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Task {
    config: Config,
    pub rows: Vec<(u16, Vec<u16>, Vec<u16>)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    features: Option<Vec<[f64; 11]>>,
}
pub fn permutation(order: &[usize], size: usize) -> bool {
    let mut seen = vec![false; size];
    order.len() == size
        && order
            .iter()
            .all(|&i| i < size && !std::mem::replace(&mut seen[i], true))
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
impl Task {
    pub fn valid(&self) -> bool {
        let c = &self.config;
        (1..=1200).contains(&self.rows.len())
            && (1..=1200).contains(&c.page_size)
            && (1..=1200).contains(&c.max_consecutive_per_author.unwrap_or(2))
            && [c.max_single_author_share, c.max_single_topic_share]
                .into_iter()
                .flatten()
                .all(|v| (0.0..=1.0).contains(&v))
            && self
                .rows
                .iter()
                .all(|(_, t, m)| t.len() <= 2 && m.len() <= 32)
            && self.features.as_ref().is_none_or(|items| {
                items.len() == self.rows.len()
                    && items.iter().flatten().all(|v| (0.0..=2.0).contains(v))
            })
    }
    pub fn rank(&self) -> Vec<usize> {
        let c = &self.config;
        let mut remaining: Vec<_> = (0..self.rows.len()).collect();
        if let Some(features) = &self.features {
            let scores: Vec<_> = features.iter().map(score).collect();
            remaining.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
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
    fn weights_and_cooldown() {
        let mut f = [1.; 11];
        assert_eq!(score(&f), 100.);
        f[10] = 0.35;
        assert!((score(&f) - 48.3).abs() < 0.00001);
    }
}

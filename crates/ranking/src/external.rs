use contracts::{External, Task, TrendEvidence};
use std::collections::HashSet;

// Upstream counters are cumulative. This is age-adjusted evidence, not a measured time series.
// Keep the bounded local fallback in packages/protocols/src/trending.ts in sync.
fn momentum(TrendEvidence(hours, likes, reposts, replies, quotes): TrendEvidence) -> f64 {
    let endorsements = f64::from(likes) + 2. * f64::from(reposts) + 1.5 * f64::from(quotes);
    let activity = endorsements + (0.5 * f64::from(replies)).min(2. + 0.5 * endorsements);
    let confidence = activity / (activity + 10.);
    let pace = activity * confidence / (1. + hours / 2.).powf(1.5);
    let strength = pace.ln_1p() / (1. + hours / 36.).powf(0.6);
    12. * strength / (strength + 4.)
}

fn trend_scores(task: &Task, priors: &[f64], rows: &[TrendEvidence]) -> Vec<f64> {
    let mut authors = HashSet::new();
    let mut pairs = HashSet::new();
    let mut support = vec![0_u16; rows.len() * 32];
    for (author, tags, _) in &task.rows {
        authors.insert(*author);
        for &tag in tags {
            if pairs.insert((*author, tag)) {
                support[usize::from(tag)] += 1;
            }
        }
    }
    task.rows
        .iter()
        .enumerate()
        .map(|(i, (_, tags, _))| {
            // A single author repeating a tag and an umbrella tag shared by everyone earn nothing.
            let corroboration = tags.iter().fold(0., |best: f64, &tag| {
                let count = support[usize::from(tag)];
                best.max(
                    f64::from((count - 1).min(3)) * (1. - f64::from(count) / authors.len() as f64),
                )
            });
            let score = priors[i] + momentum(rows[i]) + corroboration * 0.2;
            (score * 1e6 + 0.5).floor() / 1e6
        })
        .collect()
}

// The trusted caller selects eligible copies and replaces all identities with dense equality groups.
pub fn order(task: &Task, signals: &External) -> Vec<usize> {
    let size = task.rows.len();
    let scores = signals
        .evidence
        .as_ref()
        .map(|rows| trend_scores(task, &signals.scores, rows));
    let scores = scores.as_ref().unwrap_or(&signals.scores);
    let mut authors = vec![0_u16; size];
    let mut topics = vec![0_u16; size * 32];
    let mut conversations = vec![false; size];
    let mut remaining: Vec<_> = (0..size).collect();
    let mut result = Vec::with_capacity(size);
    let thread_cost = if signals.evidence.is_some() {
        2.5
    } else {
        f64::from(!signals.trending)
    };
    while !remaining.is_empty() {
        let mut best = f64::NEG_INFINITY;
        let mut selected = 0;
        for (position, &i) in remaining.iter().enumerate() {
            let (author, tags, conversation) = &task.rows[i];
            let counts = tags.iter().map(|&tag| topics[usize::from(tag)].min(3));
            let saturation = if signals.evidence.is_some() {
                let strongest = f64::from(counts.clone().max().unwrap_or(0));
                let mean = f64::from(counts.sum::<u16>()) / tags.len().max(1) as f64;
                (strongest + mean) / 2.
            } else if signals.trending {
                f64::from(counts.max().unwrap_or(0))
            } else {
                f64::from(counts.sum::<u16>()) / tags.len().max(1) as f64
            };
            let repeat = conversations[usize::from(conversation[0])];
            // Let a second breakout compete with stale inventory, then escalate the cost.
            let previous = authors[usize::from(*author)];
            let author_cost = if signals.evidence.is_some() && previous > 0 {
                2.5 + f64::from(previous - 1) * 8.
            } else {
                f64::from(previous) * 8.
            };
            let penalty = author_cost + saturation * 0.8 + f64::from(repeat) * thread_cost;
            let score = scores[i] - penalty;
            if score > best {
                best = score;
                selected = position;
            }
        }
        let index = remaining.remove(selected);
        let (author, tags, conversation) = &task.rows[index];
        authors[usize::from(*author)] += 1;
        conversations[usize::from(conversation[0])] = true;
        for &tag in tags {
            topics[usize::from(tag)] += 1;
        }
        result.push(index);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Rank;
    #[test]
    fn trend_confidence_and_age() {
        let rising = momentum(TrendEvidence(0.33, 40, 0, 0, 0));
        assert!(rising > momentum(TrendEvidence(24., 1000, 0, 0, 0)));
        assert!(rising > momentum(TrendEvidence(0., 10, 0, 0, 0)));
        assert!(rising > momentum(TrendEvidence(0., 0, 0, 50_000, 0)));
        assert!(rising < momentum(TrendEvidence(0.33, 40, 5, 3, 2)));
    }

    #[test]
    fn trend_evidence_orders_without_identity_and_rejects_misalignment() {
        let mut task: Task = serde_json::from_str(r#"{"config":{"pageSize":4},"rows":[[0,[0],[0]],[1,[0],[0]],[2,[0,1],[1]],[3,[0,1],[2]]],"external":{"scores":[0,0,0,0],"trending":true,"evidence":[[0,10,0,0,0],[0,40,0,0,0],[0,40,0,0,0],[24,1000,0,0,0]]}}"#).unwrap();
        assert!(task.valid());
        // Two authors corroborate topic 1, and two posts share conversation 0.
        assert_eq!(task.rank(), [2, 1, 3, 0]);
        let signals = task.external.as_mut().unwrap();
        signals.trending = false;
        assert!(!task.valid());
        let signals = task.external.as_mut().unwrap();
        signals.trending = true;
        signals.evidence.as_mut().unwrap()[0].0 = -1.;
        assert!(!task.valid());
        let evidence = task.external.as_mut().unwrap().evidence.as_mut().unwrap();
        evidence[0].0 = 0.;
        evidence.pop();
        assert!(!task.valid());
    }
    #[test]
    fn two_breakouts_can_beat_stale_inventory_but_an_author_cannot_take_over() {
        let task: Task = serde_json::from_str(r#"{"config":{"pageSize":4},"rows":[[0,[],[0]],[0,[],[1]],[0,[],[2]],[1,[],[3]]],"external":{"scores":[0,0,0,0],"trending":true,"evidence":[[1,200,0,0,0],[1,199,0,0,0],[1,198,0,0,0],[72,197,0,0,0]]}}"#).unwrap();
        assert!(task.valid());
        assert_eq!(task.rank(), [0, 1, 3, 2]);
    }

    #[test]
    fn external_repeats_and_bounds() {
        let mut task: Task = serde_json::from_str(r#"{"config":{"pageSize":4},"rows":[[0,[0],[0]],[0,[1],[1]],[1,[0],[0]],[2,[1],[2]]],"external":{"scores":[10,9,8,7],"trending":false}}"#).unwrap();
        assert!(task.valid());
        assert_eq!(task.rank(), [0, 3, 2, 1]);
        task.external.as_mut().unwrap().trending = true;
        assert_eq!(task.rank(), [0, 2, 3, 1]);
        task.rows[1].1.push(128);
        assert!(!task.valid());
        task.rows[1].1.clear();
        task.rows[0].2.clear();
        assert!(!task.valid());
    }
}

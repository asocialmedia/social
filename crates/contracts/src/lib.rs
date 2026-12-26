use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub page_size: usize,
    pub max_consecutive_per_author: Option<usize>,
    pub max_single_author_share: Option<f64>,
    pub max_single_topic_share: Option<f64>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Task {
    pub config: Config,
    pub rows: Vec<(u16, Vec<u16>, Vec<u16>)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sources: Option<Vec<u8>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weights: Option<[u8; 7]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub features: Option<Vec<[f64; 11]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub native: Option<Vec<[f64; 5]>>,
}
pub fn permutation(order: &[usize], size: usize) -> bool {
    let mut seen = vec![false; size];
    order.len() == size
        && order
            .iter()
            .all(|&i| i < size && !std::mem::replace(&mut seen[i], true))
}
impl Task {
    pub fn valid(&self) -> bool {
        let c = &self.config;
        let sources_valid = match (&self.sources, &self.weights) {
            (None, None) => true,
            (Some(s), Some(w)) => {
                s.len() == self.rows.len()
                    && s.iter().all(|&mask| mask < 128)
                    && w.iter().any(|&n| n > 0)
            }
            _ => false,
        };
        sources_valid
            && self.native.as_ref().is_none_or(|items| {
                self.features.is_some()
                    && items.len() == self.rows.len()
                    && items.iter().all(|[scale, fit, boost, seen, demotion]| {
                        (0.0..=1.0).contains(scale)
                            && fit.abs() <= 1_000_000.0
                            && (0.0..=1000.0).contains(boost)
                            && (0.0..=1.0).contains(seen)
                            && (0.0..=100.0).contains(demotion)
                    })
            })
            && (1..=1200).contains(&self.rows.len())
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
}

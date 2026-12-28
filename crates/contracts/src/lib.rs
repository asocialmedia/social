pub mod promotion;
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external: Option<External>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub neighborhood: Option<Neighborhood>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world: Option<WorldMix>,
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
    // Age in hours, upvotes, saves, comments, responses, relevance, seen fraction, demotion.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub momentum: Option<Vec<[f64; 8]>>,
}
// Age in hours, base score prior, category id, has image, has summary,
// headline simhash (hi u32, lo u32), engagement strength.
#[derive(Serialize, Deserialize, Clone, Copy)]
pub struct WorldSignal(
    pub f64,
    pub f64,
    pub u16,
    pub bool,
    pub bool,
    pub u32,
    pub u32,
    pub f64,
);
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct WorldMix {
    pub signals: Vec<WorldSignal>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recent_outlets: Option<Vec<(u16, u16)>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recent_categories: Option<Vec<(u16, u16)>>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct External {
    pub scores: Vec<f64>,
    pub trending: bool,
    // With evidence, scores contain only the viewer's bounded relevance prior.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Vec<TrendEvidence>>,
}
// Age in hours, likes, reposts, replies and quotes. Never send raw posts or viewer identities.
#[derive(Serialize, Deserialize, Clone, Copy)]
pub struct TrendEvidence(pub f64, pub u32, pub u32, pub u32, pub u32);
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Neighborhood {
    pub root: Vec<f64>,
    pub vectors: Vec<Vec<f64>>,
    pub evidence: Vec<[f64; 2]>,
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
        if let Some(world) = &self.world {
            let size = self.rows.len();
            return (1..=1200).contains(&size)
                && (1..=1200).contains(&self.config.page_size)
                && self.external.is_none()
                && self.neighborhood.is_none()
                && self.features.is_none()
                && self.native.is_none()
                && self.momentum.is_none()
                && self.sources.is_none()
                && self.weights.is_none()
                && world.signals.len() == size
                && world.signals.iter().all(|s| {
                    (0.0..=2232.0).contains(&s.0)
                        && s.1.is_finite()
                        && (-100.0..=100.0).contains(&s.1)
                        && usize::from(s.2) < size.max(64)
                        && s.7.is_finite()
                        && (0.0..=1000.0).contains(&s.7)
                })
                && world.recent_outlets.as_ref().is_none_or(|items| {
                    items.len() <= 128
                        && items
                            .iter()
                            .all(|&(id, count)| usize::from(id) < size.max(64) && count <= 1000)
                })
                && world.recent_categories.as_ref().is_none_or(|items| {
                    items.len() <= 128
                        && items
                            .iter()
                            .all(|&(id, count)| usize::from(id) < size.max(64) && count <= 1000)
                })
                && self.rows.iter().all(|(outlet, tags, media)| {
                    usize::from(*outlet) < size.max(64)
                        && tags.len() <= 2
                        && tags.iter().all(|&tag| usize::from(tag) < size * 2 + 64)
                        && media.len() <= 32
                });
        }
        if let Some(rows) = &self.momentum
            && (self.external.is_some()
                || self.neighborhood.is_some()
                || self.world.is_some()
                || self.features.is_some()
                || self.native.is_some()
                || self.sources.is_some()
                || rows.len() != self.rows.len()
                || !rows.iter().all(|row| {
                    (0.0..=2232.0).contains(&row[0])
                        && row[1..5]
                            .iter()
                            .all(|n| (0.0..=1e9).contains(n) && n.fract() == 0.)
                        && (0.0..=1.0).contains(&row[5])
                        && (0.0..=1.0).contains(&row[6])
                        && (0.0..=100.0).contains(&row[7])
                }))
        {
            return false;
        }
        if let Some(external) = &self.external {
            let size = self.rows.len();
            return (1..=256).contains(&size)
                && self.config.page_size == size
                && self.neighborhood.is_none()
                && self.features.is_none()
                && self.native.is_none()
                && self.sources.is_none()
                && self.weights.is_none()
                && external.scores.len() == size
                && external.scores.iter().all(|score| score.abs() <= 1e9)
                && external.evidence.as_ref().is_none_or(|rows| {
                    external.trending
                        && rows.len() == size
                        && external.scores.iter().all(|score| score.abs() <= 8.)
                        && rows.iter().all(|row| (0.0..=2232.0).contains(&row.0))
                })
                && self.rows.iter().all(|(author, tags, conversation)| {
                    usize::from(*author) < size
                        && tags.len() <= 32
                        && tags.iter().all(|&tag| usize::from(tag) < size * 32)
                        && conversation.len() == 1
                        && usize::from(conversation[0]) < size
                });
        }
        if let Some(n) = &self.neighborhood {
            let size = self.rows.len();
            return (1..=40).contains(&size)
                && self.config.page_size == size
                && self
                    .rows
                    .iter()
                    .all(|(_, t, m)| t.is_empty() && m.is_empty())
                && self.features.is_none()
                && self.native.is_none()
                && self.sources.is_none()
                && self.weights.is_none()
                && (1..=128).contains(&n.root.len())
                && n.vectors.len() == size
                && n.evidence.len() == size
                && n.vectors.iter().all(|v| v.len() == n.root.len())
                && n.root
                    .iter()
                    .chain(n.vectors.iter().flatten())
                    .chain(n.evidence.iter().flatten())
                    .all(|v| (0.0..=1e9).contains(v));
        }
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

use serde::{Deserialize, Serialize};

pub const VERSION: u8 = 1;
pub const MAX_BYTES: usize = 128 * 1024;
pub const MAX_ITEMS: usize = 32;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    pub version: u8,
    pub items: Vec<Item>,
}

// Keys are ephemeral positions in one request. No account, post or destination IDs.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub key: u8,
    pub text: String,
    pub card: String,
    pub commentary: bool,
}

impl Batch {
    pub fn valid(&self) -> bool {
        let mut seen = [false; MAX_ITEMS];
        self.version == VERSION
            && (1..=MAX_ITEMS).contains(&self.items.len())
            && self.items.iter().all(|item| {
                let key = usize::from(item.key);
                key < self.items.len()
                    && !std::mem::replace(&mut seen[key], true)
                    && !item.text.trim().is_empty()
                    && item.text.len() <= 8192
                    && item.card.len() <= 1024
            })
    }
}

// Only the first two classes establish both a seller and a concrete offer.
// A promotional preview on its own is review evidence, never a verdict.
#[derive(Serialize, Debug, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    ServiceOffer,
    CustomSolution,
    MerchantPreview,
    Commentary,
    Insufficient,
}

#[derive(Serialize)]
pub struct Assessment {
    pub key: u8,
    pub evidence: Evidence,
}

#[derive(Serialize)]
pub struct Results {
    pub version: u8,
    pub items: Vec<Assessment>,
}

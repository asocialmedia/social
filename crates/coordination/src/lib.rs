#![forbid(unsafe_code)]
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
pub struct Window {
    ceiling: usize,
    current: AtomicUsize,
    successes: AtomicUsize,
}
impl Window {
    pub fn new(ceiling: usize) -> Self {
        Self {
            ceiling,
            current: ceiling.into(),
            successes: 0.into(),
        }
    }
    pub fn limit(&self) -> usize {
        self.current.load(Relaxed)
    }
    pub fn failed(&self) {
        self.successes.store(0, Relaxed);
        self.current
            .try_update(Relaxed, Relaxed, |v| Some((v / 2).max(1)))
            .ok();
    }
    pub fn succeeded(&self) {
        if self.successes.fetch_add(1, Relaxed) >= self.limit() - 1 {
            self.successes.store(0, Relaxed);
            self.current
                .try_update(Relaxed, Relaxed, |v| Some((v + 1).min(self.ceiling)))
                .ok();
        }
    }
}
pub fn rendezvous(key: &str, origin: &str, weight: usize) -> f64 {
    let bytes = Sha256::new()
        .chain_update(key)
        .chain_update([0])
        .chain_update(origin)
        .finalize();
    let x = u64::from_be_bytes(bytes[..8].try_into().unwrap()) >> 12;
    -(((x + 1) as f64) / 4503599627370497.).ln() / weight as f64
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn adaptive_window() {
        let w = Window::new(4);
        w.failed();
        assert_eq!(w.limit(), 2);
        w.failed();
        w.failed();
        assert_eq!(w.limit(), 1);
        for _ in 0..30 {
            w.succeeded()
        }
        assert_eq!(w.limit(), 4)
    }
    #[test]
    fn weighted_affinity() {
        let wins = (0..1000)
            .filter(|i| rendezvous(&i.to_string(), "a", 3) < rendezvous(&i.to_string(), "b", 1))
            .count();
        assert!((680..820).contains(&wins))
    }
}

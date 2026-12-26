use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};
use tokio::sync::oneshot;

#[derive(Clone, Copy)]
pub enum Lane {
    Interactive,
    Refresh,
    Backfill,
}
const WEIGHTS: [i32; 3] = [8, 3, 1];
struct State {
    free: usize,
    queues: [VecDeque<oneshot::Sender<Permit>>; 3],
    credit: [i32; 3],
}
pub struct Gate(Mutex<State>);
pub struct Permit(Arc<Gate>);

impl Gate {
    pub fn new(free: usize) -> Arc<Self> {
        Arc::new(Self(Mutex::new(State {
            free,
            queues: Default::default(),
            credit: [0; 3],
        })))
    }

    pub async fn acquire(self: &Arc<Self>, lane: Lane) -> Option<Permit> {
        let rx = {
            let mut s = self.0.lock().unwrap();
            if s.free > 0 {
                s.free -= 1;
                return Some(Permit(self.clone()));
            }
            let queue = &mut s.queues[lane as usize];
            queue.retain(|tx| !tx.is_closed());
            if queue.len() >= 32 {
                return None;
            }
            let (tx, rx) = oneshot::channel();
            queue.push_back(tx);
            rx
        };
        rx.await.ok()
    }
}
impl Drop for Permit {
    fn drop(&mut self) {
        let mut s = self.0.0.lock().unwrap();
        {
            let mut total = 0;
            let mut next = None;
            for (i, weight) in WEIGHTS.into_iter().enumerate() {
                s.queues[i].retain(|tx| !tx.is_closed());
                if s.queues[i].is_empty() {
                    s.credit[i] = 0;
                    continue;
                }
                total += weight;
                s.credit[i] += weight;
                if next.is_none_or(|j| s.credit[i] > s.credit[j]) {
                    next = Some(i);
                }
            }
            let Some(i) = next else {
                s.free += 1;
                return;
            };
            s.credit[i] -= total;
            let tx = s.queues[i].pop_front().unwrap();
            // Release the lock before handing off. A cancelled receiver can immediately drop its grant.
            drop(s);
            drop(tx.send(Permit(self.0.clone())));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn weighted_service_and_cancelled_waiters() {
        let gate = Gate::new(1);
        let first = gate.acquire(Lane::Interactive).await.unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut tasks = vec![];
        for lane in [Lane::Interactive, Lane::Refresh, Lane::Backfill] {
            for _ in 0..15 {
                let gate = gate.clone();
                let tx = tx.clone();
                tasks.push(tokio::spawn(async move {
                    let _permit = gate.acquire(lane).await.unwrap();
                    tx.send(lane as usize).unwrap();
                }));
            }
        }
        tokio::task::yield_now().await;
        drop(first);
        let mut counts = [0; 3];
        for _ in 0..12 {
            counts[rx.recv().await.unwrap()] += 1;
        }
        assert_eq!(counts, [8, 3, 1]);
        for task in tasks {
            task.abort();
            let _ = task.await;
        }
        assert_eq!(gate.0.lock().unwrap().free, 1);
    }
}

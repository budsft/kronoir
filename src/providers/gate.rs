//! Spaces out requests to one provider and decides who goes first.

use std::{
    collections::VecDeque,
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use tokio::{
    sync::{Notify, Semaphore, SemaphorePermit},
    time::Instant,
};

/// Who is asking. A page that somebody is looking at always goes before a job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Lane {
    Page,
    Job,
}

/// What a provider allows.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Shortest time between the start of two requests.
    pub spacing: Duration,
    /// Most requests started within any minute.
    pub per_minute: Option<usize>,
    /// Most requests waiting for an answer at the same time.
    pub open: usize,
}

#[derive(Default)]
struct Pace {
    next: Option<Instant>,
    cooldown: Option<Instant>,
    starts: VecDeque<Instant>,
}

pub struct Gate {
    limits: Limits,
    /// Held by whoever is next, so requests start one after another.
    turn: tokio::sync::Mutex<()>,
    pace: Mutex<Pace>,
    pages_waiting: AtomicUsize,
    pages_done: Notify,
    open: Semaphore,
}

/// Counts a waiting page request, also when it is cancelled.
struct Waiting<'a>(&'a Gate);

impl<'a> Waiting<'a> {
    fn new(gate: &'a Gate) -> Self {
        gate.pages_waiting.fetch_add(1, Ordering::SeqCst);
        Self(gate)
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        if self.0.pages_waiting.fetch_sub(1, Ordering::SeqCst) == 1 {
            self.0.pages_done.notify_waiters();
        }
    }
}

impl Gate {
    pub fn new(limits: Limits) -> Self {
        Self {
            limits,
            turn: tokio::sync::Mutex::new(()),
            pace: Mutex::default(),
            pages_waiting: AtomicUsize::new(0),
            pages_done: Notify::new(),
            open: Semaphore::new(limits.open),
        }
    }

    /// Waits for permission to start one request. Keep the permit until the
    /// answer has arrived.
    pub async fn enter(&self, lane: Lane) -> SemaphorePermit<'_> {
        let _waiting = (lane == Lane::Page).then(|| Waiting::new(self));
        loop {
            if lane == Lane::Job {
                self.no_page_waits().await;
            }
            let turn = self.turn.lock().await;
            let permit = self.open.acquire().await.expect("the gate is never closed");
            let mut gave_way = false;
            while let Some(delay) = self.delay() {
                tokio::time::sleep(delay).await;
                gave_way = self.must_give_way(lane);
                if gave_way {
                    break;
                }
            }
            if gave_way || self.must_give_way(lane) {
                drop((permit, turn));
                continue;
            }
            self.started();
            return permit;
        }
    }

    /// Stops all requests for a while, because the provider asked for it.
    pub fn cool_down(&self, duration: Duration) {
        let until = Instant::now() + duration;
        let mut pace = self.pace();
        pace.cooldown = Some(pace.cooldown.map_or(until, |current| current.max(until)));
    }

    /// How long the provider still wants to be left alone.
    pub fn cooldown(&self) -> Duration {
        self.pace()
            .cooldown
            .map_or(Duration::ZERO, |until| until.saturating_duration_since(Instant::now()))
    }

    fn pace(&self) -> MutexGuard<'_, Pace> {
        self.pace.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn must_give_way(&self, lane: Lane) -> bool {
        lane == Lane::Job && self.pages_waiting.load(Ordering::SeqCst) > 0
    }

    async fn no_page_waits(&self) {
        loop {
            let done = self.pages_done.notified();
            if self.pages_waiting.load(Ordering::SeqCst) == 0 {
                return;
            }
            done.await;
        }
    }

    /// Time until the next request may start, or `None` when it may start now.
    fn delay(&self) -> Option<Duration> {
        let now = Instant::now();
        let mut pace = self.pace();
        let minute = Duration::from_secs(60);
        while pace.starts.front().is_some_and(|start| now.duration_since(*start) >= minute) {
            pace.starts.pop_front();
        }
        let window = match self.limits.per_minute {
            Some(most) if pace.starts.len() >= most => pace.starts.front().map(|start| *start + minute),
            _ => None,
        };
        let ready = [pace.next, pace.cooldown, window].into_iter().flatten().max()?;
        (ready > now).then(|| ready - now)
    }

    fn started(&self) {
        let now = Instant::now();
        let mut pace = self.pace();
        pace.next = Some(now + self.limits.spacing);
        if self.limits.per_minute.is_some() {
            pace.starts.push_back(now);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;

    fn gate(limits: Limits) -> Arc<Gate> {
        Arc::new(Gate::new(limits))
    }

    const SPACED: Limits = Limits { spacing: Duration::from_millis(100), per_minute: None, open: 8 };

    #[tokio::test(start_paused = true)]
    async fn requests_are_spaced_and_counted_per_minute() {
        let gate = gate(Limits { per_minute: Some(3), ..SPACED });
        let begin = Instant::now();
        let mut starts = Vec::new();
        for _ in 0..4 {
            drop(gate.enter(Lane::Job).await);
            starts.push(begin.elapsed().as_millis());
        }
        assert_eq!(starts[..3], [0, 100, 200]);
        assert!(starts[3] >= 60_000, "{starts:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn a_page_overtakes_waiting_jobs() {
        let gate = gate(SPACED);
        let order = Arc::new(Mutex::new(Vec::new()));
        let run = |lane, name: &'static str| {
            let (gate, order) = (gate.clone(), order.clone());
            tokio::spawn(async move {
                drop(gate.enter(lane).await);
                order.lock().unwrap().push(name);
            })
        };
        let mut tasks = vec![run(Lane::Job, "job 1"), run(Lane::Job, "job 2"), run(Lane::Job, "job 3")];
        // The first job has started and the second waits for its slot.
        tokio::time::sleep(Duration::from_millis(50)).await;
        tasks.push(run(Lane::Page, "page"));
        for task in tasks {
            task.await.unwrap();
        }
        assert_eq!(*order.lock().unwrap(), ["job 1", "page", "job 2", "job 3"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_cooldown_holds_everyone_back() {
        let gate = gate(SPACED);
        gate.cool_down(Duration::from_secs(5));
        gate.cool_down(Duration::from_secs(2));
        assert!(gate.cooldown() > Duration::from_secs(4));
        let begin = Instant::now();
        drop(gate.enter(Lane::Page).await);
        assert!(begin.elapsed() >= Duration::from_secs(5));
        assert_eq!(gate.cooldown(), Duration::ZERO);
    }

    #[tokio::test(start_paused = true)]
    async fn open_requests_are_limited_and_a_cancelled_page_frees_the_jobs() {
        let gate = gate(Limits { open: 1, ..SPACED });
        let held = gate.enter(Lane::Page).await;
        let waiting = tokio::time::timeout(Duration::from_secs(1), gate.enter(Lane::Page)).await;
        assert!(waiting.is_err());
        drop(held);
        // The page above gave up; it must not block jobs for ever.
        drop(tokio::time::timeout(Duration::from_secs(1), gate.enter(Lane::Job)).await.unwrap());
    }
}

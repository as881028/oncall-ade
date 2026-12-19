// Finite offline replay. The scenario clock advances only on valid demo ticks.
use crate::domain::Board;
use serde::{Deserialize, Serialize};

#[derive(Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Watch {
    pub threshold: u32,
    pub minutes: usize,
    pub next: u64,
    pub samples: Vec<Sample>,
    pub triggered: Option<usize>,
    pub recovered: Option<usize>,
    pub finding: String,
    pub blocked: bool,
    pub gap: bool,
}
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Sample {
    pub(crate) queue: u32,
    pub(crate) free: u32,
    pub(crate) offline: u32,
    pub(crate) wait: u32,
    pub at: u64,
    pub valid: bool,
}
const TRACE: [(u32, u32, u32, u32); 10] = [
    (5, 8, 0, 1),
    (12, 4, 0, 3),
    (28, 1, 0, 6),
    (45, 0, 5, 11),
    (58, 0, 5, 16),
    (68, 0, 5, 21),
    (54, 0, 0, 19),
    (32, 1, 0, 12),
    (14, 4, 0, 5),
    (5, 8, 0, 1),
];
impl Board {
    pub fn start_watch(&mut self, limit: &str, minutes: &str, now: u64) -> Result<(), String> {
        if !self.config.onboarded || self.watch.next != 0 {
            return Err("請先停止目前的觀察".into());
        }
        let threshold = limit
            .parse::<u32>()
            .ok()
            .filter(|n| (1..=999).contains(n))
            .ok_or("門檻需為 1 至 999")?;
        let minutes = minutes
            .parse::<usize>()
            .ok()
            .filter(|n| matches!(n, 5 | 10 | 15))
            .ok_or("觀察時間無效")?;
        self.model.runner = false;
        self.watch = Watch {
            threshold,
            minutes,
            next: now,
            ..Default::default()
        };
        self.watch_tick(now);
        Ok(())
    }
    pub fn investigate_watch(&mut self) -> Result<(), String> {
        let w = &mut self.watch;
        let start = w.triggered.ok_or("尚未觸發")?;
        if w.recovered.is_some()
            || w.next == 0
            || !w.finding.is_empty()
            || !w.samples.last().is_some_and(|s| s.valid)
        {
            return Err("目前無法查證".into());
        }
        if self.model.enabled {
            self.model.runner = true;
            w.blocked = false;
            return Ok(());
        }
        if !self.config.ai {
            if !w.blocked {
                w.blocked = true;
                self.notice("Runner 查證受阻，請檢查本機查證設定".into())
            }
            return Ok(());
        }
        let sample = &w.samples[start];
        w.blocked = false;
        w.finding = format!(
            "觸發時排隊 {} 件，可用 {} 台，離線 {} 台。{}",
            sample.queue,
            sample.free,
            sample.offline,
            if sample.offline > 0 && sample.free == 0 {
                "可用容量可能不足。先核對離線主機與等待中 Job 的 Tag，再看容量恢復後佇列是否下降。"
            } else {
                "目前無法判定原因。先比對新進 Job 數量與符合 Tag 的 Runner 容量。"
            }
        );
        Ok(())
    }
    pub fn watch_tick(&mut self, now: u64) {
        let w = &mut self.watch;
        if w.next == 0 || now < w.next {
            return;
        }
        let i = w.samples.len();
        let Some(&(queue, free, offline, wait)) = TRACE.get(i) else {
            w.next = 0;
            return;
        };
        let valid = !w.gap && now <= w.next + 5;
        w.samples.push(Sample {
            queue,
            free,
            offline,
            wait,
            at: now,
            valid,
        });
        w.next = if i + 1 == TRACE.len() { 0 } else { now + 5 };
        if !valid {
            return;
        }
        let high = w
            .samples
            .iter()
            .rev()
            .take_while(|s| s.valid && s.queue > w.threshold)
            .count();
        let low = w
            .samples
            .iter()
            .rev()
            .take_while(|s| s.valid && s.queue <= w.threshold)
            .count();
        if w.triggered.is_none() && high > w.minutes / 5 {
            w.triggered = Some(i);
            self.notice("本輪 1 件新事件 · Runner Queue 持續超標".into());
            if self.config.auto {
                let _ = self.investigate_watch();
            }
        } else if w.triggered.is_some() && w.recovered.is_none() && low >= 2 {
            w.recovered = Some(i);
            w.blocked = false;
            self.notice("Runner Queue 已恢復至門檻內，根因仍需核對".into())
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn start() -> Board {
        let mut b = Board::default();
        b.config.onboarded = true;
        b.config.auto = true;
        b.config.ai = true;
        b.start_watch("30", "10", 100).unwrap();
        b
    }
    #[test]
    fn duration_and_recovery() {
        let mut b = start();
        for t in [105, 110, 115, 120, 120] {
            b.watch_tick(t)
        }
        assert_eq!(b.watch.triggered, None);
        b.watch_tick(125);
        assert_eq!(b.watch.triggered, Some(5));
        assert!(b.watch.finding.contains("離線 5"));
        let mut b: Board = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
        for t in [130, 135, 140] {
            b.watch_tick(t)
        }
        assert_eq!(b.watch.recovered, None);
        b.watch_tick(145);
        assert_eq!(b.watch.recovered, Some(9));
        assert_eq!(b.notices.len(), 2);
        assert_eq!(b.watch.next, 0);
    }
    #[test]
    fn gap_breaks_streak() {
        let mut b = start();
        for t in [105, 110, 115, 120] {
            b.watch_tick(t)
        }
        b.watch.gap = true;
        b.watch_tick(125);
        b.watch.gap = false;
        for t in [130, 135, 140, 145] {
            b.watch_tick(t)
        }
        assert!(b.watch.triggered.is_none() && b.notices.is_empty());
    }
    #[test]
    fn retry_and_missing_recovery() {
        let mut b = start();
        b.config.ai = false;
        for t in (105..=125).step_by(5) {
            b.watch_tick(t)
        }
        assert!(b.watch.blocked && b.watch.finding.is_empty());
        b.config.ai = true;
        b.investigate_watch().unwrap();
        assert!(b.investigate_watch().is_err());
        for t in [130, 135, 140, 160] {
            b.watch_tick(t)
        }
        assert!(b.watch.recovered.is_none());
    }
    #[test]
    fn manual_and_threshold() {
        let mut b = start();
        b.config.auto = false;
        for t in (105..=125).step_by(5) {
            b.watch_tick(t)
        }
        assert!(b.watch.finding.is_empty());
        b.investigate_watch().unwrap();
        assert!(b.start_watch("10", "5", 130).is_err());
        b.watch.next = 0;
        b.start_watch("68", "5", 130).unwrap();
        for t in (135..=175).step_by(5) {
            b.watch_tick(t)
        }
        assert!(b.watch.triggered.is_none());
    }
}

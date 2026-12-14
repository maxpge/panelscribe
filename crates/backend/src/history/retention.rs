//! The retention plan (`docs/M1-DESIGN.md`, Section 6.2). A pure function.

use std::collections::{BTreeSet, HashSet};

use crate::clock::Timestamp;
use crate::types::SnapshotKind;

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;
const WEEK_MS: i64 = 7 * DAY_MS;

/// One snapshot for the plan.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RetentionItem {
    /// The snapshot ID.
    pub snapshot_id: String,
    /// The kind.
    pub kind: SnapshotKind,
    /// The time of the snapshot.
    pub created_at: Timestamp,
}

/// The result of the plan.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct RetentionPlan {
    /// The snapshot IDs to keep.
    pub keep: Vec<String>,
    /// The snapshot IDs to remove.
    pub remove: Vec<String>,
}

/// Make the plan. `pinned` holds the snapshot IDs that must stay, for example the snapshot of
/// `bulk-change.json`.
pub fn plan_retention(
    items: &[RetentionItem],
    pinned: &BTreeSet<String>,
    now: Timestamp,
) -> RetentionPlan {
    let mut plan = RetentionPlan::default();
    let mut others: Vec<&RetentionItem> = Vec::new();
    for item in items {
        if item.kind == SnapshotKind::Milestone {
            plan.keep.push(item.snapshot_id.clone());
        } else {
            others.push(item);
        }
    }
    // Newest first. If two times are equal, the larger ID is newer.
    others.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| b.snapshot_id.cmp(&a.snapshot_id))
    });
    let mut hours: HashSet<i64> = HashSet::new();
    let mut days: HashSet<i64> = HashSet::new();
    for (index, item) in others.iter().enumerate() {
        let ms = item.created_at.as_millis();
        let hour = ms.div_euclid(HOUR_MS);
        let day = ms.div_euclid(DAY_MS);
        let age = (now.as_millis() - ms).max(0);
        let always = index == 0 || pinned.contains(&item.snapshot_id) || age <= DAY_MS;
        let before_kind = item.kind.is_before() && age <= WEEK_MS;
        let keep = if always || before_kind {
            true
        } else if age <= WEEK_MS {
            !hours.contains(&hour)
        } else {
            !days.contains(&day)
        };
        // "Newer snapshot" means each newer snapshot that is not a milestone, kept or not.
        hours.insert(hour);
        days.insert(day);
        if keep {
            plan.keep.push(item.snapshot_id.clone());
        } else {
            plan.remove.push(item.snapshot_id.clone());
        }
    }
    plan
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::Clock;
    use crate::clock::ManualClock;
    use std::time::Duration;

    fn at(text: &str) -> Timestamp {
        Timestamp::parse_iso(text).unwrap()
    }

    fn item(id: &str, kind: SnapshotKind, time: &str) -> RetentionItem {
        RetentionItem {
            snapshot_id: id.to_owned(),
            kind,
            created_at: at(time),
        }
    }

    #[test]
    fn the_example_of_the_design_gives_the_expected_result() {
        use SnapshotKind::*;
        let items = vec![
            item("a", Auto, "2026-12-14T11:50:00.000Z"),
            item("b", Auto, "2026-12-13T13:10:00.000Z"),
            item("c", Auto, "2026-12-13T10:40:00.000Z"),
            item("d", Auto, "2026-12-13T10:05:00.000Z"),
            item("e", BeforeRestore, "2026-12-10T15:20:00.000Z"),
            item("f", Auto, "2026-12-10T15:05:00.000Z"),
            item("g", Auto, "2026-12-05T09:00:00.000Z"),
            item("h", BeforeExport, "2026-12-05T08:00:00.000Z"),
            item("i", Milestone, "2026-11-01T08:00:00.000Z"),
        ];
        let plan = plan_retention(&items, &BTreeSet::new(), at("2026-12-14T12:00:00.000Z"));
        let mut keep = plan.keep.clone();
        keep.sort();
        let mut remove = plan.remove.clone();
        remove.sort();
        assert_eq!(keep, ["a", "b", "c", "e", "g", "i"]);
        assert_eq!(remove, ["d", "f", "h"]);
    }

    #[test]
    fn a_negative_age_counts_as_zero_and_equal_times_use_the_id() {
        use SnapshotKind::*;
        let items = vec![
            item("x1", Auto, "2026-12-20T10:00:00.000Z"),
            item("x2", Auto, "2026-12-20T10:00:00.000Z"),
        ];
        let plan = plan_retention(&items, &BTreeSet::new(), at("2026-12-14T12:00:00.000Z"));
        assert_eq!(plan.keep, ["x2", "x1"]);
        assert!(plan.remove.is_empty());
    }

    /// A small fixed-seed generator (SplitMix64). The tests need no random crate.
    struct Random(u64);

    impl Random {
        fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }

        fn below(&mut self, limit: u64) -> u64 {
            self.next() % limit
        }
    }

    fn random_items(random: &mut Random, start: i64, count: usize) -> Vec<RetentionItem> {
        let kinds = SnapshotKind::ALL;
        (0..count)
            .map(|index| {
                let offset = random.below(60 * DAY_MS as u64) as i64;
                let kind = if random.below(4) == 0 {
                    kinds[random.below(kinds.len() as u64) as usize]
                } else {
                    SnapshotKind::Auto
                };
                RetentionItem {
                    snapshot_id: format!("s{index:04}"),
                    kind,
                    created_at: Timestamp::from_millis(start + offset),
                }
            })
            .collect()
    }

    fn kept(items: &[RetentionItem], plan: &RetentionPlan) -> Vec<RetentionItem> {
        items
            .iter()
            .filter(|item| plan.keep.contains(&item.snapshot_id))
            .cloned()
            .collect()
    }

    #[test]
    fn random_lists_have_the_properties_of_the_design() {
        let seed = 0x5eed_2026_1214_u64;
        println!("retention seed: {seed:#x}");
        let mut random = Random(seed);
        let start = at("2026-10-01T00:00:00.000Z").as_millis();
        for round in 0..200 {
            let items = random_items(&mut random, start, 5 + (round % 60));
            let mut pinned = BTreeSet::new();
            if round % 2 == 1 {
                for item in items.iter().take(3) {
                    pinned.insert(item.snapshot_id.clone());
                }
            }
            let now = Timestamp::from_millis(start + 61 * DAY_MS);
            let plan = plan_retention(&items, &pinned, now);
            assert_eq!(plan.keep.len() + plan.remove.len(), items.len());

            // Each milestone, each pinned snapshot and the newest snapshot stay.
            for item in &items {
                if item.kind == SnapshotKind::Milestone || pinned.contains(&item.snapshot_id) {
                    assert!(plan.keep.contains(&item.snapshot_id));
                }
            }
            let newest = items
                .iter()
                .filter(|item| item.kind != SnapshotKind::Milestone)
                .max_by(|a, b| {
                    a.created_at
                        .cmp(&b.created_at)
                        .then_with(|| a.snapshot_id.cmp(&b.snapshot_id))
                });
            if let Some(newest) = newest {
                assert!(plan.keep.contains(&newest.snapshot_id));
            }

            // The function is idempotent.
            let again = plan_retention(&kept(&items, &plan), &pinned, now);
            assert!(again.remove.is_empty(), "round {round}");

            // No two kept snapshots older than 7 days have the same day number, except pinned ones.
            let mut days = HashSet::new();
            for item in kept(&items, &plan) {
                let old = now.as_millis() - item.created_at.as_millis() > WEEK_MS;
                if old
                    && item.kind != SnapshotKind::Milestone
                    && !pinned.contains(&item.snapshot_id)
                {
                    assert!(
                        days.insert(item.created_at.as_millis().div_euclid(DAY_MS)),
                        "round {round}"
                    );
                }
            }
        }
    }

    #[test]
    fn hourly_applications_give_the_result_of_one_application() {
        let seed = 0x0bad_f00d_u64;
        println!("retention steps seed: {seed:#x}");
        let mut random = Random(seed);
        let start = at("2026-10-01T00:00:00.000Z").as_millis();
        for round in 0..20 {
            let mut items = random_items(&mut random, start, 40);
            items.sort_by_key(|item| item.created_at);
            let pinned: BTreeSet<String> = if round % 2 == 0 {
                BTreeSet::new()
            } else {
                items
                    .iter()
                    .take(2)
                    .map(|i| i.snapshot_id.clone())
                    .collect()
            };
            let clock = ManualClock::new(Timestamp::from_millis(start));
            let end = Timestamp::from_millis(start + 70 * DAY_MS);
            let mut store: Vec<RetentionItem> = Vec::new();
            let mut next = 0;
            while clock.now() < end {
                while next < items.len() && items[next].created_at <= clock.now() {
                    store.push(items[next].clone());
                    next += 1;
                }
                let plan = plan_retention(&store, &pinned, clock.now());
                store = kept(&store, &plan);
                clock.advance(Duration::from_secs(3600));
            }
            let last = plan_retention(&store, &pinned, clock.now());
            store = kept(&store, &last);
            let once = plan_retention(&items, &pinned, clock.now());
            let mut stepwise: Vec<String> = store.iter().map(|i| i.snapshot_id.clone()).collect();
            stepwise.sort();
            let mut direct = once.keep.clone();
            direct.sort();
            assert_eq!(stepwise, direct, "round {round}");
        }
    }
}

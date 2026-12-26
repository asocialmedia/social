use contracts::{External, Task};

// The trusted caller selects eligible copies and replaces all identities with dense equality groups.
pub fn order(task: &Task, signals: &External) -> Vec<usize> {
    let size = task.rows.len();
    let mut authors = vec![0_u16; size];
    let mut topics = vec![0_u16; size * 32];
    let mut conversations = vec![false; size];
    let mut remaining: Vec<_> = (0..size).collect();
    let mut result = Vec::with_capacity(size);
    while !remaining.is_empty() {
        let mut best = f64::NEG_INFINITY;
        let mut selected = 0;
        for (position, &i) in remaining.iter().enumerate() {
            let (author, tags, conversation) = &task.rows[i];
            let counts = tags.iter().map(|&tag| topics[usize::from(tag)].min(3));
            let saturation = if signals.trending {
                f64::from(counts.max().unwrap_or(0))
            } else {
                f64::from(counts.sum::<u16>()) / tags.len().max(1) as f64
            };
            let repeat = !signals.trending && conversations[usize::from(conversation[0])];
            let penalty = f64::from(authors[usize::from(*author)]) * 8.
                + saturation * 0.8
                + f64::from(repeat);
            let score = signals.scores[i] - penalty;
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

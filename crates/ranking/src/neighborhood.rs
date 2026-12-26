use contracts::Neighborhood;

fn cosine(a: &[f64], b: &[f64]) -> f64 {
    let (dot, left, right) = a.iter().zip(b).fold((0., 0., 0.), |(d, l, r), (x, y)| {
        (d + x * y, l + x * x, r + y * y)
    });
    if left == 0. || right == 0. {
        0.
    } else {
        dot / (left * right).sqrt()
    }
}

// Distributional embeddings share one coordinate per neighboring topic.
// Greedy cosine clusters rotate representatives before returning synonyms.
pub fn order(graph: &Neighborhood) -> Vec<usize> {
    let mut scores: Vec<_> = graph
        .vectors
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let [documents, readers] = graph.evidence[i];
            (
                i,
                documents.ln_1p() + 2. * cosine(&graph.root, v) + 0.5 * readers.ln_1p().min(4.),
            )
        })
        .collect();
    scores.sort_by(|a, b| b.1.total_cmp(&a.1));
    let mut clusters: Vec<Vec<usize>> = vec![];
    for (index, _) in scores {
        if let Some(cluster) = clusters
            .iter_mut()
            .find(|c| cosine(&graph.vectors[c[0]], &graph.vectors[index]) >= 0.8)
        {
            cluster.push(index);
        } else {
            clusters.push(vec![index]);
        }
    }
    (0..graph.vectors.len())
        .flat_map(|round| clusters.iter().filter_map(move |c| c.get(round).copied()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn similarity_collaboration_and_diversity() {
        let mut graph = Neighborhood {
            root: vec![1., 0.],
            vectors: vec![vec![1., 0.], vec![2., 0.], vec![0., 1.]],
            evidence: vec![[5., 0.]; 3],
        };
        assert_eq!(order(&graph), [0, 2, 1]);
        graph.evidence[1][1] = 8.;
        assert_eq!(order(&graph), [1, 2, 0]);
        graph.root = vec![0., 1.];
        assert_eq!(order(&graph), [2, 1, 0]);
        assert_eq!(cosine(&[0.], &[0.]), 0.);
    }
}

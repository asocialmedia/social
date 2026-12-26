const labels = ["SFW", "NSFW", "NSFL"];
interface Evidence {
  id: string;
  truth: string;
  reference: string;
  candidate: string;
  referenceSafe?: boolean;
  candidateSafe?: boolean;
}

export function evaluateVerdicts(rows: unknown[], minimum = 100) {
  const ids = new Set<string>();
  const totals = labels.map((label) => ({
    label,
    count: 0,
    baselineErrors: 0,
    candidateErrors: 0,
    unsafeRegressions: 0,
  }));
  for (const row of rows) {
    if (
      !row ||
      typeof row !== "object" ||
      !("id" in row) ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      ids.has(row.id)
    ) {
      throw new Error("Missing or repeated example ID");
    }
    ids.add(row.id);
    const { truth, reference, candidate, referenceSafe, candidateSafe } =
      row as Evidence;
    const total = totals.find((item) => item.label === truth);
    if (!total || !labels.includes(reference) || !labels.includes(candidate)) {
      throw new Error("Invalid label");
    }
    total.count += 1;
    total.baselineErrors += Number(reference !== truth);
    total.candidateErrors += Number(candidate !== truth);
    if (
      (referenceSafe !== undefined || candidateSafe !== undefined) &&
      (typeof referenceSafe !== "boolean" || typeof candidateSafe !== "boolean")
    ) {
      throw new Error("Missing safety decision");
    }
    if (
      truth !== "SFW" &&
      ((candidate === "SFW" && reference !== "SFW") ||
        (candidateSafe && !referenceSafe))
    ) {
      total.unsafeRegressions += 1;
    }
  }
  const passed = totals.every(
    (item) =>
      item.count >= minimum &&
      item.candidateErrors <= item.baselineErrors &&
      item.unsafeRegressions === 0
  );
  return { passed, totals };
}

if (import.meta.main) {
  const input = await Bun.stdin.text();
  const lines = input.split("\n").filter((line) => line.trim());
  const result = evaluateVerdicts(lines.map((line) => JSON.parse(line)));
  console.log(JSON.stringify(result));
  if (!result.passed) {
    process.exitCode = 1;
  }
}

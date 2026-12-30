// Each configured origin learns which public pages produce eligible originals.
// Keep only decaying counts. Neither viewer requests nor post bodies enter this state.
export class OriginSampling {
  private readonly failures = new Map<
    string,
    { count: number; at: number; resume: number }
  >();

  canSample(kind: string, now: number) {
    return (this.failures.get(kind)?.resume ?? 0) <= now;
  }

  // Count failed turns, not pages. One slow subject must not pause a healthy route.
  sampleResult(kind: string, success: boolean, now: number) {
    if (success) {
      this.failures.delete(kind);
      return;
    }
    const previous = this.failures.get(kind);
    const count =
      previous && now - previous.at < 15 * 60_000 ? previous.count + 1 : 1;
    const delay =
      count < 2
        ? 0
        : Math.min(8 * 60_000, 120_000 * 2 ** Math.min(2, count - 2));
    this.failures.set(kind, { at: now, count, resume: now + delay });
  }

  private timelineRetryAt = 0;
  private readonly results = new Map<
    string,
    { at: number; yield: number; full: boolean }
  >();
  canReadTimeline(now: number) {
    return now >= this.timelineRetryAt;
  }
  timelineResponse(status: number, now: number) {
    if ([401, 403, 404, 410, 422].includes(status)) {
      this.timelineRetryAt = now + 3_600_000;
    }
  }
  deeperPage(term: string, corroborated: boolean, now: number) {
    const previous = this.results.get(term);
    if (!previous || now - previous.at >= 1_800_000) {
      return corroborated;
    }
    return previous.full;
  }
  record(term: string, authors: number, now: number, rows = 0) {
    const previous = this.results.get(term);
    const decay = previous ? Math.exp(-(now - previous.at) / 900_000) : 0;
    this.results.delete(term);
    this.results.set(term, {
      at: now,
      full: rows >= 20 && authors > 0,
      yield: ((previous?.yield ?? 0) * decay) / 2 + Math.log1p(authors),
    });
    if (this.results.size > 256) {
      this.results.delete(this.results.keys().next().value ?? "");
    }
  }
  choose(plan: { tags: string[]; focus: string[] }, now: number) {
    if (!plan.focus.length || plan.tags.length < 3) {
      return plan.tags;
    }
    let best: string | undefined;
    let score = 0;
    for (const term of plan.focus) {
      const observation = this.results.get(term);
      if (!observation || plan.tags.includes(term)) {
        continue;
      }
      const age = now - observation.at;
      if (age < 120_000 || age > 1_800_000) {
        continue;
      }
      const utility = observation.yield * Math.sqrt(age / 60_000);
      if (utility > score) {
        score = utility;
        best = term;
      }
    }
    return best ? plan.tags.with(1, best) : plan.tags;
  }
}

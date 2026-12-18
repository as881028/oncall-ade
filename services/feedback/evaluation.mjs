// Synthetic replies use structured evidence labels. No language model is called.
export function evaluate(events) {
  const ordered = events.toSorted(
    (a, b) => a.time - b.time || a.key.localeCompare(b.key),
  );
  const first = ordered.find(
    (e) => e.kind === "analysis" && e.data.round === "standard" && e.data.first,
  );
  const reply = ordered.findLast(
    (e) => e.kind === "reply" && e.data.public && e.data.substantive,
  );
  const correction = ordered.findLast((e) => e.kind === "correction");
  const proof = ordered.findLast((e) => e.kind === "proof");
  const early = !!(reply && first && reply.time < first.time);
  let adoption = null,
    correct = null;
  if (first && reply && !early) {
    const a = reply.data;
    const same =
      a.text?.replace(/[\s，。！]/gu, "") ===
      first.data.turn.answer.replace(/[\s，。！]/gu, "");
    adoption =
      correction?.data.rating ??
      (same || a.samePlan
        ? "Adopt"
        : a.partial
          ? "Modify"
          : a.different
            ? "Reject"
            : null);
  }
  if (first && proof?.data.reference) {
    if (proof.data.result === "effective") correct = true;
    if (proof.data.result === "missingStep") correct = false;
  }
  return {
    first: first?.key,
    reply: reply?.key,
    early,
    adoption,
    correct,
    difference: reply?.data.difference,
    reasonMismatch: !!proof?.data.reasonMismatch,
  };
}

export function metrics(rows) {
  const known = rows.filter((x) => x.adoption);
  const judged = rows.filter((x) => x.correct !== null);
  return {
    count: rows.length,
    adoption: known.length
      ? known.filter((x) => x.adoption === "Adopt").length / known.length
      : null,
    correctness: judged.length
      ? judged.filter((x) => x.correct).length / judged.length
      : null,
    unrated: rows.length - known.length,
    pending: rows.length - judged.length,
  };
}

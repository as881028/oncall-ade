import type { Board } from "./main";
import { checkedTopics, visibleCase } from "./laterUpdates.ts";

type Message = Board["agent"]["messages"][number];
export type DailyAnswer = Pick<Message, "number" | "time" | "question" | "topics">;

// The snapshot only carries reply numbers. Use the original, still visible
// reply and the same evidence rules as its later-updates panel.
export function dailyQuestions(b: Board, summary: Message): DailyAnswer[] {
  if (!b.model.enabled || summary.daily_start === undefined || !summary.daily_answers?.length) return [];
  const candidates = new Set(summary.daily_answers);
  const answers: DailyAnswer[] = [];
  for (const m of b.agent.messages) {
    if (!candidates.has(m.number) || m.number <= b.model.reset_at || m.number >= summary.number ||
        m.time < summary.daily_start || m.time > summary.time || m.retry ||
        !m.question.trim() || !m.text.trim() || m.sent?.cases?.some(id => !visibleCase(b.cases[id]))) continue;
    const topics = checkedTopics(b, m);
    if (topics.length) answers.push({number: m.number, time: m.time, question: m.question, topics});
  }
  return answers.sort((a, z) => z.time - a.time || z.number - a.number);
}

function fold(value: string) {
  return value.normalize("NFKC").toUpperCase();
}

export function questionPage(answers: DailyAnswer[], query: string, page: number) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const found = answers.filter(a => {
    const text = fold([a.question, ...a.topics].join(" "));
    return terms.every(term => text.includes(term));
  });
  const pages = Math.max(1, Math.ceil(found.length / 10));
  const index = Math.min(Math.max(page, 0), pages - 1);
  return {rows: found.slice(index * 10, index * 10 + 10), count: found.length, pages, index};
}

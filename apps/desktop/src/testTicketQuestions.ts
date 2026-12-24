import type { Board } from "./main";

const call = window.__TAURI__.core.invoke;

export async function testTicketQuestions(
  initial: Board,
  wait: (predicate: () => boolean) => Promise<void>,
  find: (label: string) => HTMLButtonElement | undefined,
  enterText: (element: HTMLInputElement, value: string) => void,
) {
  const mode = initial.config.scenario.slice(6);
  const readWorkspace = () => call<Board>("action", { op: "read", id: "", value: "" });
  const button = () => document.querySelector<HTMLButtonElement>("button.waiting");
  const article = () => document.querySelector<HTMLElement>('[data-human-ticket="OPS-401"]');
  const until = async (test: (b: Board) => boolean, what: string) => {
    for (let i = 0; i < 140; i++) {
      const b = await readWorkspace();
      if (test(b)) return b;
      if (i === 139)
        throw Error(
          what +
            " " +
            JSON.stringify([
              b.model.status,
              b.model.executing,
              Object.keys(b.model.questions ?? {}),
              Object.values(b.cases).map((c) => [
                c.id,
                c.sessions.standard?.state,
                c.sessions.standard?.issue?.summary,
              ]),
            ]),
        );
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw Error(what);
  };
  const secondDone = (b: Board) => b.cases["OPS-402"]?.sessions.standard?.state === "done";
  if (["default", "denied", "noask"].includes(mode)) {
    const b = await until(
      (b) => secondDone(b) && b.cases["OPS-401"]?.sessions.standard?.state === "done",
      "plain question blocked worker",
    );
    if (button() || Object.keys(b.model.questions ?? {}).length)
      throw Error("plain text became an interactive tool");
    await call("smoke_done");
    return;
  }
  const board = await until(
    (b) =>
      !!b.model.questions?.["OPS-401"] &&
      (mode === "serial" ||
        mode === "withdraw" ||
        (mode === "early" ? b.model.executing?.[0] === "OPS-402" : secondDone(b))),
    "unexpected waiting state",
  );
  const first = board.cases["OPS-401"].sessions.standard;
  const key = board.model.questions!["OPS-401"].key;
  if (
    first.state !== "running" ||
    (!["early", "withdraw"].includes(mode) && (board.model.question || board.model.executing))
  )
    throw Error("worker still occupied");
  await wait(() => !!button());
  button()!.click();
  await wait(() => !!article()?.getClientRects().length);
  if (
    !article()!.textContent!.includes("請確認環境？  SYNTHETIC_ASK") ||
    !article()!.textContent!.includes("核對環境")
  )
    throw Error("question changed");
  const denied = async (id: string, answer: string) => {
    let failed = false;
    try {
      await call("action", {
        op: "answer_question",
        id,
        value: JSON.stringify({ key, action: "answer", answers: [[answer]] }),
      });
    } catch {
      failed = true;
    }
    if (!failed) throw Error("invalid or duplicate answer accepted");
  };
  await denied("OPS-402", "測試");
  const otherAssigned = !!board.cases["OPS-402"];
  const mention = "OPS-402 的資料";
  const answer = "SYNTHETIC_ANSWER";
  if (otherAssigned) await denied("OPS-401", mention);
  if (mode === "withdraw" || mode === "cancel") {
    if (mode === "cancel") find("取消本輪調查")!.click();
    await until((b) => secondDone(b) && !b.model.questions?.["OPS-401"], "stale question");
    await denied("OPS-401", "已失效");
    if (await call("ticket_question", { id: "OPS-401", key })) throw Error("expired question exposed");
    await wait(() => !article() && !button());
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await call("smoke_done");
    return;
  }
  if (mode === "long") {
    await new Promise((resolve) => setTimeout(resolve, 182000));
    if ((await readWorkspace()).model.questions?.["OPS-401"]?.key !== key)
      throw Error("expired while parked");
  }
  const submit = () => article()?.querySelector<HTMLButtonElement>("button.primary");
  enterText(article()!.querySelector("input")!, otherAssigned ? answer : mention);
  await wait(() => !!submit() && !submit()!.disabled);
  submit()!.click();
  const submitted = await until(
    (b) => !b.model.questions?.["OPS-401"] || b.model.questions["OPS-401"].queued,
    "answer not accepted",
  );
  if (
    mode === "early" &&
    (!submitted.model.questions?.["OPS-401"]?.queued || submitted.model.executing?.[0] !== "OPS-402")
  )
    throw Error("answer interrupted running ticket");
  if (!otherAssigned) await denied("OPS-401", answer);
  await denied("OPS-401", "重送");
  const after = await until(
    (b) => secondDone(b) && b.cases["OPS-401"].sessions.standard.state === "done",
    "both tickets did not finish",
  );
  if (after.cases["OPS-401"].sessions.standard.generation !== first.generation)
    throw Error("generation changed");
  for (const id of ["OPS-401", "OPS-402"]) {
    const generation = after.cases[id].sessions.standard.generation;
    const raw = await call<{ parts: string[] | null }>("opencode_final_text", { id, generation });
    const expected = JSON.stringify({
      conclusion: id + " 已核對延遲",
      evidence: [id + " 工單延遲"],
      gaps: [],
      next: "確認影響時段",
    });
    if (raw.parts?.join("") !== expected) throw Error("verbatim final missing " + id);
  }
  await wait(() => !article() && !button());
  await call("smoke_done");
}

type Wait = (test: () => boolean) => Promise<void>;
function nav(name: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>(".sidebar > button")].find(b=>b.innerText.startsWith(name));
  if (!button) throw Error("Diagnostic navigation missing"); button.click();
}
export async function enableSafeDiagnostics(wait: Wait) {
  nav("設定"); await wait(()=>!!document.querySelector("[data-diagnostics-toggle]"));
  const toggle=document.querySelector<HTMLInputElement>("[data-diagnostics-toggle]")!;
  if (toggle.checked) throw Error("Diagnostics not off by default");
  toggle.click(); await wait(()=>toggle.checked);
  nav("值班對話"); await wait(()=>!!document.querySelector(".composer input")?.getClientRects().length);
}
export async function verifySafeDiagnostics(wait: Wait) {
  nav("設定");
  const area=()=>document.querySelector<HTMLTextAreaElement>("[data-diagnostics-text]");
  await wait(()=>!!area()?.value.includes('"delivery"'));
  const text=area()!.value, snapshot=JSON.parse(text);
  if (!snapshot.enabled || /OPS-|desk_|fixture|example|token|服務延遲|工單延遲|SENTINEL/.test(text)) throw Error("Unsafe diagnostic export");
  const run=snapshot.runs.find((r:any)=>r.events.some((e:any)=>e.stage==="delivery"&&e.status==="success"));
  if (!run || !/^[a-f0-9]{24}$/.test(run.run_id) || !run.events.some((e:any)=>e.stage==="output"&&e.status==="success")) throw Error("Incomplete diagnostic stages");
  if (!run.events.every((e:any)=>"field_path" in e && "rule_id" in e) || !run.events.some((e:any)=>e.field_path==="output.evidence.[*]" && e.rule_id==="E001")) throw Error("Missing actual field rejection: " + JSON.stringify(run.events));
  document.querySelector<HTMLButtonElement>("[data-diagnostics-copy]")!.click();
  await wait(()=>!!document.querySelector("[data-diagnostics-status]")?.textContent?.includes("複製"));
  document.querySelector<HTMLInputElement>("[data-diagnostics-toggle]")!.click();
  await wait(()=>!JSON.parse(area()!.value).enabled && JSON.parse(area()!.value).runs.length===0);
  nav("值班對話"); await wait(()=>!!document.querySelector(".composer input")?.getClientRects().length);
}

//! Opt-in comparison of one synthetic Ticket. The runner owns the temporary
//! OpenCode profile. No automatic investigation worker or external feed runs.
use super::*;
use crate::{native, storage};
use std::{
    env, fs,
    path::PathBuf,
    sync::{mpsc, Mutex},
};

#[derive(Deserialize)]
struct Input {
    id: String,
    title: String,
    service: String,
    description: String,
    question: String,
}

fn path(name: &str) -> PathBuf {
    PathBuf::from(env::var_os(name).expect(name))
}

#[test]
#[ignore = "requires explicit comparison runner and isolated OpenCode profile"]
fn opencode_ticket_comparison() {
    assert_eq!(env::var("ADE_COMPARISON_RUN").as_deref(), Ok("1"));
    let home = path("HOME").canonicalize().unwrap();
    assert_eq!(home, path("ADE_COMPARISON_HOME").canonicalize().unwrap());
    assert!([PathBuf::from("/tmp"), env::temp_dir()].iter().any(|dir| {
        dir.canonicalize()
            .is_ok_and(|base| home != base && home.starts_with(base))
    }));
    assert!(path("ADE_OPENCODE_BIN").is_absolute());
    let file = path("ADE_COMPARISON_CASE").canonicalize().unwrap();
    let output = path("ADE_COMPARISON_OUT");
    assert!(file.starts_with(&home));
    assert!(output
        .parent()
        .unwrap()
        .canonicalize()
        .unwrap()
        .starts_with(&home));
    let case: Input = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    let id = case.id.as_str();
    assert!(id.starts_with("LAB-") && company::assigned::valid_id(id));
    assert!(case.description.chars().count() <= 1200);
    let out = fs::File::create_new(&output).unwrap();
    let path = output.with_extension("sqlite");
    fs::File::create_new(&path).unwrap();
    let app = Arc::new(App {
        board: Mutex::new(storage::load(&path).unwrap()),
        path,
    });
    let t = now();
    let page = json!({"structuredContent":{"workspace":"lab","complete":true,"total":1,"issues":[{
        "id":id,"title":case.title,"service":case.service,"severity":3,"opened":t,"updated":t,
        "assigned_to_me":true,"open":true
    }]}});
    app.change(|b| {
        b.config.onboarded = true;
        b.config.auto = false;
        b.config.native = false;
        b.config.jira = "company".into();
        b.model.enabled = true;
        b.model.company = true;
        b.model.analysis_engine = "opencode".into();
        dispatch::select_model(b, "opencode")?;
        company::assigned::fixture_poll(b, page.clone(), "lab", t);
        b.cases.get_mut(id).expect("valid fixture").description = case.description;
        ticket::investigate(b, id, &case.question, t)
    })
    .unwrap();
    let job = next(&app.board.lock().unwrap(), now()).expect("Ticket was not dispatched");
    assert_eq!(job.input["question"], case.question);
    assert_eq!(job.topics, [id]);
    let mut request = None;
    app.change(|b| {
        assert!(claim(b, &job)?);
        progress::accepted(b, &job);
        request = Some(analysis::Request::from_job(b, &job, now()));
        Ok(())
    })
    .unwrap();
    let request = request.unwrap();
    assert!(matches!(&request, analysis::Request::Ticket {id: target, ..} if target==id));

    // Keep the one assignment current during a long tool call, just as the
    // normal read-only poller does. No new prompt is queued by a refresh.
    let hub = native::Hub::default();
    std::thread::scope(|scope| {
        let (stop, rx) = mpsc::channel::<()>();
        let poll = &app;
        scope.spawn(move || {
            while rx.recv_timeout(Duration::from_secs(30)) == Err(mpsc::RecvTimeoutError::Timeout) {
                poll.change(|b| {
                    company::assigned::fixture_poll(b, page.clone(), "lab", now());
                    Ok(())
                })
                .unwrap();
            }
        });
        analysis::execute(&app, &hub, &job, request);
        drop(stop);
    });
    hub.shutdown();

    // Compare what survived persistence, including blocked attempts, rather
    // than accepting the provider's raw answer as the ADE result.
    let saved = storage::load(&app.path).unwrap();
    let session = &saved.cases[id].sessions["standard"];
    let message = saved.agent.messages.last().expect("missing chat result");
    assert!(session.agent_dispatch);
    assert_eq!(session.question, case.question);
    assert_eq!(message.sent.as_ref().unwrap().cases, [id]);
    assert!(saved.pending.is_empty());
    let advice = message.advice.as_ref();
    serde_json::to_writer(
        out,
        &json!({
            "id":id, "question":job.input["question"], "state":session.state,
            "answer":message.text, "evidence":message.evidence, "issue":session.issue,
            "gap":advice.map_or("", |a| &a.gap), "next":advice.map_or("", |a| &a.next),
            "model":session.model, "runtime":session.runtime, "tools":session.events
        }),
    )
    .unwrap();
    match session.state.as_str() {
        "done" => {
            assert_eq!(session.turns.len(), 1);
            assert_eq!(session.turns[0].answer, message.text);
            assert_eq!(session.turns[0].evidence, message.evidence);
        }
        "received" | "blocked" => {
            assert_eq!(
                session.state == "received",
                session.issue.as_ref().unwrap().received
            );
            assert!(session.turns.is_empty());
            assert_eq!(session.issue.as_ref().unwrap().text, message.text);
        }
        _ => panic!("unexpected investigation state"),
    }
}

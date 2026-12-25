use super::super::{Hub, Startup};
use super::*;
use serde_json::json;
use std::io::Write;
use std::os::unix::{fs::symlink, fs::PermissionsExt};
use std::sync::Arc;

#[test]
fn npm_executable_and_trusted_links() {
    let dir = env::temp_dir().join(format!("ade-opencode-bin-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let bin = dir.join("opencode.exe");
    let link = dir.join("opencode");
    fs::write(&bin, "").unwrap();
    fs::set_permissions(&bin, fs::Permissions::from_mode(0o755)).unwrap();
    let found = find_in(dir.as_os_str(), &dir);
    symlink(&bin, &link).unwrap();
    let direct = find(bin.to_str(), &dir);
    let linked = find(link.to_str(), &dir);
    fs::set_permissions(&bin, fs::Permissions::from_mode(0o777)).unwrap();
    assert!(!executable(&link));
    fs::remove_file(&link).unwrap();
    symlink("/bin/sh", &link).unwrap();
    assert!(!executable(&link));
    fs::remove_file(&link).unwrap();
    fs::remove_file(&bin).unwrap();
    fs::remove_dir(dir).unwrap();
    assert_eq!(found.unwrap(), bin);
    assert_eq!(direct.unwrap(), bin);
    assert!(!binary_name("opencode.exe.sh"));
    assert_eq!(linked.unwrap(), link);
}

fn fixture() -> (TcpListener, Arc<Runtime>) {
    // Scale down the ordinary HTTP deadline so a cold MCP load exceeds it.
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let child = Command::new("/bin/sleep")
        .arg("15")
        .process_group(0)
        .spawn()
        .unwrap();
    let rt = Runtime {
        reply_context: Default::default(),
        reply_paths: Vec::new(),
        endpoint: format!("http://{}", listener.local_addr().unwrap()),
        child: std::sync::Arc::new(Mutex::new(Some(child))),
        path: "/tmp/opencode".into(),
        authorization: "fixture".into(),
        directory: "/tmp".into(),
        http: ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_millis(100)))
            .build()
            .into(),
    };
    (listener, Arc::new(rt))
}

#[test]
fn shutdown_interrupts_startup_before_waiting_for_the_check() {
    let (_listener, rt) = fixture();
    let hub = Hub::default();
    let closing = hub.closing.lock().unwrap();
    *hub.startup.lock().unwrap() = Startup::Checking(rt.clone());
    thread::scope(|scope| {
        scope.spawn(|| hub.shutdown());
        for _ in 0..200 {
            if rt.child.lock().unwrap().is_none() {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let stopped = rt.child.lock().unwrap().is_none();
        drop(closing);
        assert!(stopped);
    });
    assert!(matches!(*hub.startup.lock().unwrap(), Startup::Stopped));
    assert!(hub.inspect_startup(rt).is_err());
}

#[test]
fn slow_mcp_ready_before_session_and_not_loaded_twice() {
    let (listener, rt) = fixture();
    let server = thread::spawn(move || {
        let mut starts = 0;
        let mut skills = 0;
        let mut probes = 0;
        for conn in listener.incoming() {
            let mut stream = conn.unwrap();
            let mut reader = BufReader::new(&stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let path = line.split_whitespace().nth(1).unwrap();
            for header in reader.lines() {
                if header.unwrap().is_empty() {
                    break;
                }
            }
            let response = match path {
                "/global/health" => {
                    probes += 1;
                    json!({"healthy":true,"version":"1.19.6"})
                }
                "/path" => json!({"directory":"/tmp"}),
                "/config" => json!({"model":"fixture/local"}),
                "/agent" => json!([{"name":"watcher","mode":"primary"}]),
                "/provider" => {
                    json!({"connected":["fixture"],"all":[{"id":"fixture","models":{"local":{}}}]})
                }
                "/skill" => {
                    skills += 1;
                    json!([{"name":"read-case"}])
                }
                "/mcp" => {
                    starts += 1;
                    thread::sleep(Duration::from_millis(300));
                    json!({"desk":{"status":"connected"}})
                }
                "/session" => {
                    thread::sleep(Duration::from_millis(300));
                    json!([])
                }
                _ => panic!("unexpected request"),
            }
            .to_string();
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}", response.len(), response);
            if path == "/session" {
                break;
            }
        }
        (starts, skills, probes)
    });
    let hub = Hub::default();
    let (_, first) = hub.inspect_startup(rt.clone()).unwrap();
    assert!(matches!(*hub.startup.lock().unwrap(), Startup::Idle));
    assert_eq!(first.skills, ["read-case"]);
    // Dispatch, receipt and adoption must each check the environment.
    for _ in 0..3 {
        rt.probe().unwrap().ready().unwrap();
    }
    let ordinary = rt.get("session");
    rt.shutdown();
    assert_eq!(first.mcp, ["desk (connected)"]);
    assert!(ordinary.is_err());
    assert_eq!(server.join().unwrap(), (1, 1, 4));
}

#[test]
fn temporary_preflight_failure_retries_once_and_never_retries_denial() {
    let (listener, rt) = fixture();
    let server = thread::spawn(move || {
        for status in ["502 Bad Gateway", "502 Bad Gateway", "403 Forbidden"] {
            let (mut conn, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&conn).read_line(&mut line).unwrap();
            assert!(line.starts_with("GET /provider "));
            write!(
                conn,
                "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
            )
            .unwrap();
        }
    });
    assert_eq!(rt.get("provider").unwrap_err(), super::RUNTIME_UNAVAILABLE);
    assert!(rt.get("provider").unwrap_err().contains("未授權"));
    server.join().unwrap();
}

#[test]
fn slow_message_poll_keeps_the_same_investigation_without_resending() {
    use super::super::protocol::Binding;
    let (listener, rt) = fixture();
    let binding: Binding = serde_json::from_value(json!({
        "session":"ses_1234","title":"ADE test","message":"msg_1"
    }))
    .unwrap();
    let server = thread::spawn(move || {
        for i in 0..5 {
            let (mut conn, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&conn);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("GET /session/ses_1234/message "));
            if i == 0 {
                thread::sleep(Duration::from_millis(135));
                continue;
            }
            let status = match i {
                1 => "502 Bad Gateway",
                2 => "429 Too Many Requests",
                3 => "200 OK",
                _ => "403 Forbidden",
            };
            write!(
                conn,
                "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 2\r\n\r\n[]"
            )
            .unwrap();
        }
    });
    assert!(binding.poll_messages(&rt).unwrap().is_none());
    assert!(binding.poll_messages(&rt).unwrap().is_none());
    assert!(binding.poll_messages(&rt).unwrap().is_none());
    assert_eq!(binding.poll_messages(&rt).unwrap(), Some(json!([])));
    assert!(binding.poll_messages(&rt).is_err());
    server.join().unwrap();
}

#[test]
fn shutdown_reaps_group_after_leader_exits_before_stubborn_worker() {
    let mut child = Command::new("/bin/sh")
        .args([
            "-c",
            "trap 'exit 0' TERM; sh -c 'trap \"\" TERM; echo $$; while :; do sleep 1; done' & wait",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .unwrap();
    let group = -(child.id() as i32);
    let mut line = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let worker: i32 = line.trim().parse().unwrap();
    let mut unrelated = Command::new("/bin/sleep")
        .arg("20")
        .process_group(0)
        .spawn()
        .unwrap();
    let rt = Runtime {
        reply_context: Default::default(),
        reply_paths: Vec::new(),
        child: std::sync::Arc::new(Mutex::new(Some(child))),
        path: "/tmp/opencode".into(),
        endpoint: "http://127.0.0.1:1".into(),
        authorization: "fixture".into(),
        directory: "/tmp".into(),
        http: ureq::Agent::config_builder().build().into(),
    };
    rt.shutdown();
    let mut alive = true;
    for _ in 0..40 {
        alive = unsafe { libc::kill(worker, 0) } == 0;
        if !alive {
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
    let unrelated_alive = matches!(unrelated.try_wait(), Ok(None));
    // Always clean only this fixture's reserved group, including on assertion failure.
    unsafe {
        libc::kill(group, libc::SIGKILL);
    }
    let _ = unrelated.kill();
    let _ = unrelated.wait();
    assert!(unrelated_alive, "shutdown touched unrelated process");
    assert!(!alive, "leader exited but owned worker survived shutdown");
    rt.shutdown(); // idempotent; must not signal the group a second time.
}

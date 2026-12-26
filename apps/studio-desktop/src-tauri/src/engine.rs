use serde::{Deserialize, Serialize};
use std::{
    env,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Condvar, Mutex},
    thread,
    time::Duration,
};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    port: u16,
    token: String,
    browser_available: bool,
}

fn node_path() -> Option<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    #[cfg(windows)]
    if let Some(base) = env::var_os("ProgramFiles") {
        dirs.insert(0, PathBuf::from(base).join("nodejs"));
    }
    #[cfg(unix)]
    dirs.extend([
        "/usr/local/bin".into(),
        "/opt/homebrew/bin".into(),
        "/usr/bin".into(),
    ]);
    dirs.into_iter()
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(if cfg!(windows) { "node.exe" } else { "node" }))
        .find(|p| p.is_file())
}

#[cfg(windows)]
fn guard(child: &Child) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    // The last handle closes on normal exit and on host crashes. No process can
    // inherit this handle, and the engine waits for "start" before launching a browser.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&info) as u32,
        ) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

pub struct Engine {
    child: Child,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}
impl Drop for Engine {
    fn drop(&mut self) {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(self.child.id() as i32), libc::SIGKILL);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

const FAILED: &str = "Failed to start local engine. Check Node.js (v22+) and reopen Studio.";

#[derive(Clone)]
pub struct PendingConnection(Arc<(Mutex<Option<Result<Connection, &'static str>>>, Condvar)>);

impl PendingConnection {
    pub fn ready(result: Result<Connection, &'static str>) -> Self {
        Self(Arc::new((Mutex::new(Some(result)), Condvar::new())))
    }

    pub fn wait(&self) -> Result<Connection, &'static str> {
        let (lock, cvar) = &*self.0;
        let guard = lock.lock().map_err(|_| FAILED)?;
        let (guard, _) = cvar
            .wait_timeout_while(guard, Duration::from_secs(30), |slot| slot.is_none())
            .map_err(|_| FAILED)?;
        guard.clone().unwrap_or(Err(FAILED))
    }
}

impl Engine {
    pub fn exit_code(&mut self) -> Option<i32> {
        self.child.try_wait().ok()??.code()
    }

    pub fn start(dir: PathBuf) -> Result<(Self, PendingConnection), &'static str> {
        let node = node_path().ok_or(
            "Node.js not found. Install Node.js 22 LTS or newer, add it to PATH, and reopen Studio.",
        )?;
        let entry = dir.join("main.mjs");
        if !entry.is_file() {
            return Err("Engine files are missing. Please reinstall ReBug Studio.");
        }
        let mut cmd = Command::new(node);
        cmd.current_dir(dir)
            .arg("main.mjs")
            .env("REBUG_DESKTOP", "1")
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x08000000);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
        let mut child = cmd.spawn().map_err(|err| match err.kind() {
            std::io::ErrorKind::PermissionDenied => "Unable to start Node.js. Check executable permissions.",
            std::io::ErrorKind::NotFound => "Node.js or engine directory not found.",
            _ => "Unable to spawn Node.js process. Check your Node.js installation.",
        })?;
        #[cfg(windows)]
        let job = guard(&child).map_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
            "Unable to enable process cleanup guard; local engine stopped."
        })?;
        let mut host = Self {
            child,
            #[cfg(windows)]
            _job: job,
        };
        let out = host.child.stdout.take().ok_or(FAILED)?;
        let err = host.child.stderr.take().ok_or(FAILED)?;
        let (tx, rx) = mpsc::sync_channel(1);
        thread::spawn(move || {
            // Drain diagnostics independently. Never display arbitrary Node output.
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                if let Some(reason) = startup_error(&line) {
                    let _ = tx.try_send(reason);
                }
            }
        });
        host.child
            .stdin
            .as_mut()
            .ok_or(FAILED)?
            .write_all(b"start\n")
            .map_err(|_| "Unable to send startup signal; Node.js stdin closed.")?;
        let shared = Arc::new((Mutex::new(None), Condvar::new()));
        let pending = PendingConnection(Arc::clone(&shared));
        thread::spawn(move || {
            let mut lines = BufReader::new(out).lines();
            let parsed = lines
                .next()
                .ok_or_else(|| {
                    rx.recv_timeout(Duration::from_secs(1))
                        .unwrap_or("Local engine exited before returning connection details. Check Node.js and engine files.")
                })
                .and_then(|line| line.map_err(|_| "Unable to read local engine startup response."))
                .and_then(|line| parse_connection(&line));
            if let Ok(mut slot) = shared.0.lock() {
                *slot = Some(parsed);
                shared.1.notify_all();
            }
            for _ in lines {}
        });
        Ok((host, pending))
    }

    #[cfg(test)]
    pub fn launch(dir: PathBuf) -> Result<(Self, Connection), &'static str> {
        let (host, pending) = Self::start(dir)?;
        let conn = pending.wait()?;
        Ok((host, conn))
    }
}

fn startup_error(line: &str) -> Option<&'static str> {
    [
        ("ERR_MODULE_NOT_FOUND", "Missing engine module. Please reinstall ReBug Studio."),
        ("MODULE_NOT_FOUND", "Engine entrypoint not found. Please reinstall ReBug Studio."),
        (
            "ERR_UNSUPPORTED_ESM_URL_SCHEME",
            "Node.js cannot load the engine path.",
        ),
        ("EADDRINUSE", "Local engine port is already in use."),
        ("EACCES", "Local engine access denied. Check directory and port permissions."),
        ("EPERM", "Operating system blocked engine startup. Check workspace permissions."),
        ("ENOENT", "Required engine file or directory was not found."),
        ("SyntaxError", "Node.js could not parse the engine. Check your Node.js version."),
        (
            "TypeError",
            "Engine initialization failed with a type error. Check your Node.js version.",
        ),
        (
            "ReferenceError",
            "Engine initialization failed with a reference error. Check your Node.js version.",
        ),
        ("ERR_INVALID", "Invalid engine startup argument or path."),
        ("Unhandled", "Unhandled error during engine initialization."),
    ]
    .into_iter()
    .find_map(|(code, msg)| line.contains(code).then_some(msg))
}

fn parse_connection(line: &str) -> Result<Connection, &'static str> {
    // Never expose the raw response or decoder error. Both can contain credentials.
    let c = serde_json::from_str::<Connection>(line)
        .map_err(|_| "Malformed local engine startup response. Verify version consistency.")?;
    if c.port == 0 || c.token.len() != 64 || !c.token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Rejected invalid connection payload from local engine.");
    }
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_handshakes_without_echoing_credentials() {
        let token = "ab".repeat(32);
        assert_eq!(startup_error(&token), None);
        assert!(!startup_error(&format!("EPERM: {token}"))
            .unwrap()
            .contains(&token));
        let line = format!(r#"{{"port":1234,"token":"{token}","browserAvailable":true}}"#);
        assert_eq!(parse_connection(&line).unwrap().port, 1234);
        for invalid in [
            line.replace("1234", "0"),
            line.replace(&token, "short"),
            line.replace(&token, &"z".repeat(64)),
            line.replace("true", "null"),
            format!("noise {token}"),
        ] {
            let message = parse_connection(&invalid).err().unwrap();
            assert!(!message.contains(&token));
        }
    }

    #[test]
    fn engine_is_reachable_only_during_host_lifetime() {
        let (host, conn) =
            Engine::launch(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("engine")).unwrap();
        let addr = ("127.0.0.1", conn.port);
        assert!(std::net::TcpStream::connect(addr).is_ok());
        drop(host);
        assert!(std::net::TcpStream::connect(addr).is_err());
    }
}

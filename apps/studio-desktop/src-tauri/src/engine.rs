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

const FAILED: &str = "本地引擎启动失败。请检查 Node.js 版本（建议 22 或更高）并重新打开 Studio。";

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
            "没有找到 Node.js。请安装 Node.js 22 LTS 或更新版本，加入 PATH 后重启 Studio。",
        )?;
        let entry = dir.join("main.mjs");
        if !entry.is_file() {
            return Err("引擎资源缺失，请重新安装 ReBug Studio。");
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
            std::io::ErrorKind::PermissionDenied => "无法启动 Node.js，请检查程序执行权限。",
            std::io::ErrorKind::NotFound => "找不到 Node.js 或引擎工作目录。",
            _ => "无法创建 Node.js 进程，请检查 Node.js 安装与系统环境。",
        })?;
        #[cfg(windows)]
        let job = guard(&child).map_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
            "无法启用进程清理保护，已停止本地引擎。"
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
            .map_err(|_| "无法发送启动指令，Node.js 通道已关闭。")?;
        let shared = Arc::new((Mutex::new(None), Condvar::new()));
        let pending = PendingConnection(Arc::clone(&shared));
        thread::spawn(move || {
            let mut lines = BufReader::new(out).lines();
            let parsed = lines
                .next()
                .ok_or_else(|| {
                    rx.recv_timeout(Duration::from_secs(1))
                        .unwrap_or("本地引擎在返回连接信息前退出。请检查 Node.js 版本与引擎文件。")
                })
                .and_then(|line| line.map_err(|_| "无法读取本地引擎的启动响应。"))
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
        ("ERR_MODULE_NOT_FOUND", "缺少引擎模块，请重新安装 Studio。"),
        ("MODULE_NOT_FOUND", "找不到引擎入口，请重新安装 Studio。"),
        (
            "ERR_UNSUPPORTED_ESM_URL_SCHEME",
            "Node.js 无法加载引擎路径。",
        ),
        ("EADDRINUSE", "本地引擎端口已占用。"),
        ("EACCES", "本地引擎访问被拒绝，请检查目录和本机端口权限。"),
        ("EPERM", "系统阻止了引擎操作，请检查工作区权限。"),
        ("ENOENT", "找不到引擎所需的文件或目录。"),
        ("SyntaxError", "Node.js 无法解析引擎，请检查版本。"),
        (
            "TypeError",
            "引擎初始化时发生类型错误，请检查 Node.js 版本。",
        ),
        (
            "ReferenceError",
            "引擎初始化时发生引用错误，请检查 Node.js 版本。",
        ),
        ("ERR_INVALID", "引擎启动参数或路径无效。"),
        ("Unhandled", "引擎初始化时出现未处理的错误。"),
    ]
    .into_iter()
    .find_map(|(code, msg)| line.contains(code).then_some(msg))
}

fn parse_connection(line: &str) -> Result<Connection, &'static str> {
    // Never expose the raw response or decoder error. Both can contain credentials.
    let c = serde_json::from_str::<Connection>(line)
        .map_err(|_| "本地引擎的启动响应格式错误，请检查版本是否一致。")?;
    if c.port == 0 || c.token.len() != 64 || !c.token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("本地引擎返回的连接信息无效，已拒绝连接。");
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

//! Stopping the real program.

#![cfg(unix)]

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[test]
fn half_a_request_does_not_hold_up_a_stop() {
    let dir = tempfile::tempdir().unwrap();
    let mut server = Command::new(env!("CARGO_BIN_EXE_kronoir"))
        // Outside the repository, so that its .env is never read.
        .current_dir(dir.path())
        .env_clear()
        .env("KRONOIR_BIND", "127.0.0.1:0")
        .env("KRONOIR_DATA_DIR", dir.path())
        .env("KRONOIR_JOBS", "off")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut log = BufReader::new(server.stdout.take().unwrap());
    let mut line = String::new();
    let address = loop {
        line.clear();
        assert_ne!(log.read_line(&mut line).unwrap(), 0, "the server ended before it was running");
        if let Some((_, address)) = line.trim_end().split_once("address=") {
            break address.to_owned();
        }
    };

    let mut silent = TcpStream::connect(&address).unwrap();
    silent.write_all(b"GET / HTTP/1.1\r\nHost: x").unwrap();
    // A whole answer on a later connection shows that the first was accepted.
    let mut other = TcpStream::connect(&address).unwrap();
    other.write_all(b"GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
    other.read_to_end(&mut Vec::new()).unwrap();

    let asked = Instant::now();
    assert!(Command::new("kill").arg(server.id().to_string()).status().unwrap().success());
    // Docker kills what is still there after ten seconds.
    let status = loop {
        if let Some(status) = server.try_wait().unwrap() {
            break status;
        }
        if asked.elapsed() > Duration::from_secs(9) {
            server.kill().unwrap();
            server.wait().unwrap();
            panic!("the server was still running after nine seconds");
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    assert!(status.success(), "{status}");
    // An orderly end leaves no write-ahead log behind.
    assert!(!dir.path().join("kronoir.db-wal").exists());
}

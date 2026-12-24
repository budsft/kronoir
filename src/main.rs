use std::{process::ExitCode, time::Duration};

use clap::{Parser, Subcommand};
use kronoir::{config::Config, state::App};
use tracing_subscriber::EnvFilter;

#[derive(Parser)]
#[command(version, about)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Run the server (the default).
    Serve,
    /// Exit successfully if the local server is healthy. Used by Docker.
    Healthcheck,
    /// Set a new password, read from standard input, and sign out every device.
    ResetPassword,
}

#[tokio::main]
async fn main() -> ExitCode {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("kronoir=info")),
        )
        .with_target(false)
        .init();
    match run(Cli::parse().command.unwrap_or(Command::Serve)).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("kronoir: {message}");
            ExitCode::FAILURE
        }
    }
}

async fn run(command: Command) -> Result<(), String> {
    let config = Config::from_env()?;
    match command {
        Command::Serve => kronoir::serve(config).await.map_err(|error| error.to_string()),
        Command::Healthcheck => healthcheck(&config).await,
        Command::ResetPassword => reset_password(config).await,
    }
}

async fn healthcheck(config: &Config) -> Result<(), String> {
    let mut address = config.bind;
    if address.ip().is_unspecified() {
        address.set_ip(match address.ip() {
            std::net::IpAddr::V4(_) => std::net::Ipv4Addr::LOCALHOST.into(),
            std::net::IpAddr::V6(_) => std::net::Ipv6Addr::LOCALHOST.into(),
        });
    }
    let response = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|error| error.to_string())?
        .get(format!("http://{address}/healthz"))
        .send()
        .await
        .map_err(|error| error.without_url().to_string())?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(format!("the server answered {}", response.status()))
    }
}

async fn reset_password(config: Config) -> Result<(), String> {
    eprintln!("New password (at least {} characters):", kronoir::auth::MIN_PASSWORD);
    let mut password = String::new();
    std::io::stdin().read_line(&mut password).map_err(|error| error.to_string())?;
    let app = App::new(config).await.map_err(|error| error.to_string())?;
    let username = app
        .accounts
        .reset(password.trim_end_matches(['\r', '\n']))
        .await
        .map_err(|error| error.to_string())?;
    eprintln!("The password for {username} was changed and every device was signed out.");
    Ok(())
}

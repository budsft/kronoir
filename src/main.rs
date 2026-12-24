use std::{
    io::IsTerminal,
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};

use clap::{Args, Parser, Subcommand};
use kronoir::{auth::Scope, backup, config::Config, import, state::App};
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
    /// Go back to a backup. Kronoir has to be stopped.
    Restore {
        /// Name of a file in the backup folder, or a path.
        backup: PathBuf,
    },
    /// Take over data from the Kronoir before version 1 and from Krollect.
    ///
    /// Both databases are only read, and nothing that is here already changes.
    Import(Sources),
}

#[derive(Args)]
struct Sources {
    /// Titles, reviews, opened timelines and settings: the old kronoir.db.
    #[arg(long, value_name = "FILE", required_unless_present = "krollect")]
    kronoir: Option<PathBuf>,
    /// Play sessions and achievements: krollect.db.
    #[arg(long, value_name = "FILE")]
    krollect: Option<PathBuf>,
    /// Krollect's pictures, if they are not in `assets` beside its database.
    #[arg(long, value_name = "FOLDER", requires = "krollect")]
    krollect_assets: Option<PathBuf>,
    /// Krollect's fingerprints of upload tokens. Krotrek can then keep its token.
    #[arg(long, env = "KROLLECT_INGEST_TOKEN_SHA256", value_name = "SHA256", value_delimiter = ',')]
    ingest_tokens: Vec<String>,
    /// The same for tokens that read.
    #[arg(long, env = "KROLLECT_READ_TOKEN_SHA256", value_name = "SHA256", value_delimiter = ',')]
    read_tokens: Vec<String>,
    /// The same for tokens that do both.
    #[arg(long, env = "KROLLECT_ADMIN_TOKEN_SHA256", value_name = "SHA256", value_delimiter = ',')]
    admin_tokens: Vec<String>,
}

#[tokio::main]
async fn main() -> ExitCode {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("kronoir=info")),
        )
        .with_target(false)
        // Colour codes only get in the way in a log file.
        .with_ansi(std::io::stdout().is_terminal())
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
        Command::Restore { backup } => restore(&config, &backup).await,
        Command::Import(sources) => take_over(config, sources).await.map_err(|error| error.to_string()),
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

async fn restore(config: &Config, backup: &Path) -> Result<(), String> {
    let replaced = backup::restore(config, backup).await.map_err(|error| error.to_string())?;
    println!("Kronoir is back to {}.", backup.display());
    if let Some(replaced) = replaced {
        println!("What was there before is kept as {}.", replaced.display());
    }
    Ok(())
}

async fn take_over(config: Config, sources: Sources) -> kronoir::error::Result<()> {
    let line = |name: &str, number: usize| println!("  {name:<20}{number:>7}");
    let app = App::new(config).await?;
    if let Some(path) = &sources.kronoir {
        let shelf = import::kronoir(&app, path).await?;
        println!("Taken over from Kronoir:");
        line("Titles", shelf.titles);
        line("Reviews", shelf.reviews);
        line("Seasons and months", shelf.periods);
        line("Settings", shelf.settings);
        for left_out in &shelf.left_out {
            println!("  Left out: {left_out}");
        }
    }
    if let Some(path) = &sources.krollect {
        let folder = sources.krollect_assets.unwrap_or_else(|| path.with_file_name("assets"));
        let tokens = [
            (Scope::Ingest, sources.ingest_tokens),
            (Scope::Read, sources.read_tokens),
            (Scope::Admin, sources.admin_tokens),
        ];
        let activity = import::krollect(&app, path, &folder, tokens).await?;
        println!("Taken over from Krollect:");
        line("Play sessions", activity.sessions);
        line("Unlocks", activity.unlocks);
        line("Achievements", activity.achievements);
        line("Pictures", activity.pictures);
        line("Tokens", activity.tokens);
        if activity.lost_pictures > 0 {
            line("Missing pictures", activity.lost_pictures);
        }
    }
    println!("Start Kronoir now. It reads covers, dates and timelines from the providers by itself.");
    Ok(())
}

pub mod activity;
mod airing;
pub mod api;
pub mod auth;
pub mod backup;
pub mod cache;
pub mod catalog;
pub mod clock;
pub mod config;
pub mod covers;
pub mod db;
pub mod details;
pub mod domain;
pub mod error;
pub mod events;
mod genres;
pub mod import;
pub mod jobs;
pub mod journey;
pub mod library;
pub mod overview;
mod premieres;
pub mod progress;
pub mod providers;
pub mod search;
pub mod settings;
pub mod state;
pub mod steam_reviews;
pub mod sync;
pub mod titles;
mod web;

use std::{future::IntoFuture, net::SocketAddr, time::Duration};

use config::Config;
use error::{Error, Result};
use state::App;

/// How long open requests may hold up a stop. Docker kills a container after
/// ten seconds, and the database still has to be closed by then.
const LAST_REQUESTS: Duration = Duration::from_secs(5);

/// Runs the server until it is asked to stop.
pub async fn serve(config: Config) -> Result<()> {
    let address = config.bind;
    let app = App::new(config).await?;
    if app.accounts.needs_setup().await?
        && let Some(code) = app.accounts.setup_code()
    {
        tracing::info!("no account exists yet; open Kronoir and enter this setup code: {code}");
    }
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .map_err(|error| Error::internal("could not listen on the configured address", error))?;
    // Port 0 lets the system choose one, so the log has to name it.
    let address = listener.local_addr().unwrap_or(address);
    tracing::info!(version = env!("CARGO_PKG_VERSION"), %address, "Kronoir is running");

    let scheduler = app.config.run_jobs.then(|| tokio::spawn(app.jobs.clone().run_scheduler()));

    let shutdown = app.shutdown.clone();
    let service = api::router(app.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let server = axum::serve(listener, service).with_graceful_shutdown(async move {
        stop_signal().await;
        tracing::info!("shutting down");
        shutdown.cancel();
    });
    let too_late = async {
        app.shutdown.cancelled().await;
        tokio::time::sleep(LAST_REQUESTS).await;
    };
    tokio::select! {
        ended = server.into_future() => {
            ended.map_err(|error| Error::internal("the server stopped unexpectedly", error))?;
        }
        // A connection that went silent halfway through a request never ends.
        () = too_late => tracing::warn!("stopping without waiting for requests that are still open"),
    }
    if let Some(scheduler) = scheduler {
        let _ = scheduler.await;
    }
    app.sync.stopped().await;
    app.db.close().await;
    Ok(())
}

async fn stop_signal() {
    let interrupt = async { tokio::signal::ctrl_c().await.expect("Ctrl-C handler") };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM handler")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { () = interrupt => {}, () = terminate => {} }
}

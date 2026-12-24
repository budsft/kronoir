//! A browser-like client for the real router and a temporary database.

#![allow(dead_code, reason = "each test file uses its own part")]

use std::sync::Arc;

use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use kronoir::{
    api,
    config::Config,
    domain::media::Media,
    state::{App, AppState},
    titles::{self, Title},
};
use serde_json::{Value, json};
use tower::ServiceExt;

pub const SETUP_CODE: &str = "TEST-CODE";
pub const PASSWORD: &str = "correct horse";

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub bytes: Vec<u8>,
    pub json: Value,
}

#[derive(Clone)]
pub struct Client {
    pub app: AppState,
    router: Router,
    cookie: Option<String>,
    _dir: Arc<tempfile::TempDir>,
}

pub fn test_config(dir: &tempfile::TempDir) -> Config {
    Config {
        data_dir: dir.path().to_owned(),
        setup_code: Some(SETUP_CODE.into()),
        run_jobs: false,
        ..Config::default()
    }
}

impl Client {
    pub async fn start() -> Self {
        Self::start_with(|config| config).await
    }

    pub async fn start_with(change: impl FnOnce(Config) -> Config) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = App::new(change(test_config(&dir))).await.unwrap();
        Self { router: api::router(app.clone()), app, cookie: None, _dir: Arc::new(dir) }
    }

    pub async fn signed_in() -> Self {
        let mut client = Self::start().await;
        client.sign_up().await;
        client
    }

    pub async fn sign_up(&mut self) {
        let input = json!({ "code": SETUP_CODE, "username": "vera", "password": PASSWORD });
        assert_eq!(self.post("/api/setup", input).await.status, StatusCode::NO_CONTENT);
    }

    pub async fn another_device(&self) -> Self {
        let mut other = self.clone();
        other.cookie = None;
        let input = json!({ "username": "vera", "password": PASSWORD });
        assert_eq!(other.post("/api/login", input).await.status, StatusCode::NO_CONTENT);
        other
    }

    pub async fn send(
        &mut self,
        method: Method,
        path: &str,
        body: Option<Value>,
        headers: &[(&str, &str)],
    ) -> Reply {
        let mut request = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let body = match body {
            Some(value) => {
                request = request.header(header::CONTENT_TYPE, "application/json");
                Body::from(value.to_string())
            }
            None => Body::empty(),
        };
        self.dispatch(request, body).await
    }

    pub async fn raw(&mut self, method: Method, path: &str, body: &'static str) -> Reply {
        let request =
            Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
        self.dispatch(request, Body::from(body)).await
    }

    async fn dispatch(&mut self, mut request: axum::http::request::Builder, body: Body) -> Reply {
        if let Some(cookie) = &self.cookie {
            request = request.header(header::COOKIE, cookie);
        }
        let response = self.router.clone().oneshot(request.body(body).unwrap()).await.unwrap();
        if let Some(cookie) = response.headers().get(header::SET_COOKIE) {
            let pair = cookie.to_str().unwrap().split(';').next().unwrap();
            self.cookie = (!pair.ends_with('=')).then(|| pair.to_owned());
        }
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = response.into_body().collect().await.unwrap().to_bytes().to_vec();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        Reply { status, headers, bytes, json }
    }

    pub async fn get(&mut self, path: &str) -> Reply {
        self.send(Method::GET, path, None, &[("x-timezone", "UTC")]).await
    }

    pub async fn post(&mut self, path: &str, body: Value) -> Reply {
        self.send(Method::POST, path, Some(body), &[]).await
    }

    pub async fn put(&mut self, path: &str, body: Value) -> Reply {
        self.send(Method::PUT, path, Some(body), &[]).await
    }

    pub async fn patch(&mut self, path: &str, body: Value) -> Reply {
        self.send(Method::PATCH, path, Some(body), &[]).await
    }

    pub async fn delete(&mut self, path: &str) -> Reply {
        self.send(Method::DELETE, path, None, &[]).await
    }

    /// Stores a title as if a provider had listed it.
    pub async fn add_title(&self, media: &str, id: i64, name: &str, released_on: &str) {
        let media: Media = media.parse().unwrap();
        let mut title = Title::new(media, id, name, media.categories()[0]);
        title.released_on = Some(released_on.into());
        let mut tx = self.app.db.write().await.unwrap();
        titles::upsert(&mut tx, &[title], 1).await.unwrap();
        tx.commit().await.unwrap();
    }
}

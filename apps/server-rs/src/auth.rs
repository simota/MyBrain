use axum::http::HeaderMap;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;

const MIN_AUTH_SECRET_LENGTH: usize = 32;
const MAX_BEARER_TOKEN_LENGTH: usize = 8192;
const DEFAULT_PERSONAL_SUBJECT: &str = "local|default";
const MAX_SUBJECT_LENGTH: usize = 200;

#[derive(Debug, Clone)]
pub struct AuthConfig {
    pub local_api_token: Option<String>,
    pub token_secret: Option<String>,
    pub allow_trusted_header: bool,
    pub personal_subject: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SignedPayload {
    sub: String,
    exp: i64,
    iat: Option<i64>,
}

impl AuthConfig {
    pub fn from_env() -> Self {
        let token_secret = std::env::var("IDEAMAP_AUTH_TOKEN_SECRET")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| value.len() >= MIN_AUTH_SECRET_LENGTH);
        let allow_trusted_header = std::env::var("IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER")
            .ok()
            .as_deref()
            == Some("true");
        let personal_subject =
            if std::env::var("IDEAMAP_AUTH_PERSONAL_MODE").ok().as_deref() == Some("true") {
                let subject = std::env::var("IDEAMAP_AUTH_PERSONAL_SUBJECT")
                    .unwrap_or_else(|_| DEFAULT_PERSONAL_SUBJECT.to_string());
                (subject.len() <= MAX_SUBJECT_LENGTH).then_some(subject)
            } else {
                None
            };
        Self {
            local_api_token: std::env::var("IDEAMAP_LOCAL_API_TOKEN")
                .ok()
                .filter(|value| value.len() >= 32),
            token_secret,
            allow_trusted_header,
            personal_subject,
        }
    }

    pub fn resolve(&self, headers: &HeaderMap) -> Option<String> {
        // Personal mode still requires proof that the caller is the local client.
        if self.personal_subject.is_some() || self.local_api_token.is_some() {
            let expected = self.local_api_token.as_ref()?;
            let supplied = bearer_token(headers.get("authorization")?.to_str().ok()?)?;
            return constant_time_eq(supplied.as_bytes(), expected.as_bytes()).then(|| {
                self.personal_subject
                    .clone()
                    .unwrap_or_else(|| DEFAULT_PERSONAL_SUBJECT.to_string())
            });
        }
        if let Some(authorization) = headers
            .get("authorization")
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            let token = bearer_token(authorization)?;
            if let Some(secret) = &self.token_secret {
                if let Some(subject) = verify_signed_token(token, secret) {
                    return Some(subject);
                }
            }
            // TODO(agent): Add OIDC/JWKS bearer verification parity before enabling external auth providers.
            return None;
        }

        if self.allow_trusted_header {
            if let Some(subject) = headers
                .get("x-ideamap-subject")
                .and_then(|value| value.to_str().ok())
                .map(str::trim)
                .filter(|value| !value.is_empty() && value.len() <= MAX_SUBJECT_LENGTH)
            {
                return Some(subject.to_string());
            }
        }
        self.personal_subject.clone()
    }
}

fn bearer_token(authorization: &str) -> Option<&str> {
    let mut parts = authorization.split_whitespace();
    let scheme = parts.next()?;
    let token = parts.next()?;
    if parts.next().is_some()
        || !scheme.eq_ignore_ascii_case("bearer")
        || token.len() > MAX_BEARER_TOKEN_LENGTH
    {
        return None;
    }
    Some(token)
}

fn verify_signed_token(token: &str, secret: &str) -> Option<String> {
    let mut parts = token.split('.');
    let prefix = parts.next()?;
    let payload = parts.next()?;
    let signature = parts.next()?;
    if parts.next().is_some() || prefix != "v1" {
        return None;
    }
    let expected = sign_payload(payload, secret);
    if !constant_time_eq(signature.as_bytes(), expected.as_bytes()) {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(payload).ok()?;
    let parsed: SignedPayload = serde_json::from_slice(&bytes).ok()?;
    if parsed.sub.trim().is_empty() || parsed.sub.len() > MAX_SUBJECT_LENGTH {
        return None;
    }
    let now = chrono::Utc::now().timestamp();
    if parsed.exp <= now || parsed.iat.is_some_and(|iat| iat > now + 60) {
        return None;
    }
    Some(parsed.sub)
}

fn sign_payload(payload: &str, secret: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(format!("v1.{payload}").as_bytes());
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trusted_header_mode_is_never_enabled_implicitly() {
        // Only the explicit opt-in may accept a caller-chosen subject header; a generic Node-style
        // NODE_ENV=test must not silently turn off authentication for the Rust server.
        std::env::set_var("NODE_ENV", "test");
        std::env::remove_var("IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER");
        let allowed = AuthConfig::from_env().allow_trusted_header;
        std::env::remove_var("NODE_ENV");
        assert!(!allowed);
    }

    #[test]
    fn trusted_header_subjects_share_the_signed_token_length_limit() {
        let config = AuthConfig {
            local_api_token: None,
            token_secret: None,
            allow_trusted_header: true,
            personal_subject: None,
        };
        let resolve = |subject: &str| {
            let mut headers = HeaderMap::new();
            headers.insert("x-ideamap-subject", subject.parse().unwrap());
            config.resolve(&headers)
        };
        let longest = "s".repeat(MAX_SUBJECT_LENGTH);
        assert_eq!(resolve(&longest).as_deref(), Some(longest.as_str()));
        assert!(resolve(&"s".repeat(MAX_SUBJECT_LENGTH + 1)).is_none());
    }

    #[test]
    fn personal_mode_cannot_fall_back_without_its_token() {
        let config = AuthConfig {
            local_api_token: None,
            token_secret: None,
            allow_trusted_header: true,
            personal_subject: Some("local|default".to_string()),
        };
        let mut headers = HeaderMap::new();
        headers.insert("x-ideamap-subject", "caller".parse().unwrap());
        assert!(config.resolve(&headers).is_none());
    }
}

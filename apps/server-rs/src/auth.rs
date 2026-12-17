use axum::http::HeaderMap;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;

/// Minimum length of `IDEAMAP_AUTH_TOKEN_SECRET` and `IDEAMAP_LOCAL_API_TOKEN`.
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
    /// Reads the auth settings from the process environment.
    pub fn from_env() -> Result<Self, String> {
        Self::from_vars(|name| std::env::var(name).ok())
    }

    /// Builds the auth settings from `var`. A configuration that would silently weaken
    /// authentication is an error: a token secret or local API token shorter than
    /// `MIN_AUTH_SECRET_LENGTH`, a personal subject longer than `MAX_SUBJECT_LENGTH`, or personal
    /// mode without a local API token.
    fn from_vars(var: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let token_secret = match var("IDEAMAP_AUTH_TOKEN_SECRET")
            .map(|value| value.trim().to_string())
        {
            Some(value) if value.len() < MIN_AUTH_SECRET_LENGTH => {
                return Err(format!(
                    "IDEAMAP_AUTH_TOKEN_SECRET must be at least {MIN_AUTH_SECRET_LENGTH} characters."
                ));
            }
            other => other,
        };
        let allow_trusted_header =
            var("IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER").as_deref() == Some("true");
        let personal_subject = if var("IDEAMAP_AUTH_PERSONAL_MODE").as_deref() == Some("true") {
            let subject = var("IDEAMAP_AUTH_PERSONAL_SUBJECT")
                .unwrap_or_else(|| DEFAULT_PERSONAL_SUBJECT.to_string());
            if subject.len() > MAX_SUBJECT_LENGTH {
                return Err(format!(
                    "IDEAMAP_AUTH_PERSONAL_SUBJECT must be at most {MAX_SUBJECT_LENGTH} bytes."
                ));
            }
            Some(subject)
        } else {
            None
        };
        let local_api_token = match var("IDEAMAP_LOCAL_API_TOKEN") {
            Some(value) if value.len() < MIN_AUTH_SECRET_LENGTH => {
                return Err(format!(
                    "IDEAMAP_LOCAL_API_TOKEN must be at least {MIN_AUTH_SECRET_LENGTH} characters."
                ));
            }
            other => other,
        };
        if personal_subject.is_some() && local_api_token.is_none() {
            return Err(format!(
                "Personal mode requires IDEAMAP_LOCAL_API_TOKEN (at least {MIN_AUTH_SECRET_LENGTH} characters)."
            ));
        }
        Ok(Self {
            local_api_token,
            token_secret,
            allow_trusted_header,
            personal_subject,
        })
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

pub(crate) fn bearer_token(authorization: &str) -> Option<&str> {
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

pub(crate) fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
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
    fn config_from(vars: &[(&str, &str)]) -> Result<AuthConfig, String> {
        AuthConfig::from_vars(|name| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.to_string())
        })
    }

    #[test]
    fn trusted_header_mode_is_never_enabled_implicitly() {
        // Only the explicit opt-in may accept a caller-chosen subject header; a generic Node-style
        // NODE_ENV=test must not silently turn off authentication for the Rust server.
        let config = config_from(&[("NODE_ENV", "test")]).unwrap();
        assert!(!config.allow_trusted_header);
    }

    #[test]
    fn settings_that_would_weaken_auth_are_startup_errors() {
        let token = "t".repeat(MIN_AUTH_SECRET_LENGTH);
        let short = "t".repeat(MIN_AUTH_SECRET_LENGTH - 1);
        let long_subject = "s".repeat(MAX_SUBJECT_LENGTH + 1);
        assert!(config_from(&[("IDEAMAP_LOCAL_API_TOKEN", &short)]).is_err());
        assert!(config_from(&[("IDEAMAP_AUTH_TOKEN_SECRET", &short)]).is_err());
        assert!(config_from(&[("IDEAMAP_AUTH_PERSONAL_MODE", "true")]).is_err());
        assert!(config_from(&[
            ("IDEAMAP_AUTH_PERSONAL_MODE", "true"),
            ("IDEAMAP_LOCAL_API_TOKEN", &token),
            ("IDEAMAP_AUTH_PERSONAL_SUBJECT", &long_subject),
        ])
        .is_err());

        let personal = config_from(&[
            ("IDEAMAP_AUTH_PERSONAL_MODE", "true"),
            ("IDEAMAP_LOCAL_API_TOKEN", &token),
        ])
        .unwrap();
        assert_eq!(
            personal.personal_subject.as_deref(),
            Some(DEFAULT_PERSONAL_SUBJECT)
        );
        assert_eq!(personal.local_api_token.as_deref(), Some(token.as_str()));
        assert!(config_from(&[]).unwrap().local_api_token.is_none());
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

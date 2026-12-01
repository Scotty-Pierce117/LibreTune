//! DeepSeek provider.
//!
//! DeepSeek exposes an OpenAI-compatible `POST /chat/completions` endpoint
//! (see <https://api-docs.deepseek.com/>), so this provider deliberately does
//! not re-implement the wire format: it delegates to [`OpenAiProvider`] and
//! only supplies DeepSeek's own defaults and identity.
//!
//! # Why a separate provider at all
//! DeepSeek would technically work through the plain `openai` provider with
//! `base_url = https://api.deepseek.com`, but then:
//! - the settings UI could not offer DeepSeek as a first-class choice,
//! - users would have to know the base URL and model ids by heart, and
//! - `LlmClient::provider_name()` / logs would misreport the endpoint as
//!   OpenAI (which matters for the "which cloud got my tune data" question).
//!
//! # DeepSeek specifics worth knowing
//! - Models: `deepseek-flash` (general purpose) and `deepseek-v4-pro`
//!   (larger/slower). Both support tool (function) calling, which the agent
//!   loop depends on.
//! - Thinking mode is on by default; the assistant does not set `thinking`,
//!   so DeepSeek decides. Thinking mode forbids `tool_choice` values of
//!   `required` or a named tool — we send `auto`, which is allowed.
//! - Responses may carry an extra `reasoning_content` field; the shared
//!   response parser ignores unknown fields, so no handling is needed.

use crate::llm::provider::Provider;
use crate::llm::providers::openai::OpenAiProvider;
use crate::llm::types::{ChatRequest, ChatResponse, LlmError};
use async_trait::async_trait;

/// DeepSeek's OpenAI-compatible base URL. `https://api.deepseek.com/v1` also
/// works; both resolve to the same API.
pub const DEFAULT_BASE_URL: &str = "https://api.deepseek.com";

/// Suggested default model. `deepseek-flash` is the general-purpose model and
/// supports tool calling, so it works out of the box with the assistant.
pub const DEFAULT_MODEL: &str = "deepseek-flash";

/// The DeepSeek provider (OpenAI-compatible transport, DeepSeek defaults).
pub struct DeepSeekProvider {
    /// The shared OpenAI-compatible implementation. Everything DeepSeek does
    /// differently at the wire level is a default, not a protocol change.
    inner: OpenAiProvider,
}

impl DeepSeekProvider {
    /// Construct. Passing an empty `base_url` selects [`DEFAULT_BASE_URL`];
    /// a non-empty value is honoured so self-hosted / proxied DeepSeek
    /// deployments work without a code change.
    pub fn new(
        client: reqwest::Client,
        base_url: String,
        api_key: String,
        model: String,
    ) -> Self {
        let base_url = if base_url.trim().is_empty() {
            DEFAULT_BASE_URL.to_string()
        } else {
            base_url
        };
        Self {
            inner: OpenAiProvider::new(client, base_url, api_key, model),
        }
    }

    /// The fully-qualified chat-completions endpoint. Exposed for tests and
    /// for the diagnostics shown when a request fails.
    pub fn endpoint(&self) -> String {
        self.inner.endpoint()
    }
}

#[async_trait]
impl Provider for DeepSeekProvider {
    fn name(&self) -> &str {
        "deepseek"
    }

    async fn chat(&self, req: &ChatRequest) -> Result<ChatResponse, LlmError> {
        self.inner.chat(req).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_base_url_defaults_to_deepseek() {
        let p = DeepSeekProvider::new(reqwest::Client::new(), "".into(), "k".into(), "m".into());
        assert_eq!(p.endpoint(), "https://api.deepseek.com/chat/completions");
    }

    #[test]
    fn custom_base_url_is_honoured() {
        let p = DeepSeekProvider::new(
            reqwest::Client::new(),
            "https://api.deepseek.com/v1".into(),
            "k".into(),
            "deepseek-flash".into(),
        );
        assert_eq!(p.endpoint(), "https://api.deepseek.com/v1/chat/completions");
    }

    #[test]
    fn provider_name_is_deepseek() {
        let p = DeepSeekProvider::new(reqwest::Client::new(), "".into(), "k".into(), "m".into());
        assert_eq!(p.name(), "deepseek");
    }

    /// DeepSeek's documented default model must be one the API actually
    /// serves; a stale id here would look like an auth failure to the user.
    #[test]
    fn default_model_is_a_documented_choice() {
        assert!(matches!(DEFAULT_MODEL, "deepseek-flash" | "deepseek-v4-pro"));
    }
}

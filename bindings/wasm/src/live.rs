// SPDX-License-Identifier: MIT

use std::collections::BTreeMap;
use std::sync::Mutex;

use bigip_adaptor::codec::rest::RestCodec;
use bigip_adaptor::{Call, Problem, ProblemClass, Read, ReadPlan, Source};
use bigip_transport::{HttpExchange, HttpReply, HttpRequest};
use serde::Deserialize;
use serde_json::json;
use wasm_bindgen::prelude::*;

const KINDS: &[&str] = &[
    "ltm virtual",
    "ltm pool",
    "ltm node",
    "ltm rule",
    "ltm profile client-ssl",
    "ltm profile server-ssl",
    "sys file ssl-cert",
];

#[derive(Deserialize)]
struct Reply {
    status: u16,
    body: String,
}

struct BrowserReplies {
    replies: BTreeMap<String, Reply>,
    next: Mutex<Option<String>>,
}

impl HttpExchange for BrowserReplies {
    fn exchange(&self, _: &Call, request: &HttpRequest) -> Result<HttpReply, Problem> {
        if request.method != "GET"
            || !request.body.is_empty()
            || !request.path.starts_with("/mgmt/tm/")
        {
            return Err(Problem::new(
                ProblemClass::Invalid,
                "report.live.scope",
                "Expected an iControl REST management read.",
            ));
        }
        if let Some(reply) = self.replies.get(&request.path) {
            return Ok(HttpReply {
                status: reply.status,
                headers: Vec::new(),
                body: reply.body.as_bytes().to_vec(),
            });
        }
        let mut next = self.next.lock().expect("browser reply lock");
        if next.is_none() {
            *next = Some(request.path.clone());
        }
        Err(Problem::new(
            ProblemClass::Unavailable,
            "report.live.wait",
            "Waiting for a browser response.",
        ))
    }
}

/// Run the SDK iControl REST codec against responses collected by the browser.
/// When it needs another page, return the exact GET path. No credentials enter WASM.
#[wasm_bindgen]
pub fn live_rest_step(kind: &str, replies: &str) -> Result<String, JsError> {
    if !KINDS.contains(&kind) {
        return Err(JsError::new(
            "This object kind is outside the live report scope.",
        ));
    }
    let browser = BrowserReplies {
        replies: serde_json::from_str(replies)
            .map_err(|_| JsError::new("Invalid browser response bundle."))?,
        next: Mutex::new(None),
    };
    let codec = RestCodec::new(&browser);
    let read = Read::kind(kind);
    let result = codec.read(
        &Call::new(),
        &ReadPlan {
            kinds: read.kinds.clone(),
            ..ReadPlan::default()
        },
    );
    if let Some(path) = browser.next.into_inner().expect("browser reply lock") {
        return Ok(json!({ "next": path }).to_string());
    }
    let batch =
        result.map_err(|_| JsError::new(&format!("Could not read {kind} via iControl REST.")))?;
    if !batch.complete || !batch.joined.unread.kinds.is_empty() {
        return Ok(json!({ "unavailable": true }).to_string());
    }
    let view = bigip_adaptor::assemble("live", batch, &read)
        .map_err(|_| JsError::new(&format!("Could not decode {kind} from iControl REST.")))?;
    let projection = bigip_conf::view_text::view_text(
        &view,
        |_| true,
        |kind, field| f5q_query::projection::fields_of(kind).contains_key(field),
    );
    let text = bigip_conf::hide::hide_secrets(&projection.text).0;
    Ok(json!({ "text": text }).to_string())
}

#[wasm_bindgen]
pub fn live_rest_kinds() -> String {
    json!(KINDS).to_string()
}

#[wasm_bindgen]
pub fn live_rest_version(response: &str) -> Result<String, JsError> {
    let value = serde_json::from_str(response)
        .map_err(|_| JsError::new("Invalid BIG-IP version response."))?;
    let (version, _) = bigip_driver_rest::software_version(&value)
        .ok_or_else(|| JsError::new("The response did not identify a BIG-IP software version."))?;
    if version.is_empty()
        || !version
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        return Err(JsError::new("Unexpected BIG-IP software version format."));
    }
    Ok(version)
}

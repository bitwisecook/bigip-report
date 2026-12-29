// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! Thin wrapper over the `f5-query` engine that returns results as
//! `serde_json::Value`.
//!
//! The BIG-IP report is built entirely from a handful of `f5-query` DSL
//! expressions — the same engine that powers `f5 query`. This module runs an
//! expression against one or more in-memory configs and converts the engine's
//! [`Value`]s into `serde_json::Value`, using exactly the mapping the `PyO3`
//! binding (`f5report._engine`) uses so the Rust port sees the same shapes the
//! Python generator did:
//!
//! * `PathRef`   → the target full-path string;
//! * `ObjectRef` → `{"kind", "full-path", "fields": {…}}`;
//! * `Container` → `"container(<kind>)"`;
//! * `Drop`/`Null` → `null`.

use std::collections::{HashMap, HashSet};

use f5q_query::facts::FieldStatus;
use f5q_query::objects::Supplied;
use f5q_query::projection::projected;
use f5q_query::supplied::is_supplied;
use f5q_query::value::Value;
use f5q_query::{QueryOptions, ReadOnlySession};
use serde_json::{Map, Value as J};

/// A loaded config source: `(uri, scf_text)`.
pub type Source = (String, String);

/// What a report knows of its sources beside their text.
#[derive(Clone, Debug, Default)]
pub struct Estate {
    /// SDK definitions that name the devices and services in this report.
    pub definitions: Vec<bigip_estate::Estate>,
    /// The name of a source in its estate, by the URI of the source.
    pub names: HashMap<String, String>,
    /// The sources that were read from a device. Their text is for display, and
    /// the queries read the views.
    pub live: HashMap<String, LiveDevice>,
    /// The name of each device that could not be read, and why.
    pub faults: Vec<(String, String)>,
}

/// A device as it was at the time of the report.
#[derive(Clone, Debug)]
pub struct LiveDevice {
    pub views: Supplied,
    /// The kinds that the device has, or can have, and that were not read.
    pub unread: Vec<String>,
}

impl LiveDevice {
    /// The projected kind and the name of each object that BIG-IP supplies.
    pub(crate) fn supplied(&self) -> HashSet<(&'static str, &str)> {
        let Supplied::Device(views) = &self.views else {
            return HashSet::new();
        };
        let mut supplied = HashSet::new();
        for view in views {
            let objects = view.objects().filter(|object| object.parent().is_none());
            supplied.extend(
                objects
                    .filter(|object| is_supplied(*object))
                    .filter_map(|object| {
                        Some((projected(object.kind().as_str())?, object.name()?))
                    }),
            );
        }
        supplied
    }
}

impl Estate {
    pub(crate) fn options(&self, sources: &[Source]) -> QueryOptions {
        let live = sources.iter().filter_map(|(uri, _)| {
            let device = self.live.get(uri)?;
            Some((uri.clone(), device.views.clone()))
        });
        QueryOptions {
            supplied: live.collect(),
            ..QueryOptions::default()
        }
    }
}

/// Error carrying the engine's message (parse / evaluation / load failure).
#[derive(Debug, Clone)]
pub struct ReportError(pub String);

impl std::fmt::Display for ReportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for ReportError {}

/// Convert an engine [`Value`] into a `serde_json::Value`.
///
/// Mirrors `f5report._engine::value_to_py` one-for-one.
pub(crate) fn value_to_json(value: &Value) -> J {
    match value {
        Value::Null | Value::Unresolved(_) | Value::Drop => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Int(i) => J::from(*i),
        Value::Float(f) => serde_json::Number::from_f64(*f).map_or(J::Null, J::Number),
        Value::Str(s) => J::String(s.clone()),
        Value::PathRef(p) => J::String(p.full_path.clone()),
        Value::List(items) | Value::Stream(items) => {
            J::Array(items.iter().map(value_to_json).collect())
        }
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                out.insert(k.clone(), value_to_json(v));
            }
            J::Object(out)
        }
        Value::Container(c) => J::String(format!("container({})", c.kind)),
        Value::ObjectRef(o) => {
            let mut fields = Map::new();
            for (k, v) in &o.fields {
                fields.insert(k.clone(), value_to_json(v));
            }
            let mut dict = Map::new();
            dict.insert("kind".into(), J::String(o.kind.clone()));
            dict.insert("full-path".into(), J::String(o.full_path.clone()));
            dict.insert("fields".into(), J::Object(fields));
            J::Object(dict)
        }
    }
}

/// Run an expression over the report's shared, read-only source session.
pub(crate) fn query(session: &ReadOnlySession, expr: &str) -> Result<Vec<J>, ReportError> {
    let rows = session
        .query(expr)
        .map_err(|error| ReportError(error.to_string()))?;
    Ok(rows
        .iter()
        .flat_map(|(_, values)| values)
        .map(|value| {
            let mut json = value_to_json(value);
            if let (Value::ObjectRef(object), J::Object(fields)) = (value, &mut json) {
                let states = object
                    .statuses
                    .iter()
                    .filter(|(_, state)| **state != FieldStatus::Stated)
                    .map(|(field, state)| (field.clone(), J::String(state.as_str().into())))
                    .collect();
                fields.insert("fieldStates".into(), J::Object(states));
            }
            json
        })
        .collect())
}

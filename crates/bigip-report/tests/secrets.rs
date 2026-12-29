// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! No value of a secret is in a report, unless `--show-secrets` asks for it.

use std::collections::HashMap;

use bigip_report::{RenderOptions, Source, VexOptions, build_report, collect_estate_model};
use serde_json::{Value, json};

const CONF: &str = include_str!("fixtures/secrets.conf");

fn sources() -> Vec<Source> {
    vec![("bigip.conf".to_owned(), CONF.to_owned())]
}

fn options(show_secrets: bool) -> RenderOptions {
    let file = |path: &str, content: &str| json!({"path": path, "size": content.len(), "sha256": "0", "isText": true, "content": content});
    let files = vec![
        file("root/.bash_history", "mysql -pSENTINEL-history\n"),
        file(
            "etc/ldap.conf",
            "base dc=x\nbindpw SENTINEL-ldap\nuri ldap://192.0.2.1\n",
        ),
        file(
            "etc/pam.d/radius",
            "password required pam_unix.so\nauth required pam_radius.so secret=SENTINEL-pam\n",
        ),
        file(
            "etc/cron.d/job",
            "* * * * * root curl https://u:SENTINEL-url@192.0.2.1/\n",
        ),
        file("root/.bashrc", "export API_TOKEN=\"SENTINEL-env\"\n"),
    ];
    RenderOptions {
        embed_console: false,
        files: HashMap::from([("bigip.conf".to_owned(), files)]),
        show_secrets,
        ..RenderOptions::default()
    }
}

fn model(show_secrets: bool) -> Value {
    let vex = VexOptions::default();
    collect_estate_model(
        &sources(),
        &bigip_report::Estate::default(),
        &options(show_secrets),
        vex,
    )
}

#[test]
fn a_report_hides_every_secret() {
    let html = build_report(&sources(), &options(false)).unwrap();
    let at = html.find("SENTINEL");
    assert_eq!(at.map(|at| &html[at.saturating_sub(80)..at + 30]), None);
    assert!(!html.contains("This report holds secrets."));

    let model = model(false);
    let device = &model["devices"][0];
    assert_eq!(model["secretsShown"], false);
    let secrets = device["secrets"].as_array().unwrap();
    assert!(!secrets.is_empty());
    for secret in secrets {
        assert!(secret["object"].is_string() && secret["field"].is_string());
        assert_eq!(secret["value"], Value::Null);
    }
    let findings = device["security"].to_string();
    assert!(findings.contains("BIGIP-SEC-004") && findings.contains("is not encrypted"));
    let files = device["forensics"]["files"].as_array().unwrap();
    assert_eq!(
        files[1]["content"],
        "base dc=x\nbindpw <REDACTED>\nuri ldap://192.0.2.1\n"
    );
    assert!(
        files[2]["content"]
            .as_str()
            .unwrap()
            .contains("password required pam_unix.so")
    );
}

#[test]
fn a_report_with_secrets_says_so() {
    let html = build_report(&sources(), &options(true)).unwrap();
    assert!(html.contains("SENTINEL-monitor") && html.contains("SENTINEL-community"));
    assert!(html.contains("This report holds secrets."));
    assert_eq!(model(true)["secretsShown"], true);
}

#[cfg(feature = "cli")]
#[test]
fn the_command_hides_them_until_asked() {
    let run = |args: &[&str]| {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_bigip-report-gen"))
            .args(["--json", "-o", "-", "tests/fixtures/secrets.conf"])
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    let model = run(&[]);
    let leaks = model.lines().filter(|line| line.contains("SENTINEL"));
    assert_eq!(leaks.collect::<Vec<_>>(), Vec::<&str>::new());
    assert!(run(&["--show-secrets"]).contains("SENTINEL-monitor"));
}

/// A quotation mark alone in an iRule, and a description that looks like an object.
#[test]
fn code_and_descriptions_do_not_stop_the_hiding() {
    let rule = "ltm rule /Common/r {\n    # a \" here\n}\n";
    let monitor = "ltm monitor https /Common/m {\n    description \"a\n}\nltm pool /Common/x { }\n\"\n    password SENTINEL-1\n}\n";
    let server = "ltm auth ldap /Common/l {\n    bind-pw SENTINEL-2\n}\n";
    let text = format!("{rule}{monitor}{server}{rule}{server}");
    let html = build_report(&[("bigip.conf".to_owned(), text)], &options(false)).unwrap();
    assert!(!html.contains("SENTINEL-1") && !html.contains("SENTINEL-2"));
}

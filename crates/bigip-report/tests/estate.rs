// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! A report of an estate, from loopback devices to the page.

use std::path::PathBuf;
use std::process::{Command, Output};

use f5q_fixture::{CHECKOUT, CHECKOUT_REST, PASSWORD, USER, checkout_ucs, closed_port, https, ssh};
use serde_json::Value;

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("report-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn write(&self, name: &str, bytes: &[u8]) -> String {
        let path = self.0.join(name);
        std::fs::write(&path, bytes).unwrap();
        path.to_str().unwrap().to_owned()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn generate(scratch: &Scratch, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_bigip-report-gen"))
        .args(["--insecure", "--no-prompt", "-o", "-"])
        .args(args)
        .env("F5_PASSWORD", PASSWORD)
        .env("XDG_CONFIG_HOME", &scratch.0)
        .output()
        .unwrap()
}

fn paths(device: &Value, kind: &str) -> Vec<String> {
    let objects = device[kind].as_array().unwrap().iter();
    let mut paths: Vec<_> = objects
        .filter(|object| object["isDefault"] != true)
        .map(|object| object["fullPath"].as_str().unwrap().to_owned())
        .collect();
    paths.sort_unstable();
    paths
}

#[test]
fn an_estate_of_devices_and_an_archive_is_one_report() {
    let rest = https::Endpoint::start(CHECKOUT_REST);
    let tmsh = ssh::Endpoint::start();
    let scratch = Scratch::new("estate");
    scratch.write("lb-c.ucs", &checkout_ucs());
    let text = format!(
        "estate shops\n\
         device lb-a -address 127.0.0.1 -labels {{user {USER} connect rest port {}}}\n\
         device lb-b -address 127.0.0.1 -labels {{user {USER} connect tmsh ssh-port {}}}\n\
         device lb-c -title {{Archive tier}} -tier 4 -labels {{archive lb-c.ucs}}\n\
         device lb-d -address 127.0.0.1 -labels {{user {USER} connect rest port {}}}\n\
         link lb-a lb-c -title {{Archive reference}}\n\
         provider address-plan -kind ipam -endpoint ipam.example.test -used-by {{lb-a}}\n",
        rest.port,
        tmsh.port,
        closed_port(),
    );
    let input = format!("estate:{}", scratch.write("shops.tcl", text.as_bytes()));
    let output = generate(&scratch, &["--json", &input]);
    let errors = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "{errors}");
    let model: Value = serde_json::from_slice(&output.stdout).unwrap();
    let devices = model["devices"].as_array().unwrap();
    let names: Vec<_> = devices.iter().map(|device| &device["name"]).collect();
    assert_eq!(names, ["lb-a", "lb-b", "lb-c"]);
    let arch = &model["architecture"];
    assert_eq!(arch["devices"][2]["label"], "Archive tier");
    assert_eq!(arch["devices"][2]["tier"], 4);
    assert_eq!(arch["links"][0]["label"], "Archive reference");
    assert_eq!(arch["providers"][0]["name"], "address-plan");
    let scf = scratch.write("bigip.conf", CHECKOUT.as_bytes());
    let archive = generate(&scratch, &["--json", &scf]).stdout;
    let archive: Value = serde_json::from_slice(&archive).unwrap();
    let archive = &archive["devices"][0];
    for device in devices {
        for kind in ["virtuals", "pools", "nodes", "rules", "monitors"] {
            let name = &device["name"];
            assert_eq!(paths(device, kind), paths(archive, kind), "{name} {kind}");
        }
        assert_eq!(device["pools"], archive["pools"], "{}", device["name"]);
        assert_eq!(device["orphans"], archive["orphans"], "{}", device["name"]);
    }
    assert_eq!(model["unreadDevices"][0]["name"], "lb-d");
    assert_eq!(devices[0]["live"], true);
    assert_eq!(devices[2]["live"], Value::Null);
    assert!(errors.contains("lb-d is not in the report"), "{errors}");

    let page = generate(&scratch, &["--no-console", &input]).stdout;
    let page = String::from_utf8(page).unwrap();
    assert!(page.contains("lb-d is not in this report"));
    assert!(page.contains(">lb-b</button>"));
    assert!(page.contains("Estate service providers"));
    assert!(page.contains("ipam.example.test"));
    assert!(!page.contains(&format!("{USER}:{PASSWORD}")));
}

#[test]
fn a_report_manifest_uses_the_canonical_estate_for_saved_sources() {
    let scratch = Scratch::new("canonical-manifest");
    let source = scratch.write("checkout blue.scf", CHECKOUT.as_bytes());
    let manifest = scratch.write(
        "estate.tcl",
        b"estate shops\n\
        device edge -title {Shop edge} -tier 3 -labels {report-source {checkout blue.scf}}\n\
        provider plan -kind ipam -endpoint ipam.example.test -used-by {edge}\n",
    );
    let output = generate(&scratch, &["--json", "--manifest", &manifest, &source]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let model: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(model["architecture"]["devices"][0]["label"], "Shop edge");
    assert_eq!(model["architecture"]["devices"][0]["tier"], 3);
    assert_eq!(model["architecture"]["providers"][0]["name"], "plan");

    let invalid = scratch.write("invalid.tcl", b"estate shops\nprovider plan -kind ipam\n");
    let rejected = generate(&scratch, &["--json", "--manifest", &invalid, &source]);
    assert_eq!(rejected.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&rejected.stderr).contains("needs -site, -on or -endpoint"));
}

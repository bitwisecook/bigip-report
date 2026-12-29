// Copyright (C) 2026 James Deucker (bitwisecook) <https://github.com/bitwisecook>
// SPDX-License-Identifier: MIT

//! The source findings of each iRule in a configuration.

use bigip_conf::rule_extract::find_embedded_rules;
use tcl_ide_diagnostics::diagnostic_policy::{Directives, Finding};
use tcl_ide_diagnostics::diagnostic_report::brace_expr_hints;
use tcl_lexer::Span;
use tcl_registry::f5::IruleModule;
use tcl_unit::compilation_unit::CompilationUnit;

const DIALECT: &str = "f5-irules";

/// The findings of one rule, at offsets in the configuration.
pub(crate) struct EmbeddedIruleFindings {
    pub module: &'static str,
    pub full_path: String,
    pub body_span: Span,
    pub findings: Vec<Finding>,
}

/// The findings of the LTM and GTM rules, without those that a directive in the
/// rule suppresses.
pub(crate) fn embedded_irule_findings(source: &str) -> Vec<EmbeddedIruleFindings> {
    let version = config_bigip_version(source);
    let rules = find_embedded_rules(source).into_iter();
    rules
        .filter_map(|rule| {
            let start = u32::try_from(rule.body_start_offset).ok()?;
            let end = u32::try_from(rule.body_end_offset).ok()?;
            let text = tcl_lexer::normalise_lone_cr(&rule.body);
            let mut findings = rule_findings(&text, version, rule.module);
            for finding in &mut findings {
                let span = finding.span;
                finding.span = Span::new(start + span.start(), start + span.end());
            }
            Some(EmbeddedIruleFindings {
                module: rule.module.as_str(),
                full_path: rule.full_path,
                body_span: Span::new(start, end),
                findings,
            })
        })
        .collect()
}

fn rule_findings(source: &str, version: Option<&str>, module: IruleModule) -> Vec<Finding> {
    let analysis = tcl_irules::analyser()
        .with_bigip_version(version.map(str::to_owned))
        .with_irule_module(Some(module))
        .analyse(source, DIALECT);
    let registry = tcl_registry::model::ingress::static_context_for(DIALECT).commands();
    let profile = tcl_registry::model::ingress::resolve_environment(DIALECT).analyser_profile();
    let unit = CompilationUnit::build_for_dialect(source, registry.facts(), false, DIALECT);
    let mut findings: Vec<_> = analysis
        .diagnostics
        .iter()
        .cloned()
        .map(Finding::from)
        .collect();
    findings.extend(brace_expr_hints(&findings));
    let checks = tcl_irules::run_all_checks(&unit, registry.facts(), Some(profile));
    findings.extend(checks.into_iter().map(Finding::from));
    let directives = Directives::from_analysis(&analysis, source);
    findings.retain(|finding| directives.reason_for(finding.code, finding.span).is_none());
    findings
}

fn config_bigip_version(source: &str) -> Option<&str> {
    source.lines().take(16).find_map(|line| {
        line.trim_start()
            .strip_prefix("#TMSH-VERSION:")?
            .split_ascii_whitespace()
            .next()
    })
}

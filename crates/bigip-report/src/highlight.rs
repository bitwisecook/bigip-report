// SPDX-License-Identifier: MIT

use std::sync::LazyLock;
use syntect::html::{ClassStyle, ClassedHTMLGenerator};
use syntect::parsing::SyntaxSet;
use syntect::util::LinesWithEndings;

static SYNTAXES: LazyLock<SyntaxSet> = LazyLock::new(SyntaxSet::load_defaults_newlines);

/// Highlight JSON as escaped HTML with syntax classes. Partial JSON is allowed
/// so the builder can highlight rules while the user edits them.
pub fn highlight_advisory_json(source: &str) -> Option<String> {
    if source.len() > 1024 * 1024 {
        return None;
    }
    let syntax = SYNTAXES.find_syntax_by_extension("json")?;
    let mut html =
        ClassedHTMLGenerator::new_with_class_style(syntax, &SYNTAXES, ClassStyle::Spaced);
    let mut lines = LinesWithEndings::from(source);
    for line in &mut lines {
        if line.ends_with('\n') {
            html.parse_html_for_line_which_includes_newline(line).ok()?;
        } else {
            html.parse_html_for_line_which_includes_newline(&format!("{line}\n"))
                .ok()?;
        }
    }
    Some(html.finalize())
}

#[cfg(test)]
mod tests {
    use super::highlight_advisory_json;

    #[test]
    fn highlights_partial_json_and_escapes_markup() {
        let html = highlight_advisory_json(r#"{"rule": "<img src=x>", "enabled": true,"#).unwrap();
        assert!(html.contains("class="));
        assert!(html.contains("&lt;img src=x&gt;"));
        assert!(!html.contains("<img"));
        assert!(highlight_advisory_json(&" ".repeat(1024 * 1024 + 1)).is_none());
    }
}

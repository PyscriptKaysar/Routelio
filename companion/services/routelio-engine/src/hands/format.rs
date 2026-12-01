//! How a document's text looks: bold, italic, underline, strikethrough.
//!
//! # Reason
//! The tree gave a document's words but not their formatting, so "make it
//! bold" came out plain and was still marked done (plans/06). Screenshots
//! were tried first and a vision model called plain text bold about 1 time
//! in 4. UIA TextPattern reports the formatting exactly, so we read it from
//! there and put it on the node as a short note.
//!
//! The note is said out loud even when everything is plain ("plain"), so a
//! missing note always means "this app doesn't report formatting".

use uiautomation::patterns::{UITextPattern, UITextRange};
use uiautomation::types::{TextAttribute, TextPatternRangeEndpoint, TextUnit};
use uiautomation::UIElement;

/// Raw runs walked before giving up. Each run is ~6 cross-process calls.
const MAX_RUNS_WALKED: usize = 60;
/// Formatted runs listed in the note.
const MAX_RUNS_LISTED: usize = 20;
/// Characters of a run's text shown in the note.
const MAX_RUN_CHARS: usize = 40;
/// GDI-style weight from which text counts as bold (600 = semibold).
const BOLD_FROM: i32 = 600;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Look {
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
}

impl Look {
    fn is_plain(&self) -> bool {
        *self == Look::default()
    }

    fn words(&self) -> String {
        let mut w: Vec<&str> = Vec::new();
        if self.bold {
            w.push("bold");
        }
        if self.italic {
            w.push("italic");
        }
        if self.underline {
            w.push("underline");
        }
        if self.strike {
            w.push("strikethrough");
        }
        w.join(" ")
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub text: String,
    pub look: Look,
}

/// A run's text, trimmed, clipped and escaped like every other text the
/// model sees (`diff::quoted`), so a run holding `"3000"` reads `"\"3000\""`.
fn clip(s: &str) -> String {
    let s = s.trim();
    if s.chars().count() <= MAX_RUN_CHARS {
        return super::diff::quoted(s);
    }
    let head: String = s.chars().take(MAX_RUN_CHARS).collect();
    super::diff::quoted(&format!("{head}…"))
}

/// Runs → the note shown on the node. Pure.
///
/// `cut_short`: the walk stopped before the end of the document.
/// `None` when there's no visible text to describe.
pub fn describe(runs: &[Run], cut_short: bool) -> Option<String> {
    // Reason: whitespace (line breaks, trailing spaces) carries formatting
    // nobody sees. Counting it would turn "all bold" into "bold, rest plain".
    let visible: Vec<&Run> = runs.iter().filter(|r| !r.text.trim().is_empty()).collect();
    if visible.is_empty() {
        return None;
    }

    // Reason: apps split runs on things we don't report (colour, font).
    // Adjacent runs that look the same to us are one run.
    let mut merged: Vec<Run> = Vec::new();
    for r in visible {
        match merged.last_mut() {
            Some(last) if last.look == r.look => last.text.push_str(&r.text),
            _ => merged.push(r.clone()),
        }
    }

    let formatted: Vec<&Run> = merged.iter().filter(|r| !r.look.is_plain()).collect();
    let more = if cut_short { " (document longer than read)" } else { "" };
    if formatted.is_empty() {
        return Some(format!("plain{more}"));
    }

    let mut parts: Vec<String> = formatted
        .iter()
        .take(MAX_RUNS_LISTED)
        .map(|r| format!("{} {}", r.look.words(), clip(&r.text)))
        .collect();
    if formatted.len() > MAX_RUNS_LISTED {
        parts.push(format!("+{} more formatted runs", formatted.len() - MAX_RUNS_LISTED));
    }
    let rest_plain = merged.iter().any(|r| r.look.is_plain());
    Some(format!("{}{}{more}", parts.join("; "), if rest_plain { "; rest plain" } else { "" }))
}

/// One attribute of a uniform range. `None` = not reported (or mixed).
fn attr_i32(range: &UITextRange, attr: TextAttribute) -> Option<i32> {
    let v = range.get_attribute_value(attr).ok()?;
    // Reason: "not supported" and "mixed" come back as special COM objects,
    // which fail this conversion — exactly the cases we treat as unknown.
    (&v).try_into().ok()
}

fn attr_bool(range: &UITextRange, attr: TextAttribute) -> Option<bool> {
    let v = range.get_attribute_value(attr).ok()?;
    (&v).try_into().ok()
}

/// How one uniform range looks, or `None` if the app reports neither weight
/// nor slant (it doesn't do formatting at all).
fn look_of(range: &UITextRange) -> Option<Look> {
    let weight = attr_i32(range, TextAttribute::FontWeight);
    let italic = attr_bool(range, TextAttribute::IsItalic);
    if weight.is_none() && italic.is_none() {
        return None;
    }
    Some(Look {
        bold: weight.is_some_and(|w| w >= BOLD_FROM),
        italic: italic.unwrap_or(false),
        // TextDecorationLineStyle: 0 = none.
        underline: attr_i32(range, TextAttribute::UnderlineStyle).is_some_and(|s| s != 0),
        strike: attr_i32(range, TextAttribute::StrikethroughStyle).is_some_and(|s| s != 0),
    })
}

/// The format note for an editable document, read live.
///
/// `None` when the element has no TextPattern, doesn't say it's editable, is
/// empty, or the app doesn't report formatting.
pub fn read(el: &UIElement) -> Option<String> {
    let pattern = el.get_pattern::<UITextPattern>().ok()?;
    let doc = pattern.get_document_range().ok()?;
    // Reason: only documents that say they're editable. Web pages and
    // webviews (VS Code's panels) are `Document`s too; they report read-only,
    // or mixed when part of the page is an input box. Their formatting is
    // page styling, not something a task changes — and walking them is slow.
    if attr_bool(&doc, TextAttribute::IsReadOnly) != Some(false) {
        return None;
    }

    // Fast path: the whole document looks the same (most documents).
    if let Some(look) = whole_look(&doc) {
        let text = doc.get_text(-1).ok()?;
        return describe(&[Run { text, look }], false);
    }

    // Reason: the crate's `Clone` copies the COM pointer, not the range, so
    // walk with one range: grow its end by one format unit, read it, then
    // collapse its start onto its end.
    let range = pattern.get_document_range().ok()?;
    range.move_endpoint_by_range(TextPatternRangeEndpoint::End, &range, TextPatternRangeEndpoint::Start).ok()?;
    let mut runs: Vec<Run> = Vec::new();
    let mut reported = false;
    let mut cut_short = false;
    for i in 0..=MAX_RUNS_WALKED {
        if i == MAX_RUNS_WALKED {
            cut_short = true;
            break;
        }
        match range.move_endpoint_by_unit(TextPatternRangeEndpoint::End, TextUnit::Format, 1) {
            Ok(moved) if moved > 0 => {}
            _ => break,
        }
        let text = range.get_text(-1).unwrap_or_default();
        let look = look_of(&range);
        reported |= look.is_some();
        runs.push(Run { text, look: look.unwrap_or_default() });
        if range
            .move_endpoint_by_range(TextPatternRangeEndpoint::Start, &range, TextPatternRangeEndpoint::End)
            .is_err()
        {
            break;
        }
    }
    if !reported {
        return None;
    }
    describe(&runs, cut_short)
}

/// The look of the whole document when it is uniform; `None` when any
/// attribute is mixed (or unreported — the walk sorts that out).
fn whole_look(doc: &UITextRange) -> Option<Look> {
    Some(Look {
        bold: attr_i32(doc, TextAttribute::FontWeight)? >= BOLD_FROM,
        italic: attr_bool(doc, TextAttribute::IsItalic)?,
        underline: attr_i32(doc, TextAttribute::UnderlineStyle)? != 0,
        strike: attr_i32(doc, TextAttribute::StrikethroughStyle)? != 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str, bold: bool, italic: bool) -> Run {
        Run { text: text.into(), look: Look { bold, italic, ..Look::default() } }
    }

    #[test]
    fn plain_text_says_plain() {
        assert_eq!(describe(&[run("quotation : 3000", false, false)], false).as_deref(), Some("plain"));
    }

    #[test]
    fn formatted_text_names_its_look() {
        assert_eq!(
            describe(&[run("quotation : 3000", true, true)], false).as_deref(),
            Some("bold italic \"quotation : 3000\"")
        );
    }

    #[test]
    fn mixed_text_lists_the_formatted_part_and_says_the_rest_is_plain() {
        let runs = [run("Total: ", false, false), run("3000", true, false), run(" rupees", false, false)];
        assert_eq!(describe(&runs, false).as_deref(), Some("bold \"3000\"; rest plain"));
    }

    #[test]
    fn line_breaks_dont_count_as_plain_text() {
        let runs = [run("quotation : 3000", true, true), run("\r", false, false)];
        assert_eq!(describe(&runs, false).as_deref(), Some("bold italic \"quotation : 3000\""));
    }

    #[test]
    fn neighbouring_runs_that_look_the_same_merge() {
        // e.g. the app split them on colour, which we don't report.
        let runs = [run("quotation", true, false), run(" : 3000", true, false)];
        assert_eq!(describe(&runs, false).as_deref(), Some("bold \"quotation : 3000\""));
    }

    #[test]
    fn empty_document_has_no_note() {
        assert_eq!(describe(&[], false), None);
        assert_eq!(describe(&[run("\r\n", false, false)], false), None);
    }

    #[test]
    fn long_runs_are_clipped_and_many_runs_capped() {
        let long = "x".repeat(100);
        let note = describe(&[run(&long, true, false)], false).unwrap();
        assert!(note.contains('…') && note.len() < 70, "{note}");

        let many: Vec<Run> = (0..50).flat_map(|i| [run(&format!("b{i}"), true, false), run(" ", false, false), run(&format!("p{i}"), false, false)]).collect();
        let note = describe(&many, false).unwrap();
        assert!(note.contains("+30 more formatted runs"), "{note}");
        assert!(note.ends_with("rest plain"), "{note}");
    }

    #[test]
    fn quote_marks_in_a_run_are_escaped() {
        assert_eq!(describe(&[run("\"3000\"", true, true)], false).as_deref(), Some(r#"bold italic "\"3000\"""#));
    }

    #[test]
    fn a_walk_that_stopped_early_says_so() {
        assert_eq!(describe(&[run("a", false, false)], true).as_deref(), Some("plain (document longer than read)"));
    }

    #[test]
    fn other_decorations_are_named() {
        let r = Run { text: "old price".into(), look: Look { strike: true, underline: true, ..Look::default() } };
        assert_eq!(describe(&[r], false).as_deref(), Some("underline strikethrough \"old price\""));
    }
}

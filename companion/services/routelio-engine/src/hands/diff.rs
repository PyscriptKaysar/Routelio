//! What changed between two looks at a window.
//!
//! # Reason
//! "Did the action work?" can't be answered by the call that performed it —
//! Windows reports a click on a greyed-out button as delivered. The only
//! honest answer is to look again and compare. This module is that
//! comparison, kept free of any Windows types so it can be unit-tested.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::uia::UINode;

/// The parts of a node that matter for "is this the same as before?".
/// Bounds and focus are left out on purpose: they move on their own
/// (scrolling, a blinking caret) and would read as "something happened".
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub role: String,
    pub name: Option<String>,
    pub value: Option<String>,
    pub text: Option<String>,
    pub enabled: bool,
    pub state: Option<String>,
}

#[derive(Debug, Default, Clone, Serialize, PartialEq)]
pub struct Changes {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<String>,
    /// Lines left out because of the cap — the model must know the list is partial.
    pub omitted: usize,
}

impl Changes {
    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.removed.is_empty() && self.changed.is_empty() && self.omitted == 0
    }
}

/// "e12" → 12.
pub fn parse_ref(id: &str) -> Option<u32> {
    id.trim().trim_start_matches('#').strip_prefix('e')?.parse().ok()
}

/// Index every ref-carrying node of a tree by its ref.
pub fn flatten(tree: &UINode) -> BTreeMap<u32, Line> {
    let mut out = BTreeMap::new();
    collect(tree, &mut out);
    out
}

fn collect(node: &UINode, out: &mut BTreeMap<u32, Line>) {
    if let Some(r) = node.id.as_deref().and_then(parse_ref) {
        let a = &node.attributes;
        out.insert(
            r,
            Line {
                role: a.role.clone(),
                name: a.name.clone(),
                value: a.value.clone(),
                text: a.text.clone(),
                enabled: a.enabled != Some(false),
                state: a.state.clone(),
            },
        );
    }
    for child in &node.children {
        collect(child, out);
    }
}

const MAX_FIELD_CHARS: usize = 100;

fn clip(s: &str) -> String {
    let flat: String = s.chars().map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).collect();
    if flat.chars().count() <= MAX_FIELD_CHARS {
        return flat;
    }
    let head: String = flat.chars().take(MAX_FIELD_CHARS).collect();
    format!("{head}…")
}

/// One node as the model sees it: `[Button] Save #e12 (disabled)`.
/// Mirrors the agent-side tree format so a ref in a diff reads the same as a
/// ref in a snapshot.
pub fn describe(r: u32, line: &Line) -> String {
    let mut s = format!("[{}]", line.role);
    if let Some(name) = line.name.as_deref().filter(|n| !n.is_empty()) {
        s.push(' ');
        s.push_str(&clip(name));
    }
    s.push_str(&format!(" #e{r}"));

    let mut notes: Vec<String> = Vec::new();
    if let Some(v) = line.value.as_deref().filter(|v| !v.is_empty()) {
        notes.push(format!("value: {}", clip(v)));
    }
    if let Some(t) = line.text.as_deref().filter(|t| !t.is_empty() && Some(*t) != line.name.as_deref()) {
        notes.push(format!("text: {}", clip(t)));
    }
    if let Some(st) = &line.state {
        notes.push(st.clone());
    }
    if !line.enabled {
        notes.push("disabled".to_string());
    }
    if !notes.is_empty() {
        s.push_str(&format!(" ({})", notes.join(", ")));
    }
    s
}

/// Show two strings around the point where they first differ.
///
/// # Reason
/// Text typed at the end of a long document changes nothing in the first 100
/// characters. Clipping from the start would print two identical halves and
/// hide the one thing the diff exists to show.
fn around_change(before: &str, after: &str) -> (String, String) {
    let b: Vec<char> = before.chars().collect();
    let a: Vec<char> = after.chars().collect();
    let common = b.iter().zip(a.iter()).take_while(|(x, y)| x == y).count();
    let start = common.saturating_sub(20);
    let cut = |v: &[char]| -> String {
        let end = (start + MAX_FIELD_CHARS).min(v.len());
        let body: String = v[start.min(v.len())..end]
            .iter()
            .map(|c| if *c == '\n' || *c == '\r' { ' ' } else { *c })
            .collect();
        format!(
            "{}{}{}",
            if start > 0 { "…" } else { "" },
            body,
            if end < v.len() { "…" } else { "" }
        )
    };
    (cut(&b), cut(&a))
}

fn field_change(label: &str, before: &Option<String>, after: &Option<String>) -> Option<String> {
    if before == after {
        return None;
    }
    let (b, a) = around_change(before.as_deref().unwrap_or(""), after.as_deref().unwrap_or(""));
    Some(format!("{label} \"{b}\" → \"{a}\""))
}

/// Compare two flattened snapshots. `cap` bounds each list so one noisy
/// window (a list refresh, a page load) can't flood the model's context.
pub fn diff(before: &BTreeMap<u32, Line>, after: &BTreeMap<u32, Line>, cap: usize) -> Changes {
    let mut changes = Changes::default();
    let push = |list: &mut Vec<String>, omitted: &mut usize, item: String| {
        if list.len() < cap {
            list.push(item);
        } else {
            *omitted += 1;
        }
    };

    for (r, line) in after {
        match before.get(r) {
            None => push(&mut changes.added, &mut changes.omitted, describe(*r, line)),
            Some(old) if old != line => {
                let mut parts: Vec<String> = Vec::new();
                parts.extend(field_change("name", &old.name, &line.name));
                parts.extend(field_change("value", &old.value, &line.value));
                parts.extend(field_change("text", &old.text, &line.text));
                if old.state != line.state {
                    parts.push(format!(
                        "{} → {}",
                        old.state.as_deref().unwrap_or("(no state)"),
                        line.state.as_deref().unwrap_or("(no state)")
                    ));
                }
                if old.enabled != line.enabled {
                    parts.push(if line.enabled { "disabled → enabled" } else { "enabled → disabled" }.to_string());
                }
                if old.role != line.role {
                    parts.push(format!("role {} → {}", old.role, line.role));
                }
                let label = match line.name.as_deref().or(old.name.as_deref()) {
                    Some(n) if !n.is_empty() => format!("[{}] {} #e{r}", line.role, clip(n)),
                    _ => format!("[{}] #e{r}", line.role),
                };
                push(&mut changes.changed, &mut changes.omitted, format!("{label}: {}", parts.join("; ")));
            }
            Some(_) => {}
        }
    }

    for (r, line) in before {
        if !after.contains_key(r) {
            push(&mut changes.removed, &mut changes.omitted, describe(*r, line));
        }
    }

    changes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(role: &str, name: &str) -> Line {
        Line {
            role: role.to_string(),
            name: Some(name.to_string()),
            value: None,
            text: None,
            enabled: true,
            state: None,
        }
    }

    fn map(items: Vec<(u32, Line)>) -> BTreeMap<u32, Line> {
        items.into_iter().collect()
    }

    #[test]
    fn parses_refs() {
        assert_eq!(parse_ref("e12"), Some(12));
        assert_eq!(parse_ref("#e7"), Some(7));
        assert_eq!(parse_ref(" e3 "), Some(3));
        assert_eq!(parse_ref("12"), None);
        assert_eq!(parse_ref("button"), None);
    }

    #[test]
    fn identical_snapshots_have_no_changes() {
        let a = map(vec![(1, line("Button", "Save")), (2, line("Text", "Ready"))]);
        assert!(diff(&a, &a.clone(), 20).is_empty());
    }

    #[test]
    fn reports_added_removed_and_changed() {
        let before = map(vec![(1, line("Button", "Save")), (2, line("Text", "Display is 0"))]);
        let mut display = line("Text", "Display is 42");
        display.state = None;
        let after = map(vec![(2, display), (3, line("Window", "Save As"))]);

        let d = diff(&before, &after, 20);
        assert_eq!(d.added, vec!["[Window] Save As #e3"]);
        assert_eq!(d.removed, vec!["[Button] Save #e1"]);
        assert_eq!(d.changed.len(), 1);
        assert!(d.changed[0].contains("\"Display is 0\" → \"Display is 42\""), "{}", d.changed[0]);
    }

    #[test]
    fn enabled_and_state_flips_are_changes() {
        let mut off = line("CheckBox", "Word wrap");
        off.state = Some("unchecked".into());
        let mut on = off.clone();
        on.state = Some("checked".into());
        let d = diff(&map(vec![(5, off)]), &map(vec![(5, on)]), 20);
        assert!(d.changed[0].contains("unchecked → checked"), "{}", d.changed[0]);

        let mut dead = line("Button", "Undo");
        dead.enabled = false;
        let d = diff(&map(vec![(6, dead)]), &map(vec![(6, line("Button", "Undo"))]), 20);
        assert!(d.changed[0].contains("disabled → enabled"), "{}", d.changed[0]);
    }

    #[test]
    fn long_text_shows_the_part_that_changed() {
        let base = "x".repeat(500);
        let mut a = line("Document", "Text editor");
        a.text = Some(base.clone());
        let mut b = a.clone();
        b.text = Some(format!("{base} hello world"));
        let d = diff(&map(vec![(9, a)]), &map(vec![(9, b)]), 20);
        assert!(d.changed[0].contains("hello world"), "{}", d.changed[0]);
    }

    #[test]
    fn cap_bounds_output_and_counts_the_rest() {
        let before = BTreeMap::new();
        let after = map((1..=30).map(|i| (i, line("ListItem", &format!("row {i}")))).collect());
        let d = diff(&before, &after, 10);
        assert_eq!(d.added.len(), 10);
        assert_eq!(d.omitted, 20);
        assert!(!d.is_empty());
    }

    #[test]
    fn describe_shows_state_and_disabled() {
        let mut l = line("Button", "Memory recall");
        l.enabled = false;
        assert_eq!(describe(4, &l), "[Button] Memory recall #e4 (disabled)");
        let mut e = line("Edit", "File name:");
        e.value = Some("notes.txt".into());
        assert_eq!(describe(8, &e), "[Edit] File name: #e8 (value: notes.txt)");
    }
}

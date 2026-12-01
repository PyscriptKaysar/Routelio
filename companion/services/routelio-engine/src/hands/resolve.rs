//! Find the element the model means when it says a name.
//!
//! # Reason
//! The first version made the model address elements only by ref (`e274`).
//! Measured with the real model on "work out 128 × 46": 1 correct run in 12.
//! The trace showed why — with `One #e274 … Nine #e282` in front of it, the
//! model sent `e282` for "2" and `e281` for "8". The engine clicked exactly
//! what it was sent; the model simply cannot copy ten near-identical opaque
//! numbers reliably. It never once got the *name* wrong.
//!
//! So elements are addressed by what they are called, and the engine does the
//! lookup against the tree it just walked. A ref is still accepted, for the
//! cases a name can't settle. As with windows, a tie is refused, not guessed.

use std::collections::BTreeMap;

use super::diff::{describe, Line};

/// What the model asked to act on.
#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    Ref(u32),
    Name(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Pick {
    One(u32),
    /// Several elements fit — say which, by ref.
    Ambiguous(Vec<u32>),
    /// Nothing fits. Carries the nearest names, to help the next attempt.
    None(Vec<u32>),
}

/// Roles a user can do something to. Used only to break ties: a `[Text]`
/// label and the `[Edit]` it labels often share a name, and the one meant is
/// the one that can be operated.
fn is_actionable(role: &str) -> bool {
    matches!(
        role,
        "Button" | "SplitButton" | "CheckBox" | "RadioButton" | "ComboBox" | "Edit" | "Document" | "Hyperlink"
            | "ListItem" | "TreeItem" | "TabItem" | "MenuItem" | "DataItem" | "Slider" | "Spinner"
    )
}

fn is_text_field(role: &str) -> bool {
    matches!(role, "Edit" | "Document" | "ComboBox" | "Spinner")
}

fn normalise(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Parse `"#e12"` / `"e12"` as a ref, anything else as a name.
pub fn parse_target(raw: &str) -> Target {
    let t = raw.trim();
    let digits = t.strip_prefix("#e").or_else(|| t.strip_prefix("#E"));
    match digits.and_then(|d| d.parse::<u32>().ok()) {
        Some(r) => Target::Ref(r),
        None => Target::Name(t.to_string()),
    }
}

/// Narrow a set of same-named candidates to the one a user would mean.
fn settle(candidates: Vec<u32>, lines: &BTreeMap<u32, Line>, for_text: bool) -> Pick {
    if candidates.len() <= 1 {
        return candidates.first().map(|r| Pick::One(*r)).unwrap_or(Pick::None(Vec::new()));
    }
    let keep = |pred: &dyn Fn(&Line) -> bool| -> Vec<u32> {
        candidates.iter().copied().filter(|r| lines.get(r).map(pred).unwrap_or(false)).collect()
    };
    // Typing goes into a field; anything else into something operable.
    if for_text {
        let fields = keep(&|l| is_text_field(&l.role));
        if fields.len() == 1 {
            return Pick::One(fields[0]);
        }
    }
    let operable = keep(&|l| is_actionable(&l.role));
    // Reason: Calculator lists "Functions" twice — the list row and the
    // button inside it — and refusing that tie cost the agent a retry by
    // ref every time (21 Nov). A row and a button of the same name are one
    // control drawn twice; the button is what a click means. Two rows, or
    // two buttons, stay a real tie (Calculator's two "Miles" unit lists).
    if operable.len() == 2 {
        let roles: Vec<&str> = operable.iter().map(|r| lines[r].role.as_str()).collect();
        if let [a, b] = roles[..] {
            match (a, b) {
                ("ListItem", "Button") => return Pick::One(operable[1]),
                ("Button", "ListItem") => return Pick::One(operable[0]),
                _ => {}
            }
        }
    }
    match operable.len() {
        1 => Pick::One(operable[0]),
        0 => Pick::Ambiguous(candidates),
        _ => {
            // Reason: a disabled twin (a greyed-out toolbar copy of a menu
            // item) shouldn't make the enabled one unreachable.
            let enabled: Vec<u32> = operable.iter().copied().filter(|r| lines[r].enabled).collect();
            if enabled.len() == 1 {
                Pick::One(enabled[0])
            } else {
                Pick::Ambiguous(operable)
            }
        }
    }
}

/// Resolve a name against the window's current elements.
///
/// Exact name first (ignoring case and spacing). Only if nothing matches
/// exactly is a looser match tried — the name as a whole-word prefix, so
/// "Bold" finds "Bold (Ctrl+B)" — and only among operable elements.
pub fn pick(lines: &BTreeMap<u32, Line>, name: &str, role: Option<&str>, for_text: bool) -> Pick {
    let wanted = normalise(name);
    if wanted.is_empty() {
        return Pick::None(Vec::new());
    }
    let role_ok = |l: &Line| role.map(|r| l.role.eq_ignore_ascii_case(r)).unwrap_or(true);
    let named = |l: &Line| l.name.as_deref().map(normalise).unwrap_or_default();

    let exact: Vec<u32> = lines.iter().filter(|(_, l)| role_ok(l) && named(l) == wanted).map(|(r, _)| *r).collect();
    if !exact.is_empty() {
        return settle(exact, lines, for_text);
    }

    let prefix: Vec<u32> = lines
        .iter()
        .filter(|(_, l)| {
            let n = named(l);
            role_ok(l)
                && is_actionable(&l.role)
                && n.starts_with(&wanted)
                // whole-word boundary: "Six" must not match "Sixteen"
                && n[wanted.len()..].chars().next().map(|c| !c.is_alphanumeric()).unwrap_or(true)
        })
        .map(|(r, _)| *r)
        .collect();
    if !prefix.is_empty() {
        return settle(prefix, lines, for_text);
    }

    // Nothing. Offer the names that share a word, so the retry can be exact.
    let words: Vec<&str> = wanted.split(' ').filter(|w| w.len() > 2).collect();
    let near: Vec<u32> = lines
        .iter()
        .filter(|(_, l)| {
            let n = named(l);
            !n.is_empty() && is_actionable(&l.role) && words.iter().any(|w| n.contains(w))
        })
        .map(|(r, _)| *r)
        .take(6)
        .collect();
    Pick::None(near)
}

/// A refusal sentence for a name that couldn't be resolved to one element.
pub fn explain(pick: &Pick, name: &str, lines: &BTreeMap<u32, Line>) -> String {
    let list = |refs: &[u32]| -> String {
        refs.iter().filter_map(|r| lines.get(r).map(|l| describe(*r, l))).collect::<Vec<_>>().join("; ")
    };
    match pick {
        Pick::One(_) => String::new(),
        Pick::Ambiguous(refs) => format!(
            "\"{name}\" fits more than one element: {}. Nothing was done — pass the one you mean as its #ref.",
            list(refs)
        ),
        Pick::None(near) if near.is_empty() => format!(
            "There is no element named \"{name}\" in this window. Nothing was done — read the window live and use a name exactly as it appears."
        ),
        Pick::None(near) => format!(
            "There is no element named \"{name}\" in this window. Closest: {}. Nothing was done.",
            list(near)
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(role: &str, name: &str, enabled: bool) -> Line {
        Line { role: role.into(), name: Some(name.into()), value: None, text: None, enabled, state: None, format: None }
    }

    fn keypad() -> BTreeMap<u32, Line> {
        let names = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
        let mut m: BTreeMap<u32, Line> = names.iter().enumerate().map(|(i, n)| (273 + i as u32, line("Button", n, true))).collect();
        m.insert(268, line("Button", "Multiply by", true));
        m.insert(260, line("Text", "Display is 0", true));
        m.insert(250, line("Window", "Calculator", true));
        m.insert(251, line("Text", "Calculator", true));
        m
    }

    #[test]
    fn a_row_and_the_button_inside_it_mean_the_button() {
        // Calculator's "Functions": [ListItem] Functions + [Button] Functions.
        let mut m = BTreeMap::new();
        m.insert(697, line("ListItem", "Functions", true));
        m.insert(698, line("Button", "Functions", true));
        assert_eq!(pick(&m, "Functions", None, false), Pick::One(698));
    }

    #[test]
    fn two_rows_of_the_same_name_stay_a_tie() {
        // Calculator's converter: one "Miles" in each of the two unit lists.
        let mut m = BTreeMap::new();
        m.insert(2831, line("ListItem", "Miles", true));
        m.insert(2859, line("ListItem", "Miles", true));
        assert_eq!(pick(&m, "Miles", None, false), Pick::Ambiguous(vec![2831, 2859]));
    }

    #[test]
    fn a_name_finds_its_button_whatever_the_ref_numbers_are() {
        // The failure this replaces: with One=#e274…Nine=#e282 the model sent
        // e282 for "2". Asked for "Two", there is nothing to miscopy.
        let k = keypad();
        assert_eq!(pick(&k, "Two", None, false), Pick::One(275));
        assert_eq!(pick(&k, "eight", None, false), Pick::One(281));
        assert_eq!(pick(&k, "  Multiply   by ", None, false), Pick::One(268));
    }

    #[test]
    fn refs_are_still_accepted() {
        assert_eq!(parse_target("#e12"), Target::Ref(12));
        assert_eq!(parse_target("Two"), Target::Name("Two".into()));
        // A bare "e12" is a name — an element may really be called that.
        assert_eq!(parse_target("e12"), Target::Name("e12".into()));
    }

    #[test]
    fn a_label_and_its_field_resolve_to_the_field() {
        let mut m = BTreeMap::new();
        m.insert(1, line("Text", "Customer name", true));
        m.insert(2, line("Edit", "Customer name", true));
        assert_eq!(pick(&m, "Customer name", None, true), Pick::One(2));
        assert_eq!(pick(&m, "Customer name", None, false), Pick::One(2));
    }

    #[test]
    fn two_operable_elements_with_one_name_are_not_guessed_between() {
        let mut m = BTreeMap::new();
        m.insert(1, line("Button", "Delete", true));
        m.insert(2, line("Button", "Delete", true));
        assert_eq!(pick(&m, "Delete", None, false), Pick::Ambiguous(vec![1, 2]));
        let msg = explain(&pick(&m, "Delete", None, false), "Delete", &m);
        assert!(msg.contains("#e1") && msg.contains("#e2"), "{msg}");
    }

    #[test]
    fn a_disabled_twin_does_not_block_the_enabled_one() {
        let mut m = BTreeMap::new();
        m.insert(1, line("MenuItem", "Save", false));
        m.insert(2, line("Button", "Save", true));
        assert_eq!(pick(&m, "Save", None, false), Pick::One(2));
    }

    #[test]
    fn role_narrows_the_search() {
        let mut m = BTreeMap::new();
        m.insert(1, line("Button", "Category", true));
        m.insert(2, line("ComboBox", "Category", true));
        assert_eq!(pick(&m, "Category", Some("combobox"), false), Pick::One(2));
    }

    #[test]
    fn a_prefix_matches_only_at_a_word_boundary_and_only_if_nothing_is_exact() {
        let mut m = BTreeMap::new();
        m.insert(1, line("Button", "Bold (Ctrl+B)", true));
        m.insert(2, line("Button", "Sixteen", true));
        assert_eq!(pick(&m, "Bold", None, false), Pick::One(1));
        assert!(matches!(pick(&m, "Six", None, false), Pick::None(_)));
    }

    #[test]
    fn a_missing_name_offers_the_closest_ones() {
        let k = keypad();
        match pick(&k, "Multiply", None, false) {
            Pick::One(r) => assert_eq!(r, 268), // prefix of "Multiply by"
            other => panic!("{other:?}"),
        }
        let p = pick(&k, "Do multiply", None, false);
        assert!(matches!(&p, Pick::None(near) if near.contains(&268)), "{p:?}");
        assert!(explain(&p, "Do multiply", &k).contains("Multiply by"));
    }
}

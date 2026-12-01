//! Enter a value — "128", "INV-0042", "Acme Steel" — as one step.
//!
//! # Reason
//! Typing a number used to mean listing one button per character. To enter
//! 99,000,000 the model had to write "Nine", "Nine" and then six identical
//! "Zero"s — and in the founder's test it wrote seven. Counting a run of
//! identical items is something language models are reliably bad at, in any
//! app. So a value travels as a value, and the engine turns it into presses.
//!
//! How it is entered, first that works:
//! 1. **Into a named field** — the field's text is set directly (background,
//!    read back to confirm).
//! 2. **On a keypad** — if every character has a button for it (named after
//!    the character, or spelled out: "7" / "Seven"), those buttons are pressed
//!    in order through UI Automation (background).
//! 3. **By keyboard** — typed into the window (borrows the foreground briefly).

use std::collections::BTreeMap;

use super::act::{self, ActRequest, ActionKind, KeyInput, Status};
use super::diff::{Changes, Line};
use super::input::FocusLoan;
use super::resolve::{self, Pick, Target};
use super::sequence::{first_effect, StepResult};
use super::snapshot::Registry;

/// Names a keypad commonly gives the button for a character.
///
/// Reason: English UIs label keypad buttons either with the character itself
/// ("7") or spelled out ("Seven", as Windows Calculator does). Other
/// languages fall through to typing, which still works.
fn keypad_names(c: char) -> Vec<String> {
    let spelled = match c {
        '0' => Some("Zero"),
        '1' => Some("One"),
        '2' => Some("Two"),
        '3' => Some("Three"),
        '4' => Some("Four"),
        '5' => Some("Five"),
        '6' => Some("Six"),
        '7' => Some("Seven"),
        '8' => Some("Eight"),
        '9' => Some("Nine"),
        '.' => Some("Decimal separator"),
        _ => None,
    };
    let mut names = vec![c.to_string()];
    if let Some(s) = spelled {
        names.push(s.to_string());
    }
    if c == '.' {
        names.extend(["Decimal".to_string(), "Decimal point".to_string(), "Point".to_string()]);
    }
    names
}

/// The button to press for each character, or `None` if any character has no
/// single, enabled button. Pure, so it is unit-tested.
pub fn keypad_plan(lines: &BTreeMap<u32, Line>, value: &str) -> Option<Vec<u32>> {
    if value.is_empty() {
        return None;
    }
    let mut plan = Vec::new();
    for c in value.chars() {
        let found = keypad_names(c).iter().find_map(|name| match resolve::pick(lines, name, Some("Button"), false) {
            // Reason: exact names only — the prefix fallback in `pick` would
            // let "1" match "1/x".
            Pick::One(r) if lines[&r].name.as_deref().map(|n| n.eq_ignore_ascii_case(name)).unwrap_or(false) && lines[&r].enabled => Some(r),
            _ => None,
        })?;
        plan.push(found);
    }
    Some(plan)
}

fn step(value: &str, target: Option<String>, status: Status, summary: String, method: Option<String>, foreground: bool, effect: Option<String>) -> StepResult {
    StepResult { requested: value.to_string(), target, status, summary, method, foreground, effect }
}

/// Enter `value`, into `into` if given, else on the window's keypad or keyboard.
pub fn run(reg: &mut Registry, loan: &mut Option<FocusLoan>, hwnd: isize, into: Option<&Target>, value: &str) -> StepResult {
    let lines = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();

    // 1. A named field.
    if let Some(target) = into {
        let picked = match target {
            Target::Ref(r) if lines.contains_key(r) => Ok(*r),
            Target::Ref(r) => Err(format!("#e{r} is not an element of this window right now.")),
            Target::Name(name) => match resolve::pick(&lines, name, None, true) {
                Pick::One(r) => Ok(r),
                other => Err(resolve::explain(&other, name, &lines)),
            },
        };
        return match picked {
            Err(why) => step(value, None, Status::Refused, why, None, false, None),
            Ok(r) => {
                let req = ActRequest { r, kind: ActionKind::SetText, text: Some(value.to_string()), replace: true };
                let res = act::act(reg, loan, req);
                step(value, res.target, res.status, res.summary, res.method, res.foreground, first_effect(&res.changes))
            }
        };
    }

    // 2. A keypad.
    if let Some(plan) = keypad_plan(&lines, value) {
        let mut last: Option<Changes> = None;
        let mut any_change = false;
        for (r, c) in plan.into_iter().zip(value.chars()) {
            let res = act::act(reg, loan, ActRequest { r, kind: ActionKind::Click, text: None, replace: false });
            if matches!(res.status, Status::Refused | Status::Failed) {
                return step(
                    value,
                    Some("keypad".to_string()),
                    res.status,
                    format!("Stopped while pressing \"{c}\": {}", res.summary),
                    res.method,
                    res.foreground,
                    None,
                );
            }
            any_change |= !res.changes.is_empty();
            last = Some(res.changes);
        }
        let effect = last.as_ref().and_then(first_effect);
        // Reason: one key can legitimately change nothing ("0" on a display
        // already showing 0) — the value as a whole is judged.
        let (status, summary) = if any_change {
            (Status::Ok, format!("Entered {value} on the window's keypad."))
        } else {
            (Status::NoChange, format!("Pressed the keypad buttons for {value}, but the window did not change."))
        };
        return step(value, Some("keypad".to_string()), status, summary, Some("keypad".to_string()), false, effect);
    }

    // 3. The keyboard.
    let res = act::send_keys(reg, loan, hwnd, KeyInput::Text(value.to_string()));
    step(value, Some("keyboard".to_string()), res.status, res.summary, res.method, res.foreground, first_effect(&res.changes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(role: &str, name: &str, enabled: bool) -> Line {
        Line { role: role.into(), name: Some(name.into()), value: None, text: None, enabled, state: None, format: None }
    }

    fn calculator() -> BTreeMap<u32, Line> {
        let mut m = BTreeMap::new();
        for (i, n) in ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"].iter().enumerate() {
            m.insert(40 + i as u32, line("Button", n, true));
        }
        m.insert(60, line("Button", "Decimal separator", true));
        m.insert(61, line("Button", "Reciprocal", true));
        m.insert(14, line("Text", "Display is 0", true));
        m
    }

    #[test]
    fn a_number_becomes_its_buttons_in_order() {
        // The founder's failure: 99,000,000 with one Zero too many. As a
        // value there is nothing to count.
        assert_eq!(keypad_plan(&calculator(), "99000000"), Some(vec![49, 49, 40, 40, 40, 40, 40, 40]));
        assert_eq!(keypad_plan(&calculator(), "12.5"), Some(vec![41, 42, 60, 45]));
    }

    #[test]
    fn buttons_named_after_the_digit_work_too() {
        let mut pad = BTreeMap::new();
        for d in 0..10u32 {
            pad.insert(d, line("Button", &d.to_string(), true));
        }
        assert_eq!(keypad_plan(&pad, "307"), Some(vec![3, 0, 7]));
    }

    #[test]
    fn no_keypad_means_no_plan() {
        // Letters have no Calculator button: fall through to the keyboard.
        assert_eq!(keypad_plan(&calculator(), "INV-7"), None);
        assert_eq!(keypad_plan(&calculator(), ""), None);
        let mut form = BTreeMap::new();
        form.insert(1, line("Edit", "Customer name", true));
        assert_eq!(keypad_plan(&form, "42"), None);
    }

    #[test]
    fn a_disabled_key_means_no_plan() {
        let mut c = calculator();
        c.insert(45, line("Button", "Five", false));
        assert_eq!(keypad_plan(&c, "55"), None);
    }

    #[test]
    fn a_digit_does_not_match_a_longer_label() {
        let mut m = BTreeMap::new();
        m.insert(1, line("Button", "1/x", true));
        assert_eq!(keypad_plan(&m, "1"), None);
    }
}

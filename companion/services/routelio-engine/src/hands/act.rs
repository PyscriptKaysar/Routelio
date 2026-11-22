//! Act on a ref, then look again and say what actually happened.
//!
//! # Reason
//! Every action ends in exactly one of six outcomes, and "it probably
//! worked" isn't one of them:
//!
//! | status        | meaning                                                   |
//! |---------------|-----------------------------------------------------------|
//! | `ok`          | delivered, and the expected effect (or a change) was seen  |
//! | `unconfirmed` | delivered, window changed, but not in the expected way     |
//! | `sent`        | keys delivered; nothing visible changed (often fine)       |
//! | `no_change`   | delivered, but the window is exactly as it was             |
//! | `refused`     | not attempted — disabled, stale, read-only, user is busy   |
//! | `failed`      | attempted and errored                                      |

use std::collections::{BTreeMap, HashSet};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use uiautomation::UIElement;

use super::diff::{self, Changes, Line};
use super::input::{self, FocusLoan, MouseClick};
use super::keys;
use super::popup::{self, settle_loan};
use super::snapshot::Registry;
use super::strategy::{self, Delivered, Expect, Step, Stop};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionKind {
    Click,
    /// Activate / open — a double-click's meaning (open a file, follow a link).
    Open,
    RightClick,
    Expand,
    Collapse,
    Select,
    Toggle,
    SetText,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Ok,
    Unconfirmed,
    Sent,
    NoChange,
    Refused,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActResult {
    pub status: Status,
    /// One plain sentence: what happened. Written to be relayed to the user.
    pub summary: String,
    pub method: Option<String>,
    /// True when the real keyboard/mouse and the foreground were used.
    pub foreground: bool,
    pub target: Option<String>,
    pub window: Option<String>,
    pub changes: Changes,
    pub took_ms: u64,
}

impl ActResult {
    pub fn stopped(status: Status, summary: impl Into<String>, target: Option<String>, window: Option<String>) -> Self {
        ActResult {
            status,
            summary: summary.into(),
            method: None,
            foreground: false,
            target,
            window,
            changes: Changes::default(),
            took_ms: 0,
        }
    }
}

/// Max diff lines per list. Enough to see a dialog appear; not enough for a
/// page load to flood the model's context.
const DIFF_CAP: usize = 25;
/// How long to keep looking for an effect before calling it "no change".
const SETTLE_MS: u64 = 1500;
/// A "before" older than this is re-taken, so changes that happened between
/// the model's look and its action aren't credited to the action.
const BEFORE_MAX_AGE: Duration = Duration::from_millis(1500);

struct Observed {
    changes: Changes,
    confirmed: Option<bool>,
    window_closed: bool,
}

fn check(el: &UIElement, expect: &Expect) -> Option<bool> {
    match expect {
        Expect::Change => None,
        Expect::ToggleFlippedFrom(before) => Some(strategy::toggle_state(el) != *before),
        Expect::Selected => strategy::is_selected(el),
        Expect::Expanded(want) => strategy::is_expanded(el).map(|now| now == *want),
        Expect::Text { .. } => strategy::read_text(el).map(|now| strategy::text_matches(&now, expect)),
    }
}

/// Look at the window again until the expected effect shows up or time runs out.
fn observe(
    reg: &mut Registry,
    hwnd: isize,
    before: &BTreeMap<u32, Line>,
    windows_before: &HashSet<isize>,
    target: Option<(u32, &UIElement)>,
    expect: &Expect,
) -> Observed {
    let deadline = Instant::now() + Duration::from_millis(SETTLE_MS);
    std::thread::sleep(Duration::from_millis(120));

    let mut changes = Changes::default();
    let mut confirmed: Option<bool> = None;
    loop {
        if !input::is_window(hwnd) {
            return Observed { changes, confirmed, window_closed: true };
        }
        let walk_ms = match reg.snapshot(hwnd, None) {
            Ok(s) => s.took_ms,
            Err(_) => break,
        };
        let after = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();
        changes = diff::diff(before, &after, DIFF_CAP);
        // Reason: check the element the *new* look found for this ref, not
        // the pointer from before the action. On MSAA-bridged controls
        // (WinForms) the old pointer keeps answering with its old state — a
        // check box that did flip was reported as "did NOT change".
        confirmed = target.and_then(|(r, old)| {
            let live = reg.locate(r).map(|(_, e)| e.clone());
            check(live.as_ref().unwrap_or(old), expect)
        });

        let seen = match expect {
            Expect::Change => !changes.is_empty(),
            _ => confirmed == Some(true),
        };
        if seen {
            // Reason: effects cascade (a button enables, then a total
            // updates). One more look catches the tail — but only when the
            // window is cheap to walk.
            if walk_ms < 250 {
                std::thread::sleep(Duration::from_millis(150));
                if reg.snapshot(hwnd, None).is_ok() {
                    let after = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();
                    changes = diff::diff(before, &after, DIFF_CAP);
                }
            }
            break;
        }
        if Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    // Reason: an action can open a window that isn't owned by the target at
    // all (a link opening a browser, a file opening its app). It's invisible
    // to the target's tree, so list it here.
    for (h, title) in input::visible_windows() {
        if !windows_before.contains(&h) && h != hwnd && input::root_owner(h) != hwnd {
            changes.added.push(format!("[Window] {title} (a new window opened)"));
        }
    }

    Observed { changes, confirmed, window_closed: false }
}

fn expectation_text(expect: &Expect, confirmed: Option<bool>) -> Option<String> {
    let yes = confirmed == Some(true);
    Some(match expect {
        Expect::Change => return None,
        Expect::ToggleFlippedFrom(_) => if yes { "its checked state flipped" } else { "its checked state did NOT change" }.to_string(),
        Expect::Selected => if yes { "it is now selected" } else { "it is NOT selected" }.to_string(),
        Expect::Expanded(true) => if yes { "it is now expanded" } else { "it did NOT expand" }.to_string(),
        Expect::Expanded(false) => if yes { "it is now collapsed" } else { "it did NOT collapse" }.to_string(),
        Expect::Text { .. } => if yes { "the field now holds the text" } else { "the field does NOT hold the text that was sent" }.to_string(),
    })
}

/// A tick the engine confirmed flipped, when the diff can't show it.
///
/// # Reason
/// Ticking Notepad's Word wrap closes its menu, so the item — and its new
/// state — is gone from the window before the next look. The flip WAS
/// confirmed on the element; without this line the step's effect read "S"
/// (a key-tip badge) and the result check couldn't confirm a correct job. Pure.
pub fn confirmed_flip(expect: &Expect, confirmed: Option<bool>, target: Option<&str>, changes: &Changes) -> Option<String> {
    let (Expect::ToggleFlippedFrom(Some(was)), Some(true), Some(t)) = (expect, confirmed, target) else {
        return None;
    };
    let head = t.split(" (").next().unwrap_or(t);
    if changes.changed.iter().any(|l| l.starts_with(head)) {
        return None;
    }
    let (from, to) = if *was { ("checked", "unchecked") } else { ("unchecked", "checked") };
    Some(format!("{head}: {from} → {to}"))
}

/// Turn "what was delivered" + "what was observed" into the final verdict.
/// Pure, so the honesty rules can be unit-tested without a desktop.
pub fn verdict(expect: &Expect, confirmed: Option<bool>, changed: bool, window_closed: bool, keys_only: bool) -> (Status, String) {
    if window_closed {
        return (Status::Ok, "Delivered — the window closed.".to_string());
    }
    let note = expectation_text(expect, confirmed);
    match (confirmed, changed) {
        (Some(true), _) => (Status::Ok, format!("Confirmed: {}.", note.unwrap_or_default())),
        (Some(false), true) => (
            Status::Unconfirmed,
            format!("Delivered and the window changed, but {}. Do not report this as done without checking the changes below.", note.unwrap_or_default()),
        ),
        (None, true) => (Status::Ok, "Delivered — the window changed (see below).".to_string()),
        (_, false) if keys_only => (
            Status::Sent,
            "Keys were sent; nothing visible changed in the window. That can be normal (e.g. a copy), but it is not proof of an effect.".to_string(),
        ),
        // Reason: "no change" is what was observed; "it failed" would be a
        // guess. Pressing 9 on a calculator already showing 9 changes
        // nothing visible and still worked. So: say what was seen, forbid
        // both the false "done" and the blind retry.
        (_, false) => (
            Status::NoChange,
            match note {
                Some(n) => format!("Delivered, but {n} and nothing else in the window changed. Do not report this as done."),
                None => "Delivered, but nothing in the window changed. Either it had no effect, or the result looks identical to before. Do not report it as done and do not blindly repeat it — check the window state first.".to_string(),
            },
        ),
    }
}

/// Make sure the session's stored snapshot is recent enough to be a fair "before".
fn fresh_before(reg: &mut Registry, hwnd: isize) -> Result<BTreeMap<u32, Line>, String> {
    let stale = reg.session(hwnd).map(|s| s.taken_at.elapsed() > BEFORE_MAX_AGE).unwrap_or(true);
    if stale {
        reg.snapshot(hwnd, None)?;
    }
    Ok(reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default())
}

fn finish(
    reg: &mut Registry,
    loan: &mut Option<FocusLoan>,
    hwnd: isize,
    before: &BTreeMap<u32, Line>,
    windows_before: &HashSet<isize>,
    target_el: Option<(u32, &UIElement)>,
    delivered: Delivered,
    keys_only: bool,
    target: Option<String>,
    window: Option<String>,
    started: Instant,
) -> ActResult {
    let mut seen = observe(reg, hwnd, before, windows_before, target_el, &delivered.expect);
    settle_loan(loan, &seen.changes);
    if let Some(line) = confirmed_flip(&delivered.expect, seen.confirmed, target.as_deref(), &seen.changes) {
        seen.changes.changed.insert(0, line);
    }

    let (status, mut summary) = verdict(
        &delivered.expect,
        seen.confirmed,
        !seen.changes.is_empty(),
        seen.window_closed,
        keys_only,
    );
    if delivered.pending {
        summary.push_str(" (The app is still busy with this action — usually a dialog waiting for an answer.)");
    }
    ActResult {
        status,
        summary,
        method: Some(delivered.method.to_string()),
        foreground: delivered.foreground,
        target,
        window,
        changes: seen.changes,
        took_ms: started.elapsed().as_millis() as u64,
    }
}

/// A background click "opened" a menu that never appeared (see popup.rs):
/// close it again, bring the window forward, and open it once more. The
/// foreground stays borrowed while the menu is open, so the next click can
/// pick an item; it is handed back when the menu closes or the task ends.
#[allow(clippy::too_many_arguments)]
fn reopen_in_front(
    reg: &mut Registry,
    loan: &mut Option<FocusLoan>,
    hwnd: isize,
    el: &UIElement,
    r: u32,
    kind: ActionKind,
    before: &BTreeMap<u32, Line>,
    windows_before: &HashSet<isize>,
    background_result: ActResult,
    target: Option<String>,
    window: Option<String>,
    started: Instant,
) -> ActResult {
    let _ = strategy::run_steps(el, &[Step::Collapse]);
    std::thread::sleep(Duration::from_millis(150));
    if strategy::borrow_foreground(hwnd, loan).is_err() {
        return background_result;
    }
    std::thread::sleep(Duration::from_millis(80));
    let plan: &[Step] = if kind == ActionKind::Expand { &[Step::Expand] } else { &[Step::Invoke, Step::Expand] };
    match strategy::run_steps(el, plan) {
        Ok(mut delivered) => {
            delivered.foreground = true;
            delivered.method = "opened with the window brought forward (its menus don't open in the background)";
            finish(reg, loan, hwnd, before, windows_before, Some((r, el)), delivered, false, target, window, started)
        }
        Err(_) => {
            settle_loan(loan, &Changes::default());
            background_result
        }
    }
}

pub struct ActRequest {
    pub r: u32,
    pub kind: ActionKind,
    pub text: Option<String>,
    pub replace: bool,
}

pub fn act(reg: &mut Registry, loan: &mut Option<FocusLoan>, req: ActRequest) -> ActResult {
    let started = Instant::now();
    let r = req.r;

    let Some(hwnd) = reg.home_of(r) else {
        return ActResult::stopped(
            Status::Refused,
            format!("e{r} is not a ref from a current look at any window. Read the window again with live: true and use a ref from that result."),
            None,
            None,
        );
    };
    let before = match fresh_before(reg, hwnd) {
        Ok(b) => b,
        Err(e) => return ActResult::stopped(Status::Refused, format!("Could not read the window before acting: {e}"), None, None),
    };
    // Reason: re-locate *after* the fresh look — if the element vanished in
    // the meantime, acting on a remembered pointer would hit a dead control.
    let Some((session, el)) = reg.locate(r) else {
        return ActResult::stopped(
            Status::Refused,
            format!("e{r} no longer exists in that window — the screen changed since you looked. Read the window again."),
            None,
            reg.session(hwnd).map(|s| s.title.clone()),
        );
    };
    let el = el.clone();
    let window = Some(session.title.clone());
    let line = session.lines.get(&r).cloned();
    let target = line.as_ref().map(|l| diff::describe(r, l));
    let role = line.map(|l| l.role).unwrap_or_default();

    if !el.is_enabled().unwrap_or(true) {
        return ActResult::stopped(
            Status::Refused,
            "That element is disabled (greyed out), so it was not touched. Nothing was done.",
            target,
            window,
        );
    }

    let windows_before: HashSet<isize> = input::visible_windows().into_iter().map(|(h, _)| h).collect();

    let attempt: Result<Delivered, Stop> = match req.kind {
        ActionKind::SetText => match req.text.as_deref() {
            Some(text) => strategy::set_text(&el, hwnd, text, req.replace, loan),
            None => Err(Stop::Failed("set_text needs text".to_string())),
        },
        ActionKind::RightClick => match el.show_context_menu() {
            Ok(()) => Ok(Delivered { method: "context menu", foreground: false, pending: false, expect: Expect::Change }),
            Err(_) => strategy::mouse_fallback(&el, hwnd, MouseClick::Right, loan),
        },
        kind => {
            let (plan, mouse): (&[Step], Option<MouseClick>) = match kind {
                ActionKind::Click => (strategy::click_plan(&role), Some(MouseClick::Left)),
                ActionKind::Open => (strategy::OPEN_PLAN, Some(MouseClick::Double)),
                ActionKind::Expand => (&[Step::Expand], None),
                ActionKind::Collapse => (&[Step::Collapse], None),
                ActionKind::Select => (&[Step::Select], None),
                _ => (&[Step::Toggle], None),
            };
            match strategy::run_steps(&el, plan) {
                Ok(d) => Ok(d),
                Err(pattern_error) => match mouse {
                    Some(click) => strategy::mouse_fallback(&el, hwnd, click, loan),
                    None => Err(match pattern_error {
                        Some(e) => Stop::Failed(e),
                        None => Stop::Refused(format!("this {role} can't be {}", match kind {
                            ActionKind::Expand => "expanded",
                            ActionKind::Collapse => "collapsed",
                            ActionKind::Select => "selected",
                            _ => "toggled",
                        })),
                    }),
                },
            }
        }
    };

    match attempt {
        Ok(delivered) => {
            let background = !delivered.foreground;
            let result = finish(reg, loan, hwnd, &before, &windows_before, Some((r, &el)), delivered, false, target.clone(), window.clone(), started);
            let live = reg.locate(r).map(|(_, e)| e.clone()).unwrap_or_else(|| el.clone());
            let opening = matches!(req.kind, ActionKind::Click | ActionKind::Expand);
            let result = if background && opening && popup::opened_nothing(&role, strategy::is_expanded(&live), &result.changes) {
                reopen_in_front(reg, loan, hwnd, &live, r, req.kind, &before, &windows_before, result, target, window, started)
            } else {
                result
            };
            popup::note_if_open(reg, hwnd, &role, &live);
            result
        }
        Err(stop) => {
            settle_loan(loan, &Changes::default());
            let (status, why) = match stop {
                Stop::Refused(w) => (Status::Refused, format!("Not done: {w}.")),
                Stop::Failed(w) => (Status::Failed, format!("Failed: {w}.")),
            };
            ActResult::stopped(status, why.replace("..", "."), target, window)
        }
    }
}

/// What to send to a window's focused control.
pub enum KeyInput {
    Combo(String),
    Text(String),
}

/// Keyboard input to a whole window. Always foreground tier — keystrokes go
/// to whatever is in front, so the foreground is borrowed and given back.
pub fn send_keys(reg: &mut Registry, loan: &mut Option<FocusLoan>, hwnd: isize, what: KeyInput) -> ActResult {
    let started = Instant::now();
    let window = Some(input::window_title(hwnd));

    let combo = match &what {
        KeyInput::Combo(k) => match keys::parse_combo(k) {
            Ok(c) => Some(c),
            Err(e) => return ActResult::stopped(Status::Failed, format!("Failed: {e}."), None, window),
        },
        KeyInput::Text(_) => None,
    };
    let before = match fresh_before(reg, hwnd) {
        Ok(b) => b,
        Err(e) => return ActResult::stopped(Status::Refused, format!("Could not read the window before acting: {e}"), None, window),
    };
    let windows_before: HashSet<isize> = input::visible_windows().into_iter().map(|(h, _)| h).collect();

    if let Err(stop) = strategy::borrow_foreground(hwnd, loan) {
        let (status, why) = match stop {
            Stop::Refused(w) => (Status::Refused, format!("Not done: {w}")),
            Stop::Failed(w) => (Status::Failed, format!("Failed: {w}.")),
        };
        return ActResult::stopped(status, why, None, window);
    }
    std::thread::sleep(Duration::from_millis(60));

    let (sent, label, keys_only) = match (&what, combo) {
        (KeyInput::Combo(k), Some(c)) => (input::send_combo(&c), format!("key {k}"), true),
        (KeyInput::Text(t), _) => (input::send_text(t), format!("{} typed characters", t.chars().count()), false),
        _ => (Err("nothing to send".to_string()), String::new(), true),
    };
    if let Err(e) = sent {
        settle_loan(loan, &Changes::default());
        return ActResult::stopped(Status::Failed, format!("Failed: {e}."), Some(label), window);
    }

    let delivered = Delivered { method: "keyboard", foreground: true, pending: false, expect: Expect::Change };
    finish(reg, loan, hwnd, &before, &windows_before, None, delivered, keys_only, Some(label), window, started)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_confirmed_flip_is_written_down_when_the_menu_took_it_away() {
        let line = confirmed_flip(&Expect::ToggleFlippedFrom(Some(true)), Some(true), Some("[MenuItem] Word wrap #e518 (checked)"), &Changes::default());
        assert_eq!(line.as_deref(), Some("[MenuItem] Word wrap #e518: checked → unchecked"));
        // Already in the diff: not added twice. Not confirmed: never claimed.
        let mut c = Changes::default();
        c.changed.push("[CheckBox] Urgent #e6: unchecked → checked".into());
        assert_eq!(confirmed_flip(&Expect::ToggleFlippedFrom(Some(false)), Some(true), Some("[CheckBox] Urgent #e6 (unchecked)"), &c), None);
        assert_eq!(confirmed_flip(&Expect::ToggleFlippedFrom(Some(true)), Some(false), Some("[MenuItem] Word wrap #e518"), &Changes::default()), None);
    }

    #[test]
    fn a_click_that_changes_nothing_is_never_ok() {
        let (status, summary) = verdict(&Expect::Change, None, false, false, false);
        assert_eq!(status, Status::NoChange);
        assert!(summary.contains("Do not report it as done"));
    }

    #[test]
    fn a_click_that_changes_the_window_is_ok() {
        assert_eq!(verdict(&Expect::Change, None, true, false, false).0, Status::Ok);
    }

    #[test]
    fn a_toggle_that_did_not_flip_is_not_done() {
        let (status, summary) = verdict(&Expect::ToggleFlippedFrom(Some(false)), Some(false), false, false, false);
        assert_eq!(status, Status::NoChange);
        assert!(summary.contains("did NOT change"), "{summary}");
    }

    #[test]
    fn a_confirmed_postcondition_is_ok_even_if_nothing_else_moved() {
        let (status, summary) = verdict(&Expect::Selected, Some(true), false, false, false);
        assert_eq!(status, Status::Ok);
        assert!(summary.starts_with("Confirmed"));
    }

    #[test]
    fn text_that_did_not_land_is_flagged_even_when_the_window_changed() {
        let expect = Expect::Text { wanted: "hello".into(), appended: None };
        let (status, summary) = verdict(&expect, Some(false), true, false, false);
        assert_eq!(status, Status::Unconfirmed);
        assert!(summary.contains("does NOT hold"), "{summary}");
    }

    #[test]
    fn keys_with_no_visible_change_are_sent_not_ok() {
        assert_eq!(verdict(&Expect::Change, None, false, false, true).0, Status::Sent);
        assert_eq!(verdict(&Expect::Change, None, true, false, true).0, Status::Ok);
    }

    #[test]
    fn closing_the_window_counts_as_an_effect() {
        assert_eq!(verdict(&Expect::Change, None, false, true, false).0, Status::Ok);
    }
}

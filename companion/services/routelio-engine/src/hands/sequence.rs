//! Several actions on one window, in order, in one request.
//!
//! # Reason
//! To key "128 × 46 =" the model used to make seven separate tool calls — and
//! it sent them all at once, as one blind batch, never seeing a result before
//! committing to the next click. Traced on a longer sum: 22 calls in a single
//! turn, nine of them "Zero" in a row, display 1,000,000,000. A step that
//! went wrong couldn't stop the ones queued behind it.
//!
//! A sequence is one call. The engine runs the steps in order, resolves each
//! name against the window as it is *at that moment*, and stops dead at the
//! first step that is refused or fails — the rest are reported as not
//! attempted. It is also several times faster: one model round-trip instead
//! of one per button.

use std::time::Instant;

use serde::Serialize;

use super::act::{self, ActRequest, ActionKind, Status};
use super::diff::{self, Changes};
use super::enter;
use super::input::{self, FocusLoan};
use super::resolve::{self, Pick, Target};
use super::snapshot::Registry;

pub struct StepRequest {
    /// The element to act on. For an `enter` step, the field to fill (or none:
    /// the window's keypad or keyboard).
    pub target: Option<Target>,
    pub role: Option<String>,
    pub kind: ActionKind,
    pub text: Option<String>,
    pub replace: bool,
    /// Enter this value as one step (see `enter.rs`).
    pub enter: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepResult {
    /// What the caller asked for, verbatim: `Two`, `#e12`.
    pub requested: String,
    /// The element that was actually acted on: `[Button] Two #e275`.
    pub target: Option<String>,
    pub status: Status,
    pub summary: String,
    pub method: Option<String>,
    pub foreground: bool,
    /// The first thing that changed because of this step, if anything —
    /// e.g. `Display is 12`. Lets the reader follow the sequence.
    pub effect: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceResult {
    pub status: Status,
    pub summary: String,
    pub window: Option<String>,
    pub foreground: bool,
    pub steps: Vec<StepResult>,
    /// How many steps were asked for (steps.len() may be smaller: it stops early).
    pub requested: usize,
    /// What changed in the window across the whole sequence.
    pub changes: Changes,
    pub took_ms: u64,
}

impl SequenceResult {
    pub fn refused(summary: impl Into<String>, window: Option<String>, requested: usize) -> Self {
        SequenceResult {
            status: Status::Refused,
            summary: summary.into(),
            window,
            foreground: false,
            steps: Vec::new(),
            requested,
            changes: Changes::default(),
            took_ms: 0,
        }
    }
}

const DIFF_CAP: usize = 25;
/// How long to let a window settle before a second look at a tied name.
const SETTLE_RETRY_MS: u64 = 400;

fn stopped(status: Status) -> bool {
    matches!(status, Status::Refused | Status::Failed)
}

/// The verdict on a whole sequence. Pure, so the rules are unit-tested.
///
/// `Ok` here means "every step was delivered, in order, and the window is
/// different from how it started". It does NOT mean the task was the right
/// one — that is judged separately, against what the user asked for.
/// `closed`: the window is gone at the end (a dialog that was answered). That
/// is an effect, not "nothing changed" — there is simply no tree left to diff.
pub fn overall(steps: &[StepResult], requested: usize, changed: bool, closed: bool) -> (Status, String) {
    let Some(last) = steps.last() else {
        return (Status::Refused, "No steps were given, so nothing was done.".to_string());
    };
    let done = steps.len();

    if stopped(last.status) {
        let carried_out = done - 1;
        let skipped = requested - done;
        let mut s = format!("Stopped at step {done} of {requested} (\"{}\"): {}", last.requested, last.summary);
        s.push_str(&match carried_out {
            0 => " No earlier step had run.".to_string(),
            1 => " The 1 step before it WAS carried out.".to_string(),
            n => format!(" The {n} steps before it WERE carried out."),
        });
        if skipped > 0 {
            s.push_str(&format!(" The remaining {skipped} step(s) were NOT attempted."));
        }
        return (last.status, s);
    }
    if steps.iter().any(|s| s.status == Status::Unconfirmed) {
        return (
            Status::Unconfirmed,
            format!("All {requested} steps were delivered, but at least one did not have its expected effect — check the steps below."),
        );
    }
    if closed {
        return (Status::Ok, format!("All {requested} steps were delivered, in order, and the window closed."));
    }
    if !changed {
        return (
            Status::NoChange,
            format!("All {requested} steps were delivered, but the window ended exactly as it started. Do not report this as done."),
        );
    }
    (Status::Ok, format!("All {requested} steps were delivered, in order."))
}

pub fn first_effect(changes: &Changes) -> Option<String> {
    changes.changed.first().or(changes.added.first()).map(|line| {
        // "[Text] Display is 12 #e470: name …" → "Display is 12"
        let body = line.split(" #e").next().unwrap_or(line);
        let what = body.split("] ").nth(1).unwrap_or(body).to_string();
        // Reason: a state change is the effect itself — "Urgent" alone hid
        // whether it was ticked or unticked. A rename already shows the new
        // name as `what`, so only state changes get the tail.
        match line.split_once(": ") {
            Some((_, change)) if change.contains(" → ") && !change.starts_with("name ") => format!("{what}: {change}"),
            _ => what,
        }
    })
}

pub fn run(reg: &mut Registry, loan: &mut Option<FocusLoan>, hwnd: isize, requests: Vec<StepRequest>) -> SequenceResult {
    let started = Instant::now();
    let requested = requests.len();

    // Reason: always look first. Names are resolved against the window as it
    // is now, never against something remembered from an earlier turn.
    let window = match reg.snapshot(hwnd, None) {
        Ok(s) => s.title,
        Err(e) => return SequenceResult::refused(format!("Could not read the window: {e}. Nothing was done."), None, requested),
    };
    let before = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();

    let mut steps: Vec<StepResult> = Vec::new();
    for request in requests {
        if let Some(value) = request.enter.as_deref() {
            let step = enter::run(reg, loan, hwnd, request.target.as_ref(), value);
            let halt = stopped(step.status);
            steps.push(step);
            if halt {
                break;
            }
            continue;
        }

        let lines = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();
        let Some(target) = request.target.as_ref() else {
            steps.push(StepResult {
                requested: String::new(),
                target: None,
                status: Status::Refused,
                summary: "A step named no element and no value to enter, so nothing was done.".to_string(),
                method: None,
                foreground: false,
                effect: None,
            });
            break;
        };
        let (shown, resolved) = match target {
            Target::Ref(r) => (
                format!("#e{r}"),
                if reg.home_of(*r) == Some(hwnd) && lines.contains_key(r) {
                    Ok(*r)
                } else {
                    Err(format!("#e{r} is not an element of this window right now. Nothing was done — use the element's name instead."))
                },
            ),
            Target::Name(name) => {
                let for_text = request.kind == ActionKind::SetText;
                let mut picked = resolve::pick(&lines, name, request.role.as_deref(), for_text);
                let mut lines = lines;
                // Reason: right after a click opens a menu, the window can
                // briefly hold two copies of it (Notepad, 22 Nov: two "Word
                // wrap" items mid-animation, one once settled). Look once
                // more before calling it a tie; a real tie stays a tie.
                if matches!(picked, Pick::Ambiguous(_)) {
                    std::thread::sleep(std::time::Duration::from_millis(SETTLE_RETRY_MS));
                    if reg.snapshot(hwnd, None).is_ok() {
                        lines = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();
                        picked = resolve::pick(&lines, name, request.role.as_deref(), for_text);
                    }
                }
                (
                    name.clone(),
                    match picked {
                        Pick::One(r) => Ok(r),
                        other => Err(resolve::explain(&other, name, &lines)),
                    },
                )
            }
        };

        let step = match resolved {
            Err(why) => StepResult {
                requested: shown,
                target: None,
                status: Status::Refused,
                summary: why,
                method: None,
                foreground: false,
                effect: None,
            },
            Ok(r) => {
                let result = act::act(reg, loan, ActRequest { r, kind: request.kind, text: request.text, replace: request.replace });
                StepResult {
                    requested: shown,
                    target: result.target,
                    status: result.status,
                    summary: result.summary,
                    method: result.method,
                    foreground: result.foreground,
                    effect: first_effect(&result.changes),
                }
            }
        };
        let halt = stopped(step.status);
        steps.push(step);
        if halt {
            break;
        }
    }

    // Reason: when the window itself closed (answering a dialog addressed by
    // its own title) its session still holds the last tree, so a diff would
    // say "nothing changed" about a click that worked. Seen in e2e testing.
    let closed = !input::is_window(hwnd);
    let after = reg.session(hwnd).map(|s| s.lines.clone()).unwrap_or_default();
    let changes = if closed { Changes::default() } else { diff::diff(&before, &after, DIFF_CAP) };
    let (status, summary) = overall(&steps, requested, !changes.is_empty(), closed);

    SequenceResult {
        status,
        summary,
        window: Some(window),
        foreground: steps.iter().any(|s| s.foreground),
        steps,
        requested,
        changes,
        took_ms: started.elapsed().as_millis() as u64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(name: &str, status: Status) -> StepResult {
        StepResult {
            requested: name.into(),
            target: Some(format!("[Button] {name} #e1")),
            status,
            summary: "x".into(),
            method: Some("invoke".into()),
            foreground: false,
            effect: None,
        }
    }

    #[test]
    fn all_delivered_and_the_window_changed_is_ok() {
        let s = [step("One", Status::Ok), step("Two", Status::Ok)];
        assert_eq!(overall(&s, 2, true, false).0, Status::Ok);
    }

    #[test]
    fn a_step_with_no_visible_change_does_not_fail_the_sequence() {
        // Pressing 9 when the display already shows 9 changes nothing visible
        // and is still a correct key press. Stopping there broke "9 × 9".
        let s = [step("Nine", Status::Ok), step("Multiply by", Status::Ok), step("Nine", Status::NoChange), step("Equals", Status::Ok)];
        assert_eq!(overall(&s, 4, true, false).0, Status::Ok);
    }

    #[test]
    fn a_refusal_stops_it_and_says_what_was_and_was_not_done() {
        let s = [step("One", Status::Ok), step("Approve", Status::Refused)];
        let (status, summary) = overall(&s, 5, true, false);
        assert_eq!(status, Status::Refused);
        assert!(summary.contains("step 2 of 5"), "{summary}");
        assert!(summary.contains("1 step before it WAS carried out"), "{summary}");
        assert!(summary.contains("remaining 3 step(s) were NOT attempted"), "{summary}");
    }

    #[test]
    fn a_sequence_that_changes_nothing_is_never_ok() {
        let s = [step("Does nothing", Status::NoChange)];
        assert_eq!(overall(&s, 1, false, false).0, Status::NoChange);
    }

    #[test]
    fn an_unconfirmed_step_taints_the_whole_sequence() {
        let s = [step("Urgent", Status::Unconfirmed), step("Submit", Status::Ok)];
        assert_eq!(overall(&s, 2, true, false).0, Status::Unconfirmed);
    }

    #[test]
    fn a_window_that_closed_is_an_effect_not_no_change() {
        // Clicking OK in a dialog addressed by its own title closes it; there
        // is no tree left to compare. Reported "no change" before this fix.
        let s = [step("OK", Status::Ok)];
        let (status, summary) = overall(&s, 1, false, true);
        assert_eq!(status, Status::Ok);
        assert!(summary.contains("window closed"), "{summary}");
    }

    #[test]
    fn an_empty_sequence_is_refused() {
        assert_eq!(overall(&[], 0, false, false).0, Status::Refused);
    }

    #[test]
    fn the_effect_is_the_readable_part_of_the_first_change() {
        let mut c = Changes::default();
        c.changed.push("[Text] Display is 12 #e470: name \"Display is 1\" → \"Display is 12\"".into());
        assert_eq!(first_effect(&c).as_deref(), Some("Display is 12"));
        assert_eq!(first_effect(&Changes::default()), None);
    }

    #[test]
    fn a_state_change_says_which_way_it_went() {
        let mut c = Changes::default();
        c.changed.push("[MenuItem] Word wrap #e518: checked → unchecked".into());
        assert_eq!(first_effect(&c).as_deref(), Some("Word wrap: checked → unchecked"));
    }
}

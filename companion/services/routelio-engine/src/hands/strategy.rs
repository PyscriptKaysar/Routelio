//! How an action is actually delivered to a control.
//!
//! # Reason
//! The order here is the whole point of the module: **patterns first**. A UIA
//! pattern (Invoke, Toggle, SelectionItem, ExpandCollapse, Value) operates the
//! control directly — no cursor, no focus — so it works in a window sitting
//! behind whatever the user is doing. Real mouse and keyboard input is the
//! last resort, and it is reported as such.

use std::sync::mpsc;
use std::time::Duration;

use uiautomation::patterns::{
    UIExpandCollapsePattern, UIInvokePattern, UILegacyIAccessiblePattern, UIScrollItemPattern,
    UISelectionItemPattern, UITextPattern, UITogglePattern, UIValuePattern,
};
use uiautomation::types::{ControlType, ExpandCollapseState, TextPatternRangeEndpoint as Endpoint, ToggleState};
use uiautomation::UIElement;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, BM_CLICK};

use super::input::{self, FocusLoan, MouseClick};

/// Why an action stopped before (or instead of) being delivered.
#[derive(Debug)]
pub enum Stop {
    /// Deliberately not attempted — the element can't take this action.
    Refused(String),
    /// Attempted and errored.
    Failed(String),
}

/// An action that was delivered. Says nothing about whether it *worked* —
/// that's decided afterwards by looking at the window again.
#[derive(Debug, Clone)]
pub struct Delivered {
    pub method: &'static str,
    pub foreground: bool,
    /// The call didn't return in time. On classic Win32 apps that means the
    /// control opened a modal dialog and is blocked until it closes.
    pub pending: bool,
    pub expect: Expect,
}

/// What should be true afterwards if the action really took.
#[derive(Debug, Clone, PartialEq)]
pub enum Expect {
    /// No intrinsic postcondition — judge by whether the window changed.
    Change,
    ToggleFlippedFrom(Option<bool>),
    Selected,
    Expanded(bool),
    Text { wanted: String, appended: Option<String> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Invoke,
    Toggle,
    Select,
    Expand,
    Collapse,
    /// Expand if collapsed, collapse if expanded — what a click on a combo does.
    FlipExpand,
    DefaultAction,
}

// Reason: windows-rs COM interfaces aren't `Send`, but this process lives in
// the multithreaded apartment, where UIA client interfaces are free-threaded
// and may be called from any MTA thread. The wrapper states that fact.
struct Sendable<T>(T);
unsafe impl<T> Send for Sendable<T> {}

enum Call {
    Done(Result<(), String>),
    Pending,
}

/// Run a pattern call on a helper thread and stop waiting after 2.5s.
///
/// # Reason
/// In synchronous frameworks (Win32, WinForms) a pattern call on a control
/// whose handler opens a modal dialog does not return until the dialog
/// closes. Called inline, one such click would freeze the hands for good.
/// Timed out, it's "delivered, still pending". Real buttons avoid the problem
/// entirely via `post_button_click`; this guard is for everything else.
fn guarded<F>(f: F) -> Call
where
    F: FnOnce() -> uiautomation::Result<()> + 'static,
{
    let (tx, rx) = mpsc::channel();
    let job = Sendable(f);
    std::thread::spawn(move || {
        let job = job; // move the whole wrapper in, not just its !Send field
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let _ = tx.send((job.0)().map_err(|e| e.to_string()));
    });
    match rx.recv_timeout(Duration::from_millis(2500)) {
        Ok(result) => Call::Done(result),
        Err(_) => Call::Pending,
    }
}

fn delivered(method: &'static str, expect: Expect, call: Call) -> Result<Delivered, String> {
    match call {
        Call::Done(Ok(())) => Ok(Delivered { method, foreground: false, pending: false, expect }),
        Call::Done(Err(e)) => Err(e),
        Call::Pending => Ok(Delivered { method, foreground: false, pending: true, expect }),
    }
}

pub fn toggle_state(el: &UIElement) -> Option<bool> {
    match el.get_pattern::<UITogglePattern>().ok()?.get_toggle_state().ok()? {
        ToggleState::On => Some(true),
        ToggleState::Off => Some(false),
        ToggleState::Indeterminate => None,
    }
}

pub fn is_selected(el: &UIElement) -> Option<bool> {
    el.get_pattern::<UISelectionItemPattern>().ok()?.is_selected().ok()
}

pub fn is_expanded(el: &UIElement) -> Option<bool> {
    match el.get_pattern::<UIExpandCollapsePattern>().ok()?.get_state().ok()? {
        ExpandCollapseState::Expanded | ExpandCollapseState::PartiallyExpanded => Some(true),
        ExpandCollapseState::Collapsed => Some(false),
        ExpandCollapseState::LeafNode => None,
    }
}

/// The text a control currently holds, by whichever pattern exposes it.
pub fn read_text(el: &UIElement) -> Option<String> {
    if let Ok(p) = el.get_pattern::<UIValuePattern>() {
        if let Ok(v) = p.get_value() {
            return Some(v);
        }
    }
    if let Ok(p) = el.get_pattern::<UITextPattern>() {
        if let Ok(range) = p.get_document_range() {
            if let Ok(t) = range.get_text(-1) {
                return Some(t);
            }
        }
    }
    None
}

/// If the element is a real Win32 push button / check box / radio button,
/// click it by *posting* its click message.
///
/// # Reason
/// `Invoke` on these is synchronous: when the button's handler opens a modal
/// dialog the call doesn't return until the dialog closes — and, measured on
/// a WinForms app, while it is pending the app can't be read by *any* UIA
/// client, so nothing can see or answer the dialog. A posted `BM_CLICK` is
/// queued and handled like a real click; the call returns at once and the
/// dialog that opens is readable. It needs no focus and no cursor.
fn post_button_click(el: &UIElement) -> Option<Result<(), String>> {
    let handle: isize = el.get_native_window_handle().ok()?.into();
    if handle == 0 {
        return None;
    }
    // "Button" (Win32) or "WindowsForms10.BUTTON.app.0…" (WinForms).
    if !el.get_classname().ok()?.to_lowercase().contains("button") {
        return None;
    }
    let posted = unsafe { PostMessageW(Some(input::hwnd(handle)), BM_CLICK, WPARAM(0), LPARAM(0)) };
    Some(posted.map_err(|e| format!("could not post the click: {e}")))
}

/// Try one pattern. `None` means the control doesn't support it — move on.
fn try_step(el: &UIElement, step: Step) -> Option<Result<Delivered, String>> {
    if matches!(step, Step::Invoke | Step::Toggle | Step::Select) {
        // Reason: read the "before" state first. The click is posted, and the
        // app can handle it before the next line runs — reading afterwards
        // would record the already-flipped state as the starting point.
        let expect = match step {
            Step::Toggle => Expect::ToggleFlippedFrom(toggle_state(el)),
            Step::Select => Expect::Selected,
            _ => Expect::Change,
        };
        if let Some(posted) = post_button_click(el) {
            return Some(posted.map(|()| Delivered { method: "click message", foreground: false, pending: false, expect }));
        }
    }
    match step {
        Step::Invoke => {
            let p = el.get_pattern::<UIInvokePattern>().ok()?;
            Some(delivered("invoke", Expect::Change, guarded(move || p.invoke())))
        }
        Step::Toggle => {
            let p = el.get_pattern::<UITogglePattern>().ok()?;
            let before = toggle_state(el);
            let call = guarded(move || p.toggle());
            Some(delivered("toggle", Expect::ToggleFlippedFrom(before), call))
        }
        Step::Select => {
            let p = el.get_pattern::<UISelectionItemPattern>().ok()?;
            Some(delivered("select", Expect::Selected, guarded(move || p.select())))
        }
        Step::Expand | Step::Collapse | Step::FlipExpand => {
            let p = el.get_pattern::<UIExpandCollapsePattern>().ok()?;
            let now = is_expanded(el)?;
            let want = match step {
                Step::Expand => true,
                Step::Collapse => false,
                _ => !now,
            };
            if want {
                let call = guarded(move || p.expand());
                Some(delivered("expand", Expect::Expanded(true), call))
            } else {
                let call = guarded(move || p.collapse());
                Some(delivered("collapse", Expect::Expanded(false), call))
            }
        }
        Step::DefaultAction => {
            let p = el.get_pattern::<UILegacyIAccessiblePattern>().ok()?;
            // Reason: an empty default action means "this does nothing when
            // activated" — calling it would report a delivery that isn't one.
            if p.get_default_action().map(|a| a.trim().is_empty()).unwrap_or(true) {
                return None;
            }
            let call = guarded(move || p.do_default_action());
            Some(delivered("default action", Expect::Change, call))
        }
    }
}

/// Run the first step the control supports. `Err(None)` = none applied.
pub fn run_steps(el: &UIElement, steps: &[Step]) -> Result<Delivered, Option<String>> {
    let mut last_error: Option<String> = None;
    for step in steps {
        match try_step(el, *step) {
            Some(Ok(d)) => return Ok(d),
            Some(Err(e)) => last_error = Some(e),
            None => {}
        }
    }
    Err(last_error)
}

/// The pattern order for a plain "click", which depends on what the control is.
///
/// # Reason
/// On a list item `Invoke` means *open it* (a double-click), while a single
/// click only selects. Trying Invoke first would open every file the model
/// merely meant to select.
pub fn click_plan(role: &str) -> &'static [Step] {
    match role {
        "ListItem" | "TreeItem" | "TabItem" | "RadioButton" | "DataItem" => {
            &[Step::Select, Step::Invoke, Step::FlipExpand, Step::DefaultAction]
        }
        "ComboBox" => &[Step::FlipExpand, Step::Invoke, Step::DefaultAction],
        "CheckBox" => &[Step::Toggle, Step::Invoke, Step::DefaultAction],
        _ => &[Step::Invoke, Step::Toggle, Step::FlipExpand, Step::Select, Step::DefaultAction],
    }
}

pub const OPEN_PLAN: &[Step] = &[Step::Invoke, Step::DefaultAction, Step::Expand];

/// Borrow the foreground for `hwnd`, reusing a loan that is already out.
pub fn borrow_foreground(hwnd: isize, loan: &mut Option<FocusLoan>) -> Result<(), Stop> {
    match FocusLoan::take(hwnd) {
        Ok(Some(new_loan)) => {
            // Reason: keep the *original* loan — it remembers the window the
            // user actually had in front, not one we brought forward ourselves.
            loan.get_or_insert(new_loan);
            Ok(())
        }
        Ok(None) => Ok(()),
        Err(e) => Err(Stop::Failed(e)),
    }
}

/// Last resort for a click: the real cursor.
pub fn mouse_fallback(
    el: &UIElement,
    hwnd: isize,
    kind: MouseClick,
    loan: &mut Option<FocusLoan>,
) -> Result<Delivered, Stop> {
    if let Ok(p) = el.get_pattern::<UIScrollItemPattern>() {
        let _ = p.scroll_into_view();
    }
    let point = match el.get_clickable_point() {
        Ok(Some(p)) => Some((p.get_x(), p.get_y())),
        _ => el.get_bounding_rectangle().ok().and_then(|r| {
            (r.get_width() > 0 && r.get_height() > 0)
                .then(|| (r.get_left() + r.get_width() / 2, r.get_top() + r.get_height() / 2))
        }),
    };
    let Some((x, y)) = point else {
        return Err(Stop::Refused(
            "this element has no clickable area on screen and supports no direct action".to_string(),
        ));
    };

    borrow_foreground(hwnd, loan)?;
    input::mouse_click(x, y, kind).map_err(Stop::Failed)?;
    Ok(Delivered { method: "mouse", foreground: true, pending: false, expect: Expect::Change })
}

fn normalise(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n").trim_end().to_string()
}

/// Does the control now hold what we meant to put there?
pub fn text_matches(now: &str, expect: &Expect) -> bool {
    let Expect::Text { wanted, appended } = expect else {
        return false;
    };
    let now = normalise(now);
    match appended {
        Some(tail) => now.ends_with(&normalise(tail)),
        None => now == normalise(wanted),
    }
}

/// Does this control get real keystrokes even though it offers `SetValue`?
///
/// # Reason
/// `SetValue` writes the text straight into the control, past the app's own
/// typing. In a document (Notepad, Word, a mail body) that means the app's
/// Bold/Italic never apply, and an append rewrites the whole text as one
/// value, wiping the formatting already there (plans/06). A plain `Edit`
/// field has no formatting to lose, so it keeps the fast background path.
fn types_through_app(el: &UIElement) -> bool {
    matches!(el.get_control_type(), Ok(ControlType::Document))
}

/// The caret sits at the very end of the document with nothing selected.
fn caret_at_end(el: &UIElement) -> bool {
    let Ok(p) = el.get_pattern::<UITextPattern>() else {
        return false;
    };
    let (Ok(doc), Ok(selection)) = (p.get_document_range(), p.get_selection()) else {
        return false;
    };
    let [caret] = selection.as_slice() else {
        return false;
    };
    let empty = caret.compare_endpoints(Endpoint::Start, caret, Endpoint::End).map(|c| c == 0).unwrap_or(false);
    let at_end = caret.compare_endpoints(Endpoint::End, &doc, Endpoint::End).map(|c| c == 0).unwrap_or(false);
    empty && at_end
}

/// Which key, if any, to press before typing. Pure.
///
/// # Reason
/// Moving the caret makes an editor pick up the formatting of the text next
/// to it, which can switch off a Bold the agent just turned on. So when the
/// caret is already where the text goes, don't move it.
fn jump_before_typing(replace: bool, caret_at_end: bool) -> Option<&'static str> {
    match (replace, caret_at_end) {
        (true, _) => Some("Ctrl+A"),
        (false, true) => None,
        (false, false) => Some("Ctrl+End"),
    }
}

/// Put text into a control.
///
/// `replace = false` appends to what's there. That is the default on purpose:
/// replacing is destructive, and a model that forgets a flag should add a
/// line to the user's document, not erase it.
pub fn set_text(
    el: &UIElement,
    hwnd: isize,
    text: &str,
    replace: bool,
    loan: &mut Option<FocusLoan>,
) -> Result<Delivered, Stop> {
    let current = read_text(el).unwrap_or_default();
    let wanted = if replace { text.to_string() } else { format!("{current}{text}") };
    let expect = Expect::Text {
        wanted: wanted.clone(),
        appended: (!replace).then(|| text.to_string()),
    };

    let mut pattern_error: Option<String> = None;

    if let Ok(p) = el.get_pattern::<UIValuePattern>() {
        if p.is_readonly().unwrap_or(false) {
            return Err(Stop::Refused("this field is read-only".to_string()));
        }
        if !types_through_app(el) {
            let value = wanted.clone();
            match delivered("set value", expect.clone(), guarded(move || p.set_value(&value))) {
                Ok(d) => return Ok(d),
                Err(e) => pattern_error = Some(e),
            }
        }
    }

    // Reason: documents, and controls with no value pattern (terminals,
    // canvases). Typing for real is the way in, so borrow the foreground.
    borrow_foreground(hwnd, loan)?;
    // Reason: focus only when needed. Re-focusing a document that already
    // has focus made Notepad re-run its spell-check, and keys typed during
    // that came out garbled.
    if !el.has_keyboard_focus().unwrap_or(false) {
        if el.set_focus().is_err() && pattern_error.is_some() {
            return Err(Stop::Failed(format!(
                "could not set the text directly ({}) and could not focus the field to type",
                pattern_error.unwrap_or_default()
            )));
        }
        std::thread::sleep(Duration::from_millis(80));
    }

    if let Some(jump) = jump_before_typing(replace, caret_at_end(el)) {
        let combo = super::keys::parse_combo(jump).map_err(Stop::Failed)?;
        input::send_combo(&combo).map_err(Stop::Failed)?;
        std::thread::sleep(Duration::from_millis(40));
    }
    input::send_text(text).map_err(Stop::Failed)?;

    Ok(Delivered { method: "typed", foreground: true, pending: false, expect })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_items_select_before_they_open() {
        assert_eq!(click_plan("ListItem")[0], Step::Select);
        assert_eq!(click_plan("Button")[0], Step::Invoke);
        assert_eq!(click_plan("CheckBox")[0], Step::Toggle);
        assert_eq!(click_plan("ComboBox")[0], Step::FlipExpand);
    }

    #[test]
    fn typing_moves_the_caret_only_when_it_has_to() {
        // Replacing always selects everything first.
        assert_eq!(jump_before_typing(true, true), Some("Ctrl+A"));
        assert_eq!(jump_before_typing(true, false), Some("Ctrl+A"));
        // Appending: already at the end → don't move (keeps a just-set Bold).
        assert_eq!(jump_before_typing(false, true), None);
        assert_eq!(jump_before_typing(false, false), Some("Ctrl+End"));
    }

    #[test]
    fn text_check_ignores_line_ending_style() {
        let replaced = Expect::Text { wanted: "a\nb".into(), appended: None };
        assert!(text_matches("a\r\nb\r\n", &replaced));
        assert!(text_matches("a\rb", &replaced));
        assert!(!text_matches("a\nb\nc", &replaced));
    }

    #[test]
    fn appended_text_must_be_at_the_end() {
        let appended = Expect::Text { wanted: "old new".into(), appended: Some(" new".into()) };
        assert!(text_matches("old new", &appended));
        assert!(text_matches("something else entirely new\r\n", &appended));
        assert!(!text_matches("old", &appended));
        assert!(!text_matches(" new and more", &appended));
    }
}

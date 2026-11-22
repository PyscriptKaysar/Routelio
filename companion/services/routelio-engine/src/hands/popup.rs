//! Menus and drop-downs: when to keep the foreground, and when a background
//! click "opened" one that never appeared.
//!
//! # Reason
//! Menus and drop-down lists close the moment their window loses the
//! foreground, so a borrowed foreground stays out while one is open.
//!
//! WinUI 3 apps (Windows 11 Notepad, Paint, …) go further: their menus do not
//! open at all unless the window is active. Clicking Notepad's View menu in
//! the background set it to "expanded" and showed nothing — measured 21 Nov:
//! no item anywhere in the tree. With Notepad in front the same call showed
//! Zoom, Status bar, Word wrap (toggle=On), Markdown. In the founder's test
//! the agent, blind, then guessed keys: one turned the Status bar off,
//! another closed the window.

use uiautomation::UIElement;

use super::diff::Changes;
use super::input::{self, FocusLoan};
use super::snapshot::Registry;
use super::strategy::{self, Step};

/// A menu or drop-down list just appeared.
pub fn popup_is_open(changes: &Changes) -> bool {
    changes.added.iter().any(|l| l.starts_with("[Menu") || l.starts_with("[List]"))
}

/// Return a borrowed foreground — unless that would close a menu or
/// drop-down the action just opened, in which case the loan stays out until
/// a later action (or the end of the task) finds it gone.
pub fn settle_loan(loan: &mut Option<FocusLoan>, changes: &Changes) {
    if loan.is_some() && !popup_is_open(changes) {
        if let Some(l) = loan.take() {
            l.give_back();
        }
    }
}

/// After an action: if it left a menu or drop-down open, note it so the end
/// of the task can close it.
pub fn note_if_open(reg: &mut Registry, hwnd: isize, role: &str, el: &UIElement) {
    if opens_popup(role) && strategy::is_expanded(el) == Some(true) {
        reg.note_opened(hwnd, el.clone());
    }
}

/// End of the task: close every menu or drop-down the task opened and left
/// open. Returns how many were closed.
///
/// # Reason
/// In the first run after the Notepad fix (22 Nov) the agent did the job —
/// View, Word wrap — then opened View once more to check, and left it open
/// in the user's window. A reminder in the tool result is not enough to rely
/// on, so the engine tidies up itself. Only what this task opened is touched,
/// never a menu the user had open.
pub fn close_left_open(reg: &mut Registry) -> usize {
    let mut closed = 0;
    for (hwnd, el) in reg.take_opened() {
        if input::is_window(hwnd) && strategy::is_expanded(&el) == Some(true) && strategy::run_steps(&el, &[Step::Collapse]).is_ok() {
            closed += 1;
        }
    }
    closed
}

/// Roles whose click opens a menu or list.
fn opens_popup(role: &str) -> bool {
    matches!(role, "MenuItem" | "ComboBox" | "SplitButton" | "Button")
}

/// A background click left the element saying "expanded", yet no menu item
/// or list item appeared — nothing to choose from. Pure.
///
/// # Reason
/// "Nothing was added" is not the test: in Notepad the background click left
/// the menu closed but still added things — key-tip badges ("V", "W") and a
/// reshuffled tree. What matters is whether there is anything to pick.
pub fn opened_nothing(role: &str, expanded_now: Option<bool>, changes: &Changes) -> bool {
    opens_popup(role)
        && expanded_now == Some(true)
        && !changes.added.iter().any(|l| l.starts_with("[MenuItem]") || l.starts_with("[ListItem]"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_open_menu_or_dropdown_keeps_the_foreground_loan() {
        let mut c = Changes::default();
        c.added.push("[MenuItem] Save #e40".to_string());
        assert!(popup_is_open(&c));
        c.added = vec!["[List] Category #e180".to_string()];
        assert!(popup_is_open(&c));
        // A dialog survives losing the foreground, so the loan is returned.
        c.added = vec!["[Window] Save As #e41".to_string(), "[ListItem] row #e42".to_string()];
        assert!(!popup_is_open(&c));
    }

    #[test]
    fn notepads_view_menu_in_the_background_opened_nothing() {
        // What the engine saw: the header flipped to expanded, no items.
        let mut c = Changes::default();
        c.changed.push("[MenuItem] View #e12: collapsed → expanded".into());
        assert!(opened_nothing("MenuItem", Some(true), &c));
    }

    #[test]
    fn a_menu_whose_items_appeared_is_fine() {
        let mut c = Changes::default();
        c.added.push("[MenuItem] Word wrap #e40 (checked)".into());
        assert!(!opened_nothing("MenuItem", Some(true), &c));
    }

    #[test]
    fn only_popup_openers_that_say_expanded_are_retried() {
        let c = Changes::default();
        // A tree branch with no children is expanded and adds nothing — fine.
        assert!(!opened_nothing("TreeItem", Some(true), &c));
        // A plain button press that changed nothing is not a menu problem.
        assert!(!opened_nothing("Button", None, &c));
        assert!(!opened_nothing("MenuItem", Some(false), &c));
        // Another window opening is not this element's menu.
        let mut w = Changes::default();
        w.added.push("[Window] Settings (a new window opened)".into());
        assert!(opened_nothing("ComboBox", Some(true), &w));
    }

    #[test]
    fn key_tips_and_a_reshuffled_tree_are_not_a_menu() {
        // What Notepad's background click actually added (21 Nov).
        let mut c = Changes::default();
        for l in ["[Pane] PopupHost #e132", "[Window] Popup #e134", "[Text] V #e135", "[List] #e156", "[TabItem] hi. Modified. #e170"] {
            c.added.push(l.into());
        }
        assert!(opened_nothing("MenuItem", Some(true), &c));
    }
}

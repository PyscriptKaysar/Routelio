//! Live snapshots with refs.
//!
//! # Reason
//! The old action path had the model read a tree, then *write a selector
//! string* that a second library re-resolved against its own walk. Two
//! walkers, a fuzzy match, a 5-second timeout. Here every node the model sees
//! carries a ref (`e12`) and the engine keeps the live element behind it, so
//! "click e12" operates the exact control that was shown — no re-finding.
//!
//! Refs are stable for as long as the element lives (keyed by its UIA runtime
//! id), so the model can keep using one across several actions.

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Instant;

use uiautomation::patterns::{
    UIExpandCollapsePattern, UILegacyIAccessiblePattern, UISelectionItemPattern, UITogglePattern,
};
use uiautomation::types::{ExpandCollapseState, Handle, ToggleState};
use uiautomation::UIElement;

use super::diff::{self, Line};
use super::identity::{self, Shape};
use super::input;
use crate::uia::{self, UINode};

/// How many windows we keep element tables for. Each holds COM pointers, so
/// it's bounded; the least recently used is dropped first.
const MAX_SESSIONS: usize = 8;

/// A just-restored window with fewer elements than this is still waking up
/// (only its frame and title bar exist yet).
const WAKING_UP_BELOW: usize = 8;

pub struct Session {
    pub hwnd: isize,
    pub title: String,
    pub elements: HashMap<u32, UIElement>,
    /// The last snapshot, flattened — the "before" for the next diff.
    pub lines: BTreeMap<u32, Line>,
    pub taken_at: Instant,
    by_runtime: HashMap<Vec<i32>, u32>,
    /// Where each ref sat, for re-attaching refs to controls whose runtime
    /// id doesn't survive a second walk (see `identity`).
    shape: Shape,
}

pub struct Snapshot {
    /// The window had been minimised and was brought back (unfocused) to be read.
    pub restored: bool,
    pub hwnd: isize,
    pub title: String,
    pub app: Option<String>,
    pub tree: UINode,
    pub took_ms: u64,
}

#[derive(Default)]
pub struct Registry {
    sessions: HashMap<isize, Session>,
    /// Which window a ref belongs to, so the model only has to say "e12".
    home: HashMap<u32, isize>,
    next_ref: u32,
    /// Menus and drop-downs this task opened (see popup.rs `close_left_open`).
    opened: Vec<(isize, UIElement)>,
}

/// Read toggle / selection / expansion state for the roles that have one.
///
/// # Reason
/// Role-gated because each read is a cross-process call. Asking every Text
/// node whether it is "checked" would slow a big window for nothing.
fn read_state(el: &UIElement, role: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();

    if matches!(role, "CheckBox" | "Button" | "MenuItem" | "ListItem" | "TreeItem") {
        if let Ok(p) = el.get_pattern::<UITogglePattern>() {
            match p.get_toggle_state() {
                Ok(ToggleState::On) => parts.push("checked"),
                Ok(ToggleState::Off) => parts.push("unchecked"),
                Ok(ToggleState::Indeterminate) => parts.push("mixed"),
                Err(_) => {}
            }
        }
    }
    if matches!(role, "RadioButton" | "TabItem" | "ListItem" | "TreeItem" | "DataItem") {
        if let Ok(p) = el.get_pattern::<UISelectionItemPattern>() {
            if p.is_selected().unwrap_or(false) {
                parts.push("selected");
            }
        }
    }
    if matches!(role, "ComboBox" | "TreeItem" | "MenuItem" | "SplitButton" | "Group" | "Button") {
        if let Ok(p) = el.get_pattern::<UIExpandCollapsePattern>() {
            match p.get_state() {
                Ok(ExpandCollapseState::Expanded) | Ok(ExpandCollapseState::PartiallyExpanded) => parts.push("expanded"),
                Ok(ExpandCollapseState::Collapsed) => parts.push("collapsed"),
                _ => {}
            }
        }
    }
    // Reason: WinForms and classic Win32 menus expose neither pattern — a
    // ticked menu item and a menu header looked like plain items, so the
    // agent couldn't see a setting kept in a menu was on, or that a header
    // opens one. They do report both through the older MSAA state bits.
    if role == "MenuItem" && parts.is_empty() {
        if let Ok(bits) = el.get_pattern::<UILegacyIAccessiblePattern>().and_then(|p| p.get_state()) {
            parts.extend(legacy_menu_state(bits));
        }
    }

    (!parts.is_empty()).then(|| parts.join(", "))
}

/// MSAA state bits → the same words the patterns give. Pure.
///
/// # Reason
/// MSAA has no "checkable" bit, so an unticked item can't be told apart from
/// one that can't be ticked: only "checked" is reported, never "unchecked".
fn legacy_menu_state(bits: u32) -> Vec<&'static str> {
    const CHECKED: u32 = 0x10;
    const EXPANDED: u32 = 0x200;
    const COLLAPSED: u32 = 0x400;
    const HAS_POPUP: u32 = 0x4000_0000;
    let mut out = Vec::new();
    if bits & CHECKED != 0 {
        out.push("checked");
    }
    if bits & EXPANDED != 0 {
        out.push("expanded");
    } else if bits & COLLAPSED != 0 {
        out.push("collapsed");
    } else if bits & HAS_POPUP != 0 {
        out.push("has menu");
    }
    out
}

/// State of one walk: hands out refs and keeps the element behind each.
struct Walk<'a> {
    previous: &'a HashMap<Vec<i32>, u32>,
    elements: HashMap<u32, UIElement>,
    by_runtime: HashMap<Vec<i32>, u32>,
    /// Refs minted during this walk — candidates for `identity::reconcile`.
    fresh: HashSet<u32>,
    next_ref: u32,
}

impl Walk<'_> {
    fn stamp(&mut self, el: &UIElement, node: &mut UINode) {

        let key = el.get_runtime_id().ok().filter(|k| !k.is_empty());
        // Reason: reuse the ref this element had last time, unless a provider
        // handed two elements the same runtime id within one walk.
        let reused = key
            .as_ref()
            .and_then(|k| self.previous.get(k).copied())
            .filter(|r| !self.elements.contains_key(r));
        let r = reused.unwrap_or_else(|| {
            let r = self.next_ref;
            self.next_ref += 1;
            self.fresh.insert(r);
            r
        });
        node.id = Some(format!("e{r}"));
        node.attributes.state = read_state(el, &node.attributes.role);
        if node.attributes.role == "Document" {
            node.attributes.format = super::format::read(el);
        }
        self.elements.insert(r, el.clone());
        if let Some(k) = key {
            self.by_runtime.insert(k, r);
        }
    }
}

/// Popups, menus and dialogs that belong to `target` but live in their own
/// top-level window. Without these a click that opens a menu looks like it
/// did nothing, because the menu isn't inside the window's own tree.
fn owned_windows(target: isize) -> Vec<isize> {
    let pid = input::window_pid(target);
    let mut out: Vec<isize> = Vec::new();
    for (h, _title) in input::visible_windows() {
        if h != target && input::window_pid(h) == pid && input::root_owner(h) == target {
            out.push(h);
        }
    }
    out
}

impl Registry {
    pub fn session(&self, hwnd: isize) -> Option<&Session> {
        self.sessions.get(&hwnd)
    }

    /// Find the element behind a ref, and the window it lives in.
    pub fn locate(&self, r: u32) -> Option<(&Session, &UIElement)> {
        let session = self.sessions.get(self.home.get(&r)?)?;
        let el = session.elements.get(&r)?;
        Some((session, el))
    }

    /// Remember a menu or drop-down this task opened, to close it at the end.
    pub fn note_opened(&mut self, hwnd: isize, el: UIElement) {
        self.opened.push((hwnd, el));
    }

    pub fn take_opened(&mut self) -> Vec<(isize, UIElement)> {
        std::mem::take(&mut self.opened)
    }

    pub fn home_of(&self, r: u32) -> Option<isize> {
        self.home.get(&r).copied()
    }

    fn evict(&mut self) {
        self.sessions.retain(|h, _| input::is_window(*h));
        while self.sessions.len() >= MAX_SESSIONS {
            let Some(oldest) = self.sessions.values().min_by_key(|s| s.taken_at).map(|s| s.hwnd) else {
                break;
            };
            self.sessions.remove(&oldest);
        }
        let live = &self.sessions;
        self.home.retain(|_, h| live.contains_key(h));
    }

    /// Walk a window now, stamp refs on every node, and remember the elements.
    ///
    /// A minimised window is restored first — without taking focus — because
    /// a minimised window has nothing to read. A Store app needs a moment to
    /// wake up after that, so the walk is repeated until its content is back.
    pub fn snapshot(&mut self, hwnd: isize, max_depth: Option<usize>) -> Result<Snapshot, String> {
        let restored = input::restore_if_minimised(hwnd);
        let mut snap = self.snapshot_once(hwnd, max_depth)?;
        if restored {
            for _ in 0..8 {
                if self.session(hwnd).map(|s| s.lines.len()).unwrap_or(0) > WAKING_UP_BELOW {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(250));
                snap = self.snapshot_once(hwnd, max_depth)?;
            }
        }
        snap.restored = restored;
        Ok(snap)
    }

    fn snapshot_once(&mut self, hwnd: isize, max_depth: Option<usize>) -> Result<Snapshot, String> {
        let started = Instant::now();
        if !input::is_window(hwnd) {
            self.sessions.remove(&hwnd);
            return Err("that window is no longer open".to_string());
        }

        // Reason: carry refs over from the previous look so an element keeps
        // its ref for as long as it exists.
        let previous: HashMap<Vec<i32>, u32> = self
            .sessions
            .get(&hwnd)
            .map(|s| s.by_runtime.clone())
            .unwrap_or_default();

        let walk = RefCell::new(Walk {
            previous: &previous,
            elements: HashMap::new(),
            by_runtime: HashMap::new(),
            fresh: HashSet::new(),
            next_ref: self.next_ref.max(1),
        });
        // Reason: RefCell, not a plain `&mut`, because the owned-window loop
        // below has to read `by_runtime` between two uses of the hook.
        let mut hook = |el: &UIElement, node: &mut UINode| walk.borrow_mut().stamp(el, node);

        let mut capture = uia::capture_window_tree_hooked(input::hwnd(hwnd), max_depth, Some(&mut hook))
            .map_err(|e| e.to_string())?;

        // Reason: UIA parents some owned windows under their owner and leaves
        // others at desktop level. Skip the ones the main walk already saw.
        let automation = uia::new_automation().map_err(|e| e.to_string())?;
        for owned in owned_windows(hwnd) {
            let already_seen = automation
                .element_from_handle(Handle::from(owned))
                .ok()
                .and_then(|el| el.get_runtime_id().ok())
                .map(|k| walk.borrow().by_runtime.contains_key(&k))
                .unwrap_or(false);
            if already_seen {
                continue;
            }
            if let Ok(extra) = uia::capture_window_tree_hooked(input::hwnd(owned), max_depth, Some(&mut hook)) {
                capture.tree.children.push(extra.tree);
            }
        }

        let Walk { mut elements, mut by_runtime, fresh, next_ref, .. } = walk.into_inner();

        // Reason: some controls come back with a new runtime id every walk.
        // Hand those their previous ref, or refs churn and every diff lies.
        if let Some(prev) = self.sessions.get(&hwnd) {
            let renames = identity::reconcile(&mut capture.tree, &prev.shape, &fresh);
            for (new, old) in &renames {
                if let Some(el) = elements.remove(new) {
                    elements.insert(*old, el);
                }
            }
            for r in by_runtime.values_mut() {
                if let Some(old) = renames.get(r) {
                    *r = *old;
                }
            }
        }

        // Reason: the walker's filters drop and collapse wrapper nodes after
        // the hook ran. Keep element pointers only for nodes that survived.
        let lines = diff::flatten(&capture.tree);
        elements.retain(|r, _| lines.contains_key(r));
        by_runtime.retain(|_, r| lines.contains_key(r));

        self.next_ref = next_ref;
        self.sessions.remove(&hwnd);
        self.evict();
        for r in lines.keys() {
            self.home.insert(*r, hwnd);
        }

        let title = capture.window_name.clone().unwrap_or_else(|| input::window_title(hwnd));
        self.sessions.insert(
            hwnd,
            Session {
                hwnd,
                title: title.clone(),
                elements,
                lines,
                taken_at: Instant::now(),
                by_runtime,
                shape: identity::shape_of(&capture.tree),
            },
        );

        Ok(Snapshot {
            restored: false,
            hwnd,
            title,
            app: capture.app_name,
            tree: capture.tree,
            took_ms: started.elapsed().as_millis() as u64,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::legacy_menu_state;

    #[test]
    fn a_ticked_menu_item_reads_checked() {
        assert_eq!(legacy_menu_state(0x10), vec!["checked"]);
    }

    #[test]
    fn a_menu_header_says_it_opens_a_menu() {
        assert_eq!(legacy_menu_state(0x4000_0000), vec!["has menu"]);
        assert_eq!(legacy_menu_state(0x4000_0000 | 0x200), vec!["expanded"]);
        assert_eq!(legacy_menu_state(0x400), vec!["collapsed"]);
    }

    #[test]
    fn a_plain_item_says_nothing() {
        // Reason: never "unchecked" — MSAA can't say whether it could be ticked.
        assert!(legacy_menu_state(0).is_empty());
    }
}

//! Windows UI Automation (UIA) tree extraction for Routelio Engine
//! 
//! Uses UITreeWalker with get_control_view_walker() to recursively capture
//! the accessibility tree using get_first_child/get_next_sibling pattern.
//! Control view automatically filters out non-interactive elements for faster capture.

use serde::{Deserialize, Serialize};
use std::hash::{Hash, Hasher};
use std::time::Instant;
use tracing::{debug, info, warn};

#[cfg(target_os = "windows")]
use {
    uiautomation::{
        patterns,
        types::{ControlType, Handle},
        UIAutomation, UIElement,
    },
    windows::Win32::{
        Foundation::CloseHandle,
        System::{
            Com::{CoInitializeEx, COINIT_MULTITHREADED},
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::WindowsAndMessaging::{
            EnumWindows, GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
            GetWindowThreadProcessId, IsWindowVisible,
        },
    },
};

#[cfg(target_os = "windows")]
use windows::{
    core::BOOL,
    Win32::Foundation::{HWND, LPARAM},
};

/// Represents a node in the UI tree
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UINode {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub attributes: UIElementAttributes,
    pub children: Vec<UINode>,
}

/// Attributes of a UI element
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UIElementAttributes {
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bounds: Option<(f64, f64, f64, f64)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_focused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Set only by live snapshots (see `hands`): "checked", "unchecked", "selected",
    /// "expanded", "collapsed", "mixed". Lets the model see a control's state
    /// before acting and lets the diff prove a toggle really flipped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    /// Set only by live snapshots, on editable documents: how the text looks
    /// ("plain", `bold italic "…"`). See `hands/format.rs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

/// Called once per element during a walk, before filtering. Lets `hands`
/// stamp a ref on the node and keep the live element, so the thing the model
/// saw is the exact thing that later gets acted on.
#[cfg(target_os = "windows")]
pub type ElementHook<'a> = &'a mut dyn FnMut(&UIElement, &mut UINode);

/// Result of UIA capture
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UIACaptureResult {
    pub window_name: Option<String>,
    pub app_name: Option<String>,
    pub tree: UINode,
}

#[derive(Debug)]
pub enum UIAError {
    NotSupported(String),
    PlatformError(String),
}

impl std::fmt::Display for UIAError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UIAError::NotSupported(msg) => write!(f, "Not supported: {}", msg),
            UIAError::PlatformError(msg) => write!(f, "Platform error: {}", msg),
        }
    }
}

impl std::error::Error for UIAError {}

/// Strip Unicode bidirectional, zero-width, and control characters from text.
/// Replaces non-breaking space with regular space.
fn clean_text(s: &str) -> String {
    s.chars()
        .filter_map(|c| match c {
            // Zero-width characters — remove entirely
            '\u{200B}' | // zero-width space
            '\u{200C}' | // zero-width non-joiner
            '\u{200D}' | // zero-width joiner
            '\u{FEFF}'   // BOM / zero-width no-break space
            => None,

            // Bidi control characters — remove entirely
            '\u{200E}' | // LTR mark
            '\u{200F}' | // RTL mark
            '\u{202A}' | // LTR embedding
            '\u{202B}' | // RTL embedding
            '\u{202C}' | // pop directional formatting
            '\u{202D}' | // LTR override
            '\u{202E}' | // RTL override
            '\u{2066}' | // LTR isolate
            '\u{2067}' | // RTL isolate
            '\u{2068}' | // first strong isolate
            '\u{2069}'   // pop directional isolate
            => None,

            // Non-breaking space → regular space
            '\u{00A0}' => Some(' '),

            // Everything else passes through
            other => Some(other),
        })
        .collect()
}

/// Apply clean_text and return None if the result is empty
fn clean_optional_text(s: Option<String>) -> Option<String> {
    s.map(|t| clean_text(&t)).filter(|t| !t.is_empty())
}

/// Resolve the process executable name from a window handle.
/// Returns e.g. "Code", "explorer", "Notepad".
#[cfg(target_os = "windows")]
fn resolve_process_name(hwnd: windows::Win32::Foundation::HWND) -> Option<String> {
    unsafe {
        // Get PID from HWND
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        // Open process with limited query access
        let process_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;

        // Query the full process image name
        let mut buffer = [0u16; 260]; // MAX_PATH
        let mut size = buffer.len() as u32;
        let result = QueryFullProcessImageNameW(
            process_handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buffer.as_mut_ptr()),
            &mut size,
        );

        // Always close the handle
        let _ = CloseHandle(process_handle);

        if result.is_err() {
            return None;
        }

        // Convert to String and extract filename without extension
        let full_path = String::from_utf16_lossy(&buffer[..size as usize]);
        std::path::Path::new(&full_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
    }
}

/// A UIA client that never moves focus on its own.
///
/// # Reason
/// By default UI Automation **sets focus to the target element on every
/// control-pattern call** (`IUIAutomation2::AutoSetFocus`, default TRUE) —
/// so a plain `Invoke` or `SetValue` on a background window drags that window
/// to the front. That one default is why "the agent takes over my focus"
/// looked unavoidable. Turned off, patterns operate a control wherever its
/// window happens to be, which is the whole basis of background actions.
///
/// Needs the `CUIAutomation8` class; the older `CUIAutomation` the
/// `uiautomation` crate creates doesn't expose the setting. Falls back to
/// that (focus-stealing) client rather than failing outright.
#[cfg(target_os = "windows")]
pub fn new_automation() -> Result<UIAutomation, UIAError> {
    use windows::core::Interface;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::UI::Accessibility::{CUIAutomation8, IUIAutomation, IUIAutomation2};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let quiet = unsafe {
        CoCreateInstance::<_, IUIAutomation2>(&CUIAutomation8, None, CLSCTX_ALL).and_then(|a| {
            a.SetAutoSetFocus(false)?;
            a.cast::<IUIAutomation>()
        })
    };
    match quiet {
        Ok(raw) => Ok(UIAutomation::from(raw)),
        Err(e) => {
            warn!("CUIAutomation8 unavailable ({e}); actions may take focus");
            UIAutomation::new()
                .map_err(|e| UIAError::PlatformError(format!("Failed to create UIAutomation: {e}")))
        }
    }
}

/// Process name ("Code", "chrome", "Notepad") for a window — used by `hands`
/// to match a window the user names by app rather than by title.
#[cfg(target_os = "windows")]
pub fn process_name_of(hwnd: windows::Win32::Foundation::HWND) -> Option<String> {
    resolve_process_name(hwnd)
}

/// Try to extract the value string from an element using the ValuePattern.
/// Returns None if the element doesn't support ValuePattern or the value is empty.
#[cfg(target_os = "windows")]
fn try_get_value(element: &UIElement) -> Option<String> {
    // Use ValuePattern — the correct way to get element values
    let value_pattern = element.get_pattern::<patterns::UIValuePattern>().ok()?;
    let value = value_pattern.get_value().ok()?;
    let cleaned = clean_text(&value);
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

/// Try to extract text content from an element using TextPattern.
/// This captures text from static labels, paragraphs, and read-only text.
/// Returns None if the element doesn't support TextPattern or the text is empty.
#[cfg(target_os = "windows")]
fn try_get_text_content(element: &UIElement) -> Option<String> {
    // Try TextPattern for rich text content
    if let Ok(text_pattern) = element.get_pattern::<patterns::UITextPattern>() {
        if let Ok(text_range) = text_pattern.get_document_range() {
            if let Ok(text) = text_range.get_text(-1) {
                let cleaned = clean_text(&text);
                if !cleaned.is_empty() {
                    return Some(cleaned);
                }
            }
        }
    }
    None
}

/// Ensure we start from the Window root element.
/// If GetForegroundWindow() returned a focused child control, walk up to find the Window.
/// 
/// This fixes the issue where typing in an editor (like Notepad) causes GetForegroundWindow
/// to return the Document control instead of the Window, resulting in incomplete trees.
#[cfg(target_os = "windows")]
fn ensure_window_root(
    automation: &UIAutomation,
    element: &UIElement,
) -> Result<UIElement, UIAError> {
    // Check if already a Window
    if let Ok(control_type) = element.get_control_type() {
        if control_type == ControlType::Window {
            return Ok(element.clone());  // Already at Window root
        }
    }
    
    // Not a Window - walk up using walker's get_parent()
    debug!("Element is not Window (type: {:?}), walking up to find Window root", 
           element.get_control_type());
    
    let walker = automation.get_control_view_walker()
        .map_err(|e| UIAError::PlatformError(format!("Failed to get walker: {e}")))?;
    
    let mut current = element.clone();
    
    // Walk up max 10 levels (safety limit)
    for _ in 0..10 {
        match walker.get_parent(&current) {
            Ok(parent) => {
                current = parent;
                
                // Check if we found Window
                if let Ok(control_type) = current.get_control_type() {
                    if control_type == ControlType::Window {
                        debug!("Found Window root after walking up");
                        return Ok(current);
                    }
                }
            }
            Err(_) => {
                // Reason: return the element we were GIVEN, not the last
                // parent reached. The last parent is the desktop root — so a
                // top-level element that isn't a Window (a suspended app's
                // CoreWindow) used to be "captured" as the entire desktop.
                warn!("Reached root without finding Window, using the original element");
                return Ok(element.clone());
            }
        }
    }
    
    // Safety fallback — same reasoning: never hand back an arbitrary ancestor.
    warn!("Walked up 10 levels without finding Window, using the original element");
    Ok(element.clone())
}

/// Quick check to get foreground window info WITHOUT full tree capture
/// Used for differential capture to check if window changed (1-2ms vs 100-3000ms full capture)
#[cfg(target_os = "windows")]
fn get_foreground_window_info() -> Result<(Option<String>, Option<String>), UIAError> {
    // Initialize COM
    unsafe {
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        if hr.is_err() && hr.0 != 0x80010106u32 as i32 {
            return Err(UIAError::PlatformError(format!(
                "Failed to initialize COM: {hr:?}"
            )));
        }
    }

    // Get foreground window handle (FAST)
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0 == std::ptr::null_mut() {
        return Err(UIAError::PlatformError("No foreground window".to_string()));
    }

    // Get app name from process
    let app_name = resolve_process_name(hwnd);

    // Get window name from UIAutomation
    let automation = new_automation()?;
    
    let handle = Handle::from(hwnd.0 as isize);
    let element = automation
        .element_from_handle(handle)
        .map_err(|e| UIAError::PlatformError(format!("Failed to get element from HWND: {e}")))?;

    let window_element = ensure_window_root(&automation, &element)?;
    let window_name = clean_optional_text(window_element.get_name().ok());

    Ok((window_name, app_name))
}

/// Capture UIA tree of the foreground window using UITreeWalker.
///
/// Uses get_control_view_walker() to recursively walk the tree with
/// get_first_child/get_next_sibling pattern (filters non-interactive elements).
#[cfg(target_os = "windows")]
pub fn capture_foreground_window_tree(max_depth: Option<usize>) -> Result<UIACaptureResult, UIAError> {
    // Get foreground window handle directly (FAST - no tree walking)
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0 == std::ptr::null_mut() {
        return Err(UIAError::PlatformError("No foreground window".to_string()));
    }

    debug!("Got foreground HWND: {:?}", hwnd);
    capture_window_tree_by_hwnd(hwnd, max_depth)
}

/// Capture the UIA tree for a specific window handle.
///
/// # Reason
/// Split out of `capture_foreground_window_tree` so live-read-on-demand can
/// target any window without duplicating the walker + filter pipeline. Same
/// walker, same filters, same output shape — so the agent-side parsing and
/// tuned pruning keep working unchanged.
#[cfg(target_os = "windows")]
pub fn capture_window_tree_by_hwnd(
    hwnd: HWND,
    max_depth: Option<usize>,
) -> Result<UIACaptureResult, UIAError> {
    capture_window_tree_hooked(hwnd, max_depth, None)
}

/// Same capture, with an optional per-element hook.
///
/// # Reason
/// `hands` needs the live `UIElement` behind every node it shows the model.
/// Threading a hook through the one tuned walker keeps "what the engine
/// records" and "what the agent acts on" the same tree by construction,
/// instead of two walkers that can disagree.
#[cfg(target_os = "windows")]
pub fn capture_window_tree_hooked(
    hwnd: HWND,
    max_depth: Option<usize>,
    mut hook: Option<ElementHook<'_>>,
) -> Result<UIACaptureResult, UIAError> {
    // Initialize COM (safe to call multiple times)
    unsafe {
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        // 0x80010106 = RPC_E_CHANGED_MODE, OK if already initialized in different mode
        if hr.is_err() && hr.0 != 0x80010106u32 as i32 {
            return Err(UIAError::PlatformError(format!(
                "Failed to initialize COM: {hr:?}"
            )));
        }
    }

    // Resolve app name from process executable (e.g. "Code", "explorer")
    let app_name = resolve_process_name(hwnd);

    // Create UI Automation instance
    let automation = new_automation()?;

    // Convert HWND to UIElement
    let handle = Handle::from(hwnd.0 as isize);
    let element = automation
        .element_from_handle(handle)
        .map_err(|e| UIAError::PlatformError(format!("Failed to get element from HWND: {e}")))?;

    // Ensure we have the Window root (walk up if needed)
    let window_element = ensure_window_root(&automation, &element)?;

    // Get window name
    let window_name = clean_optional_text(window_element.get_name().ok());

    debug!("Window: {:?}, App: {:?}", window_name, app_name);

    // Get the control view walker (filters out non-interactive elements for speed)
    let walker = automation
        .get_control_view_walker()
        .map_err(|e| UIAError::PlatformError(format!("Failed to get tree walker: {e}")))?;

    // Build tree using simple recursive walker
    let max_depth = max_depth.unwrap_or(500);
    let mut element_count = 0;
    let mut tree = build_tree_from_element(
        &walker,
        &window_element,
        0,
        max_depth,
        &mut element_count,
        &mut hook,
    )?;

    debug!("Tree built: {} elements", element_count);

    // Filter tree to remove noise (Phase 6 + control walker: post-filter for remaining wrappers)
    filter_tree(&mut tree);

    Ok(UIACaptureResult {
        window_name,
        app_name,
        tree,
    })
}

/// Find a visible top-level window whose title contains `needle`
/// (case-insensitive). Returns the best match, or `None`.
///
/// # Reason
/// Live-read-on-demand needs an HWND for a window the user names in a
/// question ("the powershell terminal"). Titles are matched loosely because
/// the LLM passes human phrasing, not exact titles. Shorter titles win ties:
/// an exact-ish match like "Calculator" should beat a long editor tab title
/// that merely contains the same word.
#[cfg(target_os = "windows")]
pub fn find_window_by_name(needle: &str) -> Option<(HWND, String)> {
    struct Ctx {
        needle: String,
        best: Option<(isize, String)>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);

        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1); // keep enumerating
        }

        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return BOOL(1);
        }

        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, &mut buf);
        if copied <= 0 {
            return BOOL(1);
        }

        let title = String::from_utf16_lossy(&buf[..copied as usize]);
        if title.to_lowercase().contains(&ctx.needle) {
            // Reason: prefer the shortest matching title — a window actually
            // named "Calculator" beats "notes about calculator - VS Code".
            let better = match &ctx.best {
                None => true,
                Some((_, current)) => title.len() < current.len(),
            };
            if better {
                ctx.best = Some((hwnd.0 as isize, title));
            }
        }

        BOOL(1)
    }

    let mut ctx = Ctx {
        needle: needle.to_lowercase(),
        best: None,
    };

    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut Ctx as isize));
    }

    ctx.best
        .map(|(raw, title)| (HWND(raw as *mut std::ffi::c_void), title))
}

/// Find a window by name and capture its UIA tree right now.
#[cfg(target_os = "windows")]
pub fn capture_window_tree_by_name(
    name: &str,
    max_depth: Option<usize>,
) -> Result<UIACaptureResult, UIAError> {
    let (hwnd, title) = find_window_by_name(name).ok_or_else(|| {
        UIAError::PlatformError(format!("No visible window matching '{name}'"))
    })?;

    debug!("Live capture: '{}' matched window '{}'", name, title);
    capture_window_tree_by_hwnd(hwnd, max_depth)
}

/// Filter the tree to remove noise while preserving structure.
/// 
/// Phase 6 (Aggressive wrapper removal):
/// - Removes ALL nodes with [0,0,1,1] bounds (browser artifacts)
/// - Removes empty leaf nodes (no identifying info AND no children)
/// - Collapses hidden containers - promotes children up
/// - Collapses duplicate nested Pane/Group (same role+bounds) - promotes grandchildren up
/// - Collapses single-child unnamed Pane/Group wrappers - promotes child up
/// - NEW Phase 6: Aggressively collapses single-child Pane/Group chains even if named (similar bounds)
/// - NEW Phase 6: Removes Text→Text duplicates where parent has no text but child does
/// - Preserves focus state and other important attributes by transferring to children
/// - Preserves ALL actual UI elements and maintains tree expansion
#[cfg(target_os = "windows")]
/// A popup's root: it can report no size at all while its content is on
/// screen.
///
/// # Reason
/// Windows 11 Notepad's open View menu sits under a `[Window] Popup` whose
/// bounding rectangle is empty, and that reads back as (0,0,1,1) here. The
/// browser-chrome rule below treated it as a hidden WebView element, skipped
/// it and deleted it, so the menu — Word wrap and all — never reached the
/// agent (found 22 Nov). Hidden browser chrome is buttons and groups, not
/// windows or menus.
fn is_popup_root(role: &str) -> bool {
    matches!(role, "Window" | "Menu")
}

/// Hidden Edge/Chrome UI injected into WebViews: 1×1 at the origin. Not
/// walked into, to save thousands of calls. Pure.
fn is_browser_chrome(a: &UIElementAttributes) -> bool {
    a.bounds == Some((0.0, 0.0, 1.0, 1.0)) && !is_popup_root(&a.role)
}

fn filter_tree(node: &mut UINode) {
    // First, recursively filter all children
    for child in &mut node.children {
        filter_tree(child);
    }
    
    // Phase 4: Remove ALL browser chrome artifacts (1x1 bounds)
    // These are Edge/Chrome UI elements (password manager, shopping, copilot, etc.)
    // that Tauri's WebView2 injects - NOT part of user's Svelte app
    node.children.retain(|child| {
        if let Some(bounds) = child.attributes.bounds {
            // Remove ALL 1x1 elements (browser chrome) even if they have names
            if bounds == (0.0, 0.0, 1.0, 1.0) && !is_popup_root(&child.attributes.role) {
                return false;
            }
        }
        true
    });
    
    // Phase 1 & 2: Remove empty leaf nodes
    node.children.retain(|child| {
        // Keep if it has children (structural container)
        if !child.children.is_empty() {
            return true;
        }
        
        // Keep if it has any meaningful content
        if child.attributes.name.is_some() 
            || child.attributes.value.is_some() 
            || child.attributes.text.is_some()
            || child.attributes.description.is_some()
            || child.attributes.label.is_some() {
            return true;
        }
        
        // Empty leaf - remove it
        false
    });
    
    // Phase 3: Collapse unnecessary wrapper layers
    let mut new_children = Vec::new();
    
    for child in std::mem::take(&mut node.children) {
        // Rule 1: Collapse hidden containers (already removed by Phase 4)
        // This is now redundant but kept for non-1x1 empty containers
        if is_hidden_container(&child) {
            // Move grandchildren to our level
            new_children.extend(child.children);
            continue;
        }
        
        // Rule 2: Collapse duplicate nested containers - promote single grandchild
        if should_collapse_duplicate(&child) {
            // Move the single grandchild to our level
            new_children.extend(child.children);
            continue;
        }
        
        // Keep this child as-is
        new_children.push(child);
    }
    
    node.children = new_children;
    
    // Phase 5: Conservative wrapper removal - collapse single-child unnamed containers
    let mut phase5_children = Vec::new();
    
    for mut child in std::mem::take(&mut node.children) {
        if should_collapse_single_child_wrapper(&child) {
            // Transfer focus state from wrapper to child if present
            if child.attributes.is_focused.is_some() && child.children.len() == 1 {
                if child.children[0].attributes.is_focused.is_none() {
                    child.children[0].attributes.is_focused = child.attributes.is_focused;
                }
            }
            
            // Promote the single child
            phase5_children.extend(child.children);
        } else {
            phase5_children.push(child);
        }
    }
    
    node.children = phase5_children;
    
    // Phase 6: Aggressive wrapper removal - named Pane/Group chains + Text duplicates
    let mut phase6_children = Vec::new();
    
    for mut child in std::mem::take(&mut node.children) {
        // Rule 1: Collapse aggressive single-child Pane/Group chains (even named)
        if should_collapse_aggressive_single_child(&child) {
            // Transfer focus state from wrapper to child if present
            if child.attributes.is_focused.is_some() && child.children.len() == 1 {
                if child.children[0].attributes.is_focused.is_none() {
                    child.children[0].attributes.is_focused = child.attributes.is_focused;
                }
            }
            
            // Promote the single child
            phase6_children.extend(child.children);
            continue;
        }
        
        // Rule 2: Remove Text→Text duplicates (parent wrapper with no text)
        if should_remove_text_duplicate(&child) {
            // Transfer focus state if present
            if child.attributes.is_focused.is_some() && child.children.len() == 1 {
                if child.children[0].attributes.is_focused.is_none() {
                    child.children[0].attributes.is_focused = child.attributes.is_focused;
                }
            }
            
            // Promote the single child
            phase6_children.extend(child.children);
            continue;
        }
        
        phase6_children.push(child);
    }
    
    node.children = phase6_children;
}

/// Check if bounds are similar (within 5px tolerance for rounding differences)
#[cfg(target_os = "windows")]
fn are_bounds_similar(b1: (f64, f64, f64, f64), b2: (f64, f64, f64, f64)) -> bool {
    (b1.0 - b2.0).abs() <= 5.0
        && (b1.1 - b2.1).abs() <= 5.0
        && (b1.2 - b2.2).abs() <= 5.0
        && (b1.3 - b2.3).abs() <= 5.0
}

/// Check if a node is a hidden container that should be collapsed
#[cfg(target_os = "windows")]
fn is_hidden_container(node: &UINode) -> bool {
    // Must have children (otherwise it's a leaf, already handled)
    if node.children.is_empty() {
        return false;
    }
    
    // Must have no identifying information
    if node.attributes.name.is_some() 
        || node.attributes.text.is_some() 
        || node.attributes.value.is_some() 
        || node.attributes.description.is_some()
        || node.attributes.label.is_some() {
        return false;
    }
    
    // Check if bounds are 1x1 (hidden browser UI artifacts)
    if let Some(bounds) = node.attributes.bounds {
        bounds == (0.0, 0.0, 1.0, 1.0)
    } else {
        false
    }
}

/// Check if a node is a duplicate wrapper that should be collapsed
#[cfg(target_os = "windows")]
fn should_collapse_duplicate(node: &UINode) -> bool {
    // Must have exactly one child
    if node.children.len() != 1 {
        return false;
    }
    
    // Must have no identifying information
    if node.attributes.name.is_some() 
        || node.attributes.text.is_some() 
        || node.attributes.value.is_some() 
        || node.attributes.description.is_some()
        || node.attributes.label.is_some() {
        return false;
    }
    
    // Must be Pane or Group
    let parent_role = &node.attributes.role;
    if !matches!(parent_role.as_str(), "Pane" | "Group") {
        return false;
    }
    
    let child = &node.children[0];
    let child_role = &child.attributes.role;
    
    // Child must also be Pane or Group
    if !matches!(child_role.as_str(), "Pane" | "Group") {
        return false;
    }
    
    // Both must have same bounds (duplicate nesting)
    if let (Some(parent_bounds), Some(child_bounds)) = 
        (node.attributes.bounds, child.attributes.bounds) {
        parent_bounds == child_bounds
    } else {
        false
    }
}

/// Check if a node is a single-child unnamed wrapper that should be collapsed (Phase 5)
/// Conservative: only removes truly useless wrappers
#[cfg(target_os = "windows")]
fn should_collapse_single_child_wrapper(node: &UINode) -> bool {
    // Must have exactly one child
    if node.children.len() != 1 {
        return false;
    }
    
    // Must be unnamed (no semantic meaning)
    if node.attributes.name.is_some() {
        return false;
    }
    
    // Must have no content attributes (text, value, description, label)
    if node.attributes.text.is_some() 
        || node.attributes.value.is_some() 
        || node.attributes.description.is_some()
        || node.attributes.label.is_some() {
        return false;
    }
    
    // Must be Pane or Group (common wrapper types)
    let role = &node.attributes.role;
    if !matches!(role.as_str(), "Pane" | "Group") {
        return false;
    }
    
    // Don't collapse if focus state needs to be preserved at this level
    // (it will be transferred to child in the collapse logic)
    
    true
}

/// Check if a node is an aggressive single-child wrapper (Phase 6)
/// Aggressive: removes Pane/Group chains even if named, based on bounds similarity
#[cfg(target_os = "windows")]
fn should_collapse_aggressive_single_child(node: &UINode) -> bool {
    // Must have exactly one child
    if node.children.len() != 1 {
        return false;
    }
    
    // Must be Pane or Group
    let parent_role = &node.attributes.role;
    if !matches!(parent_role.as_str(), "Pane" | "Group") {
        return false;
    }
    
    let child = &node.children[0];
    let child_role = &child.attributes.role;
    
    // Child must also be Pane or Group (collapsing framework layers)
    if !matches!(child_role.as_str(), "Pane" | "Group") {
        return false;
    }
    
    // Must have similar bounds (framework wrappers have identical/near-identical bounds)
    if let (Some(parent_bounds), Some(child_bounds)) = 
        (node.attributes.bounds, child.attributes.bounds) {
        are_bounds_similar(parent_bounds, child_bounds)
    } else {
        false
    }
}

/// Check if a node is a Text wrapper duplicate (Phase 6)
/// Pattern: parent Text (no text attribute) wrapping child Text (has text attribute + same name)
#[cfg(target_os = "windows")]
fn should_remove_text_duplicate(node: &UINode) -> bool {
    // Must have exactly one child
    if node.children.len() != 1 {
        return false;
    }
    
    // Must be Text role
    if node.attributes.role != "Text" {
        return false;
    }
    
    // Parent must NOT have text attribute (it's a wrapper)
    if node.attributes.text.is_some() {
        return false;
    }
    
    let child = &node.children[0];
    
    // Child must also be Text role
    if child.attributes.role != "Text" {
        return false;
    }
    
    // Child must have text attribute (actual content)
    if child.attributes.text.is_none() {
        return false;
    }
    
    // If both have names, they should match (duplicate pattern)
    if let (Some(parent_name), Some(child_name)) = 
        (&node.attributes.name, &child.attributes.name) {
        parent_name == child_name
    } else {
        // Parent has no name, or child has no name - still collapse
        true
    }
}

/// Build a UINode recursively using UITreeWalker.
///
/// This follows the pattern from the uiautomation-rs README example:
/// - Use walker.get_first_child() to get the first child
/// - Use walker.get_next_sibling() in a loop to get all siblings
/// - Recursively process each child
///
/// Simple and reliable - no caching complexity, just straightforward tree walking.
#[cfg(target_os = "windows")]
fn build_tree_from_element(
    walker: &uiautomation::UITreeWalker,
    element: &UIElement,
    depth: usize,
    max_depth: usize,
    element_count: &mut usize,
    hook: &mut Option<ElementHook<'_>>,
) -> Result<UINode, UIAError> {
    *element_count += 1;

    // Extract properties directly from the element (live IPC calls, but simple)
    let role = element
        .get_control_type()
        .map(|ct| format!("{:?}", ct))
        .unwrap_or_else(|_| "Unknown".to_string());

    let name = clean_optional_text(element.get_name().ok());

    let bounds = element.get_bounding_rectangle().ok().map(|r| {
        (
            r.get_left() as f64,
            r.get_top() as f64,
            r.get_width() as f64,
            r.get_height() as f64,
        )
    });

    // Only include enabled field if it's false (enabled=true is the default, omit it)
    let enabled = element.is_enabled().ok().and_then(|e| if e { None } else { Some(false) });
    let is_focused = element.has_keyboard_focus().ok().filter(|&f| f);

    // Extract value using ValuePattern
    let value = try_get_value(element);

    // Skip description - expensive IPC call, rarely useful (capture-time optimization)
    let description = None;

    // Extract label from LabeledBy (skip for now - complex)
    let label = None;

    // Extract text content using TextPattern (conditional - only for text-like roles)
    // This saves ~40% of IPC calls by skipping text extraction for buttons, images, etc.
    let text = if role.contains("Text") 
        || role.contains("Edit") 
        || role.contains("Document") 
        || role.contains("Hyperlink") {
        try_get_text_content(element)
    } else {
        None
    };

    let attributes = UIElementAttributes {
        role,
        name,
        value,
        bounds,
        enabled,
        is_focused,
        text,
        description,
        label,
        state: None,
        format: None,
    };

    let mut node = UINode {
        id: None,
        attributes,
        children: Vec::new(),
    };

    if let Some(h) = hook.as_mut() {
        h(element, &mut node);
    }

    // Early pruning: Skip descending into [0,0,1,1] browser chrome nodes (capture-time optimization)
    // This avoids thousands of IPC calls for hidden Edge/Chrome UI elements that will be filtered anyway
    let should_skip_children = is_browser_chrome(&node.attributes);

    // Recursively build children using the walker (unless we're pruning browser chrome)
    if depth < max_depth && !should_skip_children {
        // Get first child using the walker
        if let Ok(mut child) = walker.get_first_child(element) {
            loop {
                // Process this child
                match build_tree_from_element(walker, &child, depth + 1, max_depth, element_count, hook) {
                    Ok(child_node) => node.children.push(child_node),
                    Err(e) => {
                        warn!("Failed to process child at depth {}: {}", depth + 1, e);
                    }
                }

                // Get next sibling
                match walker.get_next_sibling(&child) {
                    Ok(sibling) => child = sibling,
                    Err(_) => break, // No more siblings
                }
            }
        }
    }

    Ok(node)
}

/// Hash the structural pattern of a tree (top N levels only)
/// Returns a hash that changes when element types/roles/bounds change
pub fn hash_window_structure(node: &UINode, max_depth: usize) -> u64 {
    use std::collections::hash_map::DefaultHasher;
    let mut hasher = DefaultHasher::new();
    hash_node_structure(&mut hasher, node, 0, max_depth);
    hasher.finish()
}

/// Recursive helper to hash node structure (role, bounds, children)
fn hash_node_structure(hasher: &mut impl Hasher, node: &UINode, depth: usize, max_depth: usize) {
    // Hash the role (e.g., "Window", "Button", "Text")
    node.attributes.role.hash(hasher);
    
    // Hash bounds to detect layout changes
    if let Some(bounds) = node.attributes.bounds {
        bounds.0.to_bits().hash(hasher);
        bounds.1.to_bits().hash(hasher);
        bounds.2.to_bits().hash(hasher);
        bounds.3.to_bits().hash(hasher);
    }
    
    // Recurse into children if within depth limit
    if depth < max_depth {
        node.children.len().hash(hasher);
        for child in &node.children {
            hash_node_structure(hasher, child, depth + 1, max_depth);
        }
    }
}

/// Differential capture gate using structure hashing to detect UI changes
/// Catches progressive loading, sidebar changes, while skipping unchanged trees
pub struct UIADiffGate {
    last_window_name: Option<String>,
    last_structure_hash: Option<u64>,
    last_capture_time: Option<Instant>,
    cached_result: Option<UIACaptureResult>,
    cache_hits: usize,
    total_checks: usize,
    last_was_cached: bool,
}

impl UIADiffGate {
    /// Create a new differential capture gate
    pub fn new() -> Self {
        Self {
            last_window_name: None,
            last_structure_hash: None,
            last_capture_time: None,
            cached_result: None,
            cache_hits: 0,
            total_checks: 0,
            last_was_cached: false,
        }
    }

    /// Check if the last capture was a cache hit (used to skip DB saves)
    pub fn was_last_cached(&self) -> bool {
        self.last_was_cached
    }

    /// Capture with differential detection using structure hashing
    /// Catches progressive loading, sidebar changes, text edits (within 5s)
    pub fn capture(&mut self, max_depth: Option<usize>) -> Result<UIACaptureResult, UIAError> {
        self.total_checks += 1;

        // STEP 1: Quick check - get window info WITHOUT full tree capture (1-2ms)
        #[cfg(target_os = "windows")]
        let (current_window, _current_app) = get_foreground_window_info()?;
        
        #[cfg(not(target_os = "windows"))]
        let current_window: Option<String> = None;
        
        // STEP 2: Check if window changed
        let window_changed = self.last_window_name.as_ref() != current_window.as_ref();
        
        if window_changed {
            // Window changed - do full capture and reset cache
            info!("[UIA Diff] Window changed: {:?} -> {:?}", self.last_window_name, current_window);
            
            let fresh_result = capture_foreground_window_tree(max_depth)?;
            let structure_hash = hash_window_structure(&fresh_result.tree, 3);
            
            self.last_window_name = current_window;
            self.last_structure_hash = Some(structure_hash);
            self.last_capture_time = Some(Instant::now());
            self.cached_result = Some(fresh_result.clone());
            self.last_was_cached = false;
            return Ok(fresh_result);
        }
        
        // STEP 3: Window same - do full capture and compute structure hash
        let fresh_result = capture_foreground_window_tree(max_depth)?;
        let current_structure_hash = hash_window_structure(&fresh_result.tree, 3);
        
        // STEP 4: Compare structure hash
        let structure_changed = self.last_structure_hash
            .map(|hash| hash != current_structure_hash)
            .unwrap_or(true);
        
        if structure_changed {
            // Structure changed (progressive loading, sidebar opened, etc.)
            info!("[UIA Diff] Structure changed (hash: {} -> {})",
                self.last_structure_hash.unwrap_or(0), current_structure_hash);
            
            self.last_structure_hash = Some(current_structure_hash);
            self.last_capture_time = Some(Instant::now());
            self.cached_result = Some(fresh_result.clone());
            self.last_was_cached = false;
            return Ok(fresh_result);
        }
        
        // STEP 5: Structure unchanged - check if we should force save (5s elapsed)
        let should_force = self.last_capture_time
            .map(|t| t.elapsed().as_secs() >= 5)
            .unwrap_or(true);
        
        if should_force {
            // Force save to catch text changes (same structure, different text content)
            info!("[UIA Diff] Forcing capture (5s elapsed, structure unchanged)");
            
            self.last_capture_time = Some(Instant::now());
            self.cached_result = Some(fresh_result.clone());
            self.last_was_cached = false;
            return Ok(fresh_result);
        }
        
        // STEP 6: Structure unchanged AND <5s elapsed - return cached tree
        // This is the optimization: skip save when nothing meaningful changed
        self.cache_hits += 1;
        
        info!("[UIA Diff] Cache hit (structure unchanged, <5s elapsed)");
        
        // Log cache stats every 50 checks
        if self.total_checks % 50 == 0 {
            let hit_rate = (self.cache_hits as f64 / self.total_checks as f64) * 100.0;
            info!(
                "[UIA Diff] Cache stats: {}/{} hits ({:.1}%)",
                self.cache_hits, self.total_checks, hit_rate
            );
        }
        
        // Return cached result (old tree, not fresh)
        if let Some(cached) = &self.cached_result {
            self.last_was_cached = true;
            Ok(cached.clone())
        } else {
            // Shouldn't happen (first capture should set cache), but fallback
            warn!("[UIA Diff] Cache hit but no cached result, using fresh");
            self.last_structure_hash = Some(current_structure_hash);
            self.last_capture_time = Some(Instant::now());
            self.cached_result = Some(fresh_result.clone());
            self.last_was_cached = false;
            Ok(fresh_result)
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn capture_foreground_window_tree(_max_depth: Option<usize>) -> Result<UIACaptureResult, UIAError> {
    Err(UIAError::NotSupported(
        "UIA is only supported on Windows".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attrs(role: &str, bounds: (f64, f64, f64, f64)) -> UIElementAttributes {
        UIElementAttributes {
            role: role.into(),
            name: None,
            value: None,
            bounds: Some(bounds),
            enabled: None,
            is_focused: None,
            text: None,
            description: None,
            label: None,
            state: None,
            format: None,
        }
    }

    #[test]
    fn hidden_webview_buttons_are_still_pruned() {
        assert!(is_browser_chrome(&attrs("Button", (0.0, 0.0, 1.0, 1.0))));
    }

    #[test]
    fn a_popup_with_no_size_is_walked() {
        // Notepad's open View menu hangs off a [Window] Popup with empty bounds.
        assert!(!is_browser_chrome(&attrs("Window", (0.0, 0.0, 1.0, 1.0))));
        assert!(!is_browser_chrome(&attrs("Menu", (0.0, 0.0, 1.0, 1.0))));
    }

    #[test]
    fn ordinary_elements_are_untouched() {
        assert!(!is_browser_chrome(&attrs("Button", (10.0, 10.0, 80.0, 30.0))));
    }
}

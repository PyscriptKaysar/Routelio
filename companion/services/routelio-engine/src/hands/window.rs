//! Which window does a human phrase mean?
//!
//! # Reason
//! The model names windows the way people do — "notepad", "vs code", "the
//! powershell terminal" — not by exact title. Matching loosely is necessary;
//! *guessing* between two loose matches is not acceptable. Caught in an
//! end-to-end run: asked to fill in one form, the model named it by its app
//! ("Windows PowerShell"), two windows belonged to that app, the engine
//! picked the one on top, and the agent filled in the wrong form and reported
//! success. Acting on the wrong window is the worst thing the hands can do.
//!
//! So: the best *kind* of match wins, and if two windows tie at that kind the
//! answer is "which one?" — with their titles, so the next call is exact.

use super::input;
use crate::uia;

#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub title: String,
    /// Executable name without extension ("Notepad", "chrome"); may be empty.
    pub process: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Choice {
    /// Index into the candidate list.
    One(usize),
    /// Several windows match equally well — their indexes.
    Ambiguous(Vec<usize>),
    None,
}

/// How well a window matches. Lower is better.
fn rank(wanted: &str, words: &[&str], c: &Candidate) -> Option<u8> {
    let title = c.title.to_lowercase();
    let process = c.process.to_lowercase();

    if title == wanted {
        return Some(0);
    }
    // Reason: window lists show "app — title" / "app (title)", and the model
    // sometimes hands that whole string back. It names one window exactly;
    // matching it on the app half alone made "ApplicationFrameHost
    // (Calculator)" ambiguous with every other Store app.
    if !process.is_empty()
        && (wanted == format!("{process} ({title})")
            || wanted == format!("{process} — {title}")
            || wanted == format!("{process} - {title}"))
    {
        return Some(0);
    }
    // Reason: apps put their own name at an end of the title
    // ("report.txt - Notepad"), so that position means "this IS that app",
    // while a mention in the middle is usually just a document's name.
    if title.starts_with(wanted) || title.ends_with(wanted) {
        return Some(1);
    }
    if title.contains(wanted) {
        return Some(2);
    }
    // Reason: 3+ characters, or a process called "ms" would match half of
    // everything a user types.
    if process.len() >= 3 && (process == wanted || process.contains(wanted) || wanted.contains(&process)) {
        return Some(3);
    }
    if words.len() > 1 && words.iter().all(|w| title.contains(w) || process.contains(w)) {
        return Some(4);
    }
    None
}

/// Pick a window from `candidates`, which must be in z-order (topmost first).
pub fn choose(needle: &str, candidates: &[Candidate]) -> Choice {
    let wanted = needle.trim().to_lowercase();
    if wanted.is_empty() {
        return Choice::None;
    }
    let words: Vec<&str> = wanted.split_whitespace().collect();

    let ranked: Vec<(usize, u8)> = candidates
        .iter()
        .enumerate()
        .filter_map(|(i, c)| rank(&wanted, &words, c).map(|r| (i, r)))
        .collect();
    let Some(best) = ranked.iter().map(|(_, r)| *r).min() else {
        return Choice::None;
    };
    let top: Vec<usize> = ranked.iter().filter(|(_, r)| *r == best).map(|(i, _)| *i).collect();

    match top.as_slice() {
        [only] => Choice::One(*only),
        // Reason: identical titles can't be told apart by name at all, so
        // asking "which one?" would never end. Take the one on top.
        [first, ..] if best == 0 => Choice::One(*first),
        _ => Choice::Ambiguous(top),
    }
}

pub enum Found {
    Window(isize, String),
    /// A sentence for the model: what went wrong and what to say instead.
    /// `ambiguous` separates "several match" from "none match" — a caller
    /// about to launch an app must not do so just because the name was vague.
    Problem { ambiguous: bool, message: String },
}

/// Resolve a phrase to a visible top-level window.
pub fn find(needle: &str) -> Found {
    let windows = input::visible_windows();
    let candidates: Vec<Candidate> = windows
        .iter()
        .map(|(h, title)| Candidate {
            title: title.clone(),
            process: uia::process_name_of(input::hwnd(*h)).unwrap_or_default(),
        })
        .collect();

    match choose(needle, &candidates) {
        Choice::One(i) => Found::Window(windows[i].0, windows[i].1.clone()),
        Choice::Ambiguous(indexes) => {
            let titles: Vec<String> = indexes.iter().map(|i| format!("\"{}\"", windows[*i].1)).collect();
            Found::Problem {
                ambiguous: true,
                message: format!(
                    "\"{needle}\" matches more than one open window: {}. Nothing was done — name the one you mean by its exact title.",
                    titles.join(", ")
                ),
            }
        }
        Choice::None => {
            let mut open: Vec<String> = windows.iter().map(|(_, t)| format!("\"{t}\"")).collect();
            open.truncate(15);
            // Reason: name what IS open. "Not found" alone made the model give
            // up ("I can't see a PowerShell window") when the window was right
            // there under a slightly different title.
            Found::Problem {
                ambiguous: false,
                message: format!("No open window matches \"{needle}\". Open windows: {}", open.join(", ")),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(title: &str, process: &str) -> Candidate {
        Candidate { title: title.to_string(), process: process.to_string() }
    }

    #[test]
    fn exact_title_beats_everything() {
        let w = [c("notes about calculator - Visual Studio Code", "Code"), c("Calculator", "ApplicationFrameHost")];
        assert_eq!(choose("calculator", &w), Choice::One(1));
    }

    #[test]
    fn app_name_at_the_end_of_a_title_beats_a_mention_in_the_middle() {
        let w = [c("how to use notepad well - Google Chrome", "chrome"), c("report.txt - Notepad", "Notepad")];
        assert_eq!(choose("Notepad", &w), Choice::One(1));
    }

    #[test]
    fn two_windows_of_the_same_app_are_not_guessed_between() {
        // The bug this module exists for.
        let w = [c("Routelio Bystander", "powershell"), c("Routelio Test Form", "powershell"), c("Calculator", "ApplicationFrameHost")];
        assert_eq!(choose("Windows PowerShell", &w), Choice::Ambiguous(vec![0, 1]));
        // …but either is found exactly once it's named by title.
        assert_eq!(choose("Routelio Test Form", &w), Choice::One(1));
    }

    #[test]
    fn two_documents_in_the_same_app_are_ambiguous_by_app_name() {
        let w = [c("a.txt - Notepad", "Notepad"), c("b.txt - Notepad", "Notepad")];
        assert_eq!(choose("notepad", &w), Choice::Ambiguous(vec![0, 1]));
        assert_eq!(choose("b.txt", &w), Choice::One(1));
    }

    #[test]
    fn falls_back_to_the_process_name() {
        let w = [c("main.rs - routelio - Visual Studio Code", "Code"), c("Calculator", "ApplicationFrameHost")];
        assert_eq!(choose("code", &w), Choice::One(0));
        // "vs code" is not in the title; both words are found across title+process.
        assert_eq!(choose("visual studio", &w), Choice::One(0));
    }

    #[test]
    fn identical_titles_resolve_to_the_topmost() {
        let w = [c("Settings", "SystemSettings"), c("Settings", "ApplicationFrameHost")];
        assert_eq!(choose("settings", &w), Choice::One(0));
    }

    #[test]
    fn the_app_and_title_form_names_exactly_one_window() {
        let w = [c("Settings", "ApplicationFrameHost"), c("Calculator", "ApplicationFrameHost")];
        assert_eq!(choose("ApplicationFrameHost (Calculator)", &w), Choice::One(1));
        assert_eq!(choose("ApplicationFrameHost — Settings", &w), Choice::One(0));
        // The app alone is still ambiguous.
        assert_eq!(choose("ApplicationFrameHost", &w), Choice::Ambiguous(vec![0, 1]));
    }

    #[test]
    fn nothing_matches() {
        let w = [c("Calculator", "ApplicationFrameHost")];
        assert_eq!(choose("photoshop", &w), Choice::None);
        assert_eq!(choose("   ", &w), Choice::None);
    }

    #[test]
    fn a_two_letter_process_name_does_not_match_everything() {
        let w = [c("Some Tool", "ms")];
        assert_eq!(choose("teams", &w), Choice::None);
    }
}

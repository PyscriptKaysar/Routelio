//! Hands — the engine acts on what it sees.
//!
//! # Reason
//! Seeing and acting used to live in two processes with two tree walkers
//! (this engine for eyes, Terminator inside the Node agent for hands), joined
//! by a selector string the model had to guess. Now the same process that
//! shows the model a node keeps the live element behind it. See
//! `docs/fable-run.md` for the full reasoning.
//!
//! Everything UIA runs on one dedicated thread that owns the element tables.
//! HTTP handlers send it jobs and await the answer, so actions are strictly
//! one at a time — two clicks can never interleave.

pub mod act;
pub mod diff;
pub mod enter;
pub mod format;
pub mod identity;
pub mod input;
pub mod keys;
pub mod popup;
pub mod routes;
pub mod resolve;
pub mod screenshot;
pub mod sequence;
pub mod snapshot;
pub mod strategy;
pub mod window;

use std::sync::mpsc;

use tokio::sync::oneshot;
use tracing::{info, warn};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

use act::{ActRequest, ActResult, KeyInput, Status};
use input::FocusLoan;
use sequence::{SequenceResult, StepRequest};
use snapshot::{Registry, Snapshot};
use window::Found;

enum Job {
    Snapshot {
        window: String,
        max_depth: Option<usize>,
        reply: oneshot::Sender<Result<Snapshot, LookError>>,
    },
    Act {
        req: ActRequest,
        reply: oneshot::Sender<ActResult>,
    },
    Keys {
        window: String,
        what: KeyInput,
        reply: oneshot::Sender<ActResult>,
    },
    Sequence {
        window: String,
        steps: Vec<StepRequest>,
        reply: oneshot::Sender<SequenceResult>,
    },
    Release {
        reply: oneshot::Sender<bool>,
    },
}

/// Why a window couldn't be looked at.
pub struct LookError {
    /// Several windows matched the name (as opposed to none, or a read error).
    pub ambiguous: bool,
    pub message: String,
}

/// Handle to the hands thread. Cheap to clone; shared with every HTTP handler.
#[derive(Clone)]
pub struct Hands {
    tx: mpsc::Sender<Job>,
}

fn run(rx: mpsc::Receiver<Job>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut registry = Registry::default();
    // The foreground we've borrowed from the user and not yet returned.
    let mut loan: Option<FocusLoan> = None;

    for job in rx {
        match job {
            Job::Snapshot { window, max_depth, reply } => {
                let result = match window::find(&window) {
                    Found::Window(hwnd, _) => registry
                        .snapshot(hwnd, max_depth)
                        .map_err(|message| LookError { ambiguous: false, message }),
                    Found::Problem { ambiguous, message } => Err(LookError { ambiguous, message }),
                };
                let _ = reply.send(result);
            }
            Job::Act { req, reply } => {
                let result = act::act(&mut registry, &mut loan, req);
                info!("act -> {:?} via {:?} on {:?}: {}", result.status, result.method, result.target, result.summary);
                let _ = reply.send(result);
            }
            Job::Keys { window, what, reply } => {
                let result = match window::find(&window) {
                    Found::Window(hwnd, _) => act::send_keys(&mut registry, &mut loan, hwnd, what),
                    Found::Problem { message, .. } => ActResult::stopped(Status::Refused, message, None, None),
                };
                info!("keys -> {:?}: {}", result.status, result.summary);
                let _ = reply.send(result);
            }
            Job::Sequence { window, steps, reply } => {
                let result = match window::find(&window) {
                    Found::Window(hwnd, _) => sequence::run(&mut registry, &mut loan, hwnd, steps),
                    Found::Problem { message, .. } => SequenceResult::refused(message, None, steps.len()),
                };
                info!(
                    "do -> {:?} ({} of {} steps): {}",
                    result.status,
                    result.steps.len(),
                    result.requested,
                    result.steps.iter().map(|s| format!("{}={:?}", s.requested, s.status)).collect::<Vec<_>>().join(", ")
                );
                let _ = reply.send(result);
            }
            Job::Release { reply } => {
                let closed = popup::close_left_open(&mut registry);
                if closed > 0 {
                    info!("release: closed {closed} menu(s) the task left open");
                }
                let had = loan.is_some();
                if let Some(l) = loan.take() {
                    l.give_back();
                }
                let _ = reply.send(had);
            }
        }
    }
}

impl Hands {
    /// Start the hands thread.
    pub fn start() -> Hands {
        let (tx, rx) = mpsc::channel();
        if let Err(e) = std::thread::Builder::new().name("hands".to_string()).spawn(move || run(rx)) {
            warn!("hands thread could not start: {e}");
        }
        Hands { tx }
    }

    async fn ask<T>(&self, job: Job, rx: oneshot::Receiver<T>) -> Result<T, String> {
        self.tx.send(job).map_err(|_| "the hands thread has stopped".to_string())?;
        rx.await.map_err(|_| "the hands thread dropped the request".to_string())
    }

    pub async fn snapshot(&self, window: String, max_depth: Option<usize>) -> Result<Snapshot, LookError> {
        let (reply, rx) = oneshot::channel();
        self.ask(Job::Snapshot { window, max_depth, reply }, rx)
            .await
            .map_err(|message| LookError { ambiguous: false, message })?
    }

    pub async fn act(&self, req: ActRequest) -> Result<ActResult, String> {
        let (reply, rx) = oneshot::channel();
        self.ask(Job::Act { req, reply }, rx).await
    }

    pub async fn sequence(&self, window: String, steps: Vec<StepRequest>) -> Result<SequenceResult, String> {
        let (reply, rx) = oneshot::channel();
        self.ask(Job::Sequence { window, steps, reply }, rx).await
    }

    pub async fn keys(&self, window: String, what: KeyInput) -> Result<ActResult, String> {
        let (reply, rx) = oneshot::channel();
        self.ask(Job::Keys { window, what, reply }, rx).await
    }

    /// Give back a foreground that is still on loan (called when a task ends).
    pub async fn release(&self) -> Result<bool, String> {
        let (reply, rx) = oneshot::channel();
        self.ask(Job::Release { reply }, rx).await
    }
}

//! SC Pad terminal protocol, state encoding, actions and transports.

mod actions;
mod protocol;
mod serial;
mod state;
mod tcp;
#[cfg(test)]
mod tests;

pub use actions::send_web_hotkey;
pub use serial::serve_serial;
pub use tcp::serve;

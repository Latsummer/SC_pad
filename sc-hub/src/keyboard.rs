#[cfg(windows)]
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hotkey {
    MissileMode,
    CruiseToggle,
}

impl Hotkey {
    pub fn description(self) -> &'static str {
        match self {
            Self::MissileMode => "keyboard Ctrl+G (missile mode)",
            Self::CruiseToggle => "keyboard Left Alt+C (cruise toggle)",
        }
    }

    #[cfg(test)]
    pub fn chord(self) -> &'static str {
        match self {
            Self::MissileMode => "Ctrl+G",
            Self::CruiseToggle => "Left Alt+C",
        }
    }
}

pub fn send(hotkey: Hotkey) -> Result<(), String> {
    #[cfg(windows)]
    {
        return send_windows(hotkey);
    }

    #[cfg(not(windows))]
    {
        let _ = hotkey;
        Err("keyboard simulation is only available in the Windows control application".to_owned())
    }
}

#[cfg(windows)]
fn send_windows(hotkey: Hotkey) -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE,
        MAPVK_VK_TO_VSC, VK_C, VK_G, VK_LCONTROL, VK_LMENU,
    };

    fn send_key(virtual_key: u16, key_up: bool) -> Result<(), String> {
        let scan_code = unsafe {
            windows_sys::Win32::UI::Input::KeyboardAndMouse::MapVirtualKeyW(
                u32::from(virtual_key),
                MAPVK_VK_TO_VSC,
            )
        };
        if scan_code == 0 {
            return Err(format!(
                "could not map virtual key 0x{virtual_key:02x} to a scan code"
            ));
        }

        let input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: virtual_key,
                    wScan: scan_code as u16,
                    dwFlags: KEYEVENTF_SCANCODE | if key_up { KEYEVENTF_KEYUP } else { 0 },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inserted = unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
        if inserted == 1 {
            Ok(())
        } else {
            Err(format!(
                "SendInput inserted {inserted} of 1 keyboard events"
            ))
        }
    }

    let (modifier, key) = match hotkey {
        Hotkey::MissileMode => (VK_LCONTROL, VK_G),
        Hotkey::CruiseToggle => (VK_LMENU, VK_C),
    };

    // Allow the game to sample the modifier and chord on separate frames.
    let (lead_ms, hold_ms) = match hotkey {
        Hotkey::MissileMode => (45, 100),
        Hotkey::CruiseToggle => (12, 35),
    };
    send_key(modifier, false)?;
    std::thread::sleep(Duration::from_millis(lead_ms));
    let key_down = send_key(key, false);
    if key_down.is_ok() {
        std::thread::sleep(Duration::from_millis(hold_ms));
    }
    let key_up = send_key(key, true);
    std::thread::sleep(Duration::from_millis(8));
    let modifier_up = send_key(modifier, true);

    key_down?;
    key_up?;
    modifier_up
}

#[cfg(test)]
mod tests {
    use super::Hotkey;

    #[test]
    fn hotkey_chords_match_game_bindings() {
        assert_eq!(Hotkey::MissileMode.chord(), "Ctrl+G");
        assert_eq!(Hotkey::CruiseToggle.chord(), "Left Alt+C");
    }
}

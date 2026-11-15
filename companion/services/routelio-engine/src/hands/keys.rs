//! Parse a human key combo ("Ctrl+Shift+S", "Enter") into virtual-key codes.
//!
//! Pure on purpose — the Win32 side that actually sends them lives in
//! `input.rs`. The old Terminator path needed `"{Ctrl}{Home}"` and silently
//! dropped combos written any other way; this accepts what a model writes.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyCombo {
    /// Modifier virtual-key codes, pressed first and released last.
    pub modifiers: Vec<u16>,
    pub key: u16,
}

const VK_CONTROL: u16 = 0x11;
const VK_SHIFT: u16 = 0x10;
const VK_MENU: u16 = 0x12; // Alt
const VK_LWIN: u16 = 0x5B;

fn modifier(token: &str) -> Option<u16> {
    match token {
        "ctrl" | "control" => Some(VK_CONTROL),
        "shift" => Some(VK_SHIFT),
        "alt" | "option" => Some(VK_MENU),
        "win" | "windows" | "meta" | "super" | "cmd" => Some(VK_LWIN),
        _ => None,
    }
}

fn named_key(token: &str) -> Option<u16> {
    Some(match token {
        "enter" | "return" => 0x0D,
        "tab" => 0x09,
        "escape" | "esc" => 0x1B,
        "space" | "spacebar" => 0x20,
        "backspace" => 0x08,
        "delete" | "del" => 0x2E,
        "insert" | "ins" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" | "pgup" => 0x21,
        "pagedown" | "pgdn" => 0x22,
        "left" | "arrowleft" => 0x25,
        "up" | "arrowup" => 0x26,
        "right" | "arrowright" => 0x27,
        "down" | "arrowdown" => 0x28,
        "plus" => 0xBB,
        "minus" => 0xBD,
        _ => return None,
    })
}

fn char_key(c: char) -> Option<u16> {
    Some(match c {
        'a'..='z' => c.to_ascii_uppercase() as u16,
        'A'..='Z' | '0'..='9' => c as u16,
        ';' => 0xBA,
        '=' => 0xBB,
        ',' => 0xBC,
        '-' => 0xBD,
        '.' => 0xBE,
        '/' => 0xBF,
        '`' => 0xC0,
        '[' => 0xDB,
        '\\' => 0xDC,
        ']' => 0xDD,
        '\'' => 0xDE,
        _ => return None,
    })
}

fn function_key(token: &str) -> Option<u16> {
    let n: u16 = token.strip_prefix('f')?.parse().ok()?;
    (1..=24).contains(&n).then(|| 0x70 + n - 1)
}

/// Parse `"Ctrl+S"`, `"alt + f4"`, `"Enter"`, and the brace form `"{Ctrl}{Home}"`.
pub fn parse_combo(input: &str) -> Result<KeyCombo, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("empty key".to_string());
    }

    // Reason: "{Ctrl}{Home}" is the format the old tool taught the model, and
    // it may still write it. Normalise to "Ctrl+Home" rather than reject.
    let normalised = if raw.contains('{') {
        raw.replace("}{", "+").replace(['{', '}'], "")
    } else {
        raw.to_string()
    };

    // Reason: a trailing "+" means the plus key itself ("Ctrl++").
    let body = match normalised.strip_suffix("++") {
        Some(rest) => format!("{rest}+plus"),
        None if normalised == "+" => "plus".to_string(),
        None => normalised,
    };

    let tokens: Vec<String> = body
        .split('+')
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    let Some((last, mods)) = tokens.split_last() else {
        return Err(format!("could not read key \"{input}\""));
    };

    let mut modifiers = Vec::new();
    for m in mods {
        let vk = modifier(m).ok_or_else(|| format!("unknown modifier \"{m}\" in \"{input}\""))?;
        if !modifiers.contains(&vk) {
            modifiers.push(vk);
        }
    }

    let key = named_key(last)
        .or_else(|| function_key(last))
        .or_else(|| {
            let mut chars = last.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) => char_key(c),
                _ => None,
            }
        })
        // Reason: a bare modifier ("Alt", "Win") is a legitimate key press.
        .or_else(|| modifier(last))
        .ok_or_else(|| format!("unknown key \"{last}\" in \"{input}\""))?;

    Ok(KeyCombo { modifiers, key })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_keys() {
        assert_eq!(parse_combo("Enter").unwrap(), KeyCombo { modifiers: vec![], key: 0x0D });
        assert_eq!(parse_combo("escape").unwrap().key, 0x1B);
        assert_eq!(parse_combo("F5").unwrap().key, 0x74);
        assert_eq!(parse_combo("a").unwrap().key, b'A' as u16);
    }

    #[test]
    fn combos_with_modifiers() {
        let c = parse_combo("Ctrl+Shift+S").unwrap();
        assert_eq!(c.modifiers, vec![VK_CONTROL, VK_SHIFT]);
        assert_eq!(c.key, b'S' as u16);
        assert_eq!(parse_combo("alt + f4").unwrap(), KeyCombo { modifiers: vec![VK_MENU], key: 0x73 });
    }

    #[test]
    fn accepts_the_old_brace_format() {
        assert_eq!(parse_combo("{Ctrl}{Home}").unwrap(), parse_combo("Ctrl+Home").unwrap());
        assert_eq!(parse_combo("{Enter}").unwrap().key, 0x0D);
    }

    #[test]
    fn plus_key_itself() {
        let c = parse_combo("Ctrl++").unwrap();
        assert_eq!(c.modifiers, vec![VK_CONTROL]);
        assert_eq!(c.key, 0xBB);
    }

    #[test]
    fn rejects_nonsense_instead_of_guessing() {
        assert!(parse_combo("").is_err());
        assert!(parse_combo("Ctrl+Banana").is_err());
        assert!(parse_combo("Hyper+S").is_err());
    }
}

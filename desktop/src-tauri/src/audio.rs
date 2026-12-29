//! Atalho global da fala: o que pode ser registrado, a quem pertence cada aviso e quando ele deixa de valer.

use serde::Serialize;

use crate::contracts::Refusal;

/// Combinação no formato `Ctrl+Alt+Shift+Tecla`, com os modificadores nessa ordem e a tecla pelo código dela.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shortcut(String);

impl Shortcut {
    pub fn parse(raw: &str) -> Result<Self, Refusal> {
        let mut key = raw;
        let mut take = |modifier: &str| match key.strip_prefix(modifier) {
            Some(rest) => {
                key = rest;
                true
            }
            None => false,
        };
        let (ctrl, alt, _shift) = (take("Ctrl+"), take("Alt+"), take("Shift+"));
        // Uma tecla de escrita registrada sozinha deixaria de funcionar em todos os outros programas.
        if alone(key) || (typed(key) && (ctrl || alt)) {
            Ok(Self(raw.to_owned()))
        } else {
            Err(Refusal::Invalid)
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn modifiers(&self) -> impl Iterator<Item = Modifier> + '_ {
        [("Ctrl", Modifier::Ctrl), ("Alt", Modifier::Alt), ("Shift", Modifier::Shift)]
            .into_iter()
            .filter(|(name, _)| self.0.split('+').any(|part| part == *name))
            .map(|(_, modifier)| modifier)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modifier {
    Ctrl,
    Alt,
    Shift,
}

/// Resultado de conferir os modificadores de uma pressão.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    Held,
    Released(Notice),
    /// A pressão já terminou ou deu lugar a outra.
    Over,
}

fn alone(key: &str) -> bool {
    (1..=24).any(|number| key == format!("F{number}")) || ["Insert", "Pause", "ScrollLock"].contains(&key)
}

fn typed(key: &str) -> bool {
    let one = |prefix: &str, accepted: fn(&u8) -> bool| {
        key.strip_prefix(prefix).is_some_and(|rest| rest.len() == 1 && rest.as_bytes().iter().all(accepted))
    };
    one("Key", u8::is_ascii_uppercase)
        || one("Digit", u8::is_ascii_digit)
        || one("Numpad", u8::is_ascii_digit)
        || ["Space", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].contains(&key)
}

/// Quem fala com o Windows. As implementações não guardam estado.
pub trait Keys {
    fn register(&mut self, shortcut: &Shortcut, id: u32) -> Result<(), Refusal>;
    fn unregister(&mut self, shortcut: &Shortcut) -> bool;
}

/// Aviso à página. `sequence` cresce sempre: um aviso que chega depois de um mais novo é descartado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Notice {
    pub id: u32,
    pub sequence: u64,
    pub held: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Registration {
    pub id: u32,
    pub held: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct AudioStatus {
    pub registration: Option<Registration>,
    /// Alguma janela do aplicativo, inclusive uma pergunta nativa dele, está em uso.
    pub foreground: bool,
}

#[derive(Debug)]
struct Active {
    id: u32,
    shortcut: Shortcut,
    held: bool,
}

#[derive(Debug, Default)]
pub struct Audio {
    /// Muda a cada documento: um pedido do anterior não registra nada para o seguinte.
    page: u64,
    last: u32,
    sequence: u64,
    active: Option<Active>,
}

impl Audio {
    pub fn page(&self) -> u64 {
        self.page
    }

    /// Só existe um registro. O anterior sai antes; se o Windows recusar o novo, não fica nenhum.
    pub fn register(&mut self, keys: &mut impl Keys, page: u64, shortcut: Shortcut) -> Result<u32, Refusal> {
        if page != self.page {
            return Err(Refusal::Stale);
        }
        if !self.release(keys) {
            return Err(Refusal::Failed);
        }
        let id = self.last.wrapping_add(1).max(1);
        self.last = id;
        keys.register(&shortcut, id)?;
        self.active = Some(Active { id, shortcut, held: false });
        Ok(id)
    }

    /// Sem efeito para um registro que já foi trocado.
    pub fn unregister(&mut self, keys: &mut impl Keys, id: u32) -> Result<(), Refusal> {
        if self.active.as_ref().is_none_or(|active| active.id != id) || self.release(keys) {
            Ok(())
        } else {
            Err(Refusal::Failed)
        }
    }

    /// O documento que falava saiu, recarregou ou caiu.
    pub fn page_gone(&mut self, keys: &mut impl Keys) {
        self.page += 1;
        self.release(keys);
    }

    /// Se o Windows não soltar a combinação, o registro fica guardado para uma nova tentativa, sem valer para a fala.
    fn release(&mut self, keys: &mut impl Keys) -> bool {
        let Some(active) = &mut self.active else { return true };
        active.held = false;
        active.id = 0;
        let released = keys.unregister(&active.shortcut);
        if released {
            self.active = None;
        }
        released
    }

    /// `None`: repetição da tecla ou aviso de um registro que não vale mais.
    pub fn changed(&mut self, id: u32, held: bool) -> Option<Notice> {
        let active = self.active.as_mut().filter(|active| active.id == id && active.held != held)?;
        active.held = held;
        self.sequence += 1;
        Some(Notice { id, sequence: self.sequence, held })
    }

    /// O plugin só percebe a soltura da tecla principal. Soltar um modificador também desfaz a combinação.
    pub fn check(&mut self, press: Notice, down: impl Fn(Modifier) -> bool) -> Hold {
        let Some(active) = self.active.as_ref().filter(|active| active.id == press.id && active.held && self.sequence == press.sequence)
        else {
            return Hold::Over;
        };
        if active.shortcut.modifiers().all(down) {
            return Hold::Held;
        }
        self.changed(press.id, false).map_or(Hold::Over, Hold::Released)
    }

    pub fn status(&self, foreground: bool) -> AudioStatus {
        let registration =
            self.active.as_ref().filter(|active| active.id != 0).map(|active| Registration { id: active.id, held: active.held });
        AudioStatus { registration, foreground }
    }
}

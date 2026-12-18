//! Spell checking (Hunspell dictionaries, through spellbook) for the text boxes' own right-click menu.

use spellbook::Dictionary;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Speller {
    dict: Dictionary,
}

#[wasm_bindgen]
impl Speller {
    /// Build from the contents of a Hunspell `.aff` and `.dic` pair.
    #[wasm_bindgen(constructor)]
    pub fn new(aff: &str, dic: &str) -> Result<Speller, String> {
        Dictionary::new(aff, dic).map(|dict| Speller { dict }).map_err(|e| e.to_string())
    }

    pub fn check(&self, word: &str) -> bool {
        self.dict.check(word)
    }

    /// Up to `max` corrections, best first.
    pub fn suggest(&self, word: &str, max: usize) -> Vec<String> {
        let mut out = Vec::new();
        self.dict.suggest(word, &mut out);
        out.truncate(max);
        out
    }

    /// Teach it a word ("Add to dictionary").
    pub fn add(&mut self, word: &str) -> bool {
        self.dict.add(word).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_and_suggests_english() {
        // (Where each app keeps it.)
        let read = |ext: &str| ["../../apps/VectorForge/src/ui/spell", "../../apps/MotionForge/src/engine/dict"].iter().find_map(|d| std::fs::read_to_string(format!("{d}/en_US.{ext}")).ok()).expect("dictionary file");
        let mut s = Speller::new(&read("aff"), &read("dic")).expect("dictionary");
        assert!(s.check("animation"));
        assert!(!s.check("animaton"));
        assert!(s.suggest("animaton", 8).iter().any(|w| w == "animation"));
        assert!(!s.check("Robloxian"));
        assert!(s.add("Robloxian"));
        assert!(s.check("Robloxian"));
    }
}

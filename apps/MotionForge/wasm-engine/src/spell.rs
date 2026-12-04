//! Spell checking (Hunspell dictionaries, through spellbook) for the app's own text-field menu.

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
        let aff = include_str!("../../src/engine/dict/en_US.aff");
        let dic = include_str!("../../src/engine/dict/en_US.dic");
        let mut s = Speller::new(aff, dic).expect("dictionary");
        assert!(s.check("animation"));
        assert!(!s.check("animaton"));
        assert!(s.suggest("animaton", 8).iter().any(|w| w == "animation"));
        assert!(!s.check("Robloxian"));
        assert!(s.add("Robloxian"));
        assert!(s.check("Robloxian"));
    }
}

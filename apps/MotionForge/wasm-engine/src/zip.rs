//! Uncompressed ("stored") ZIP files, for PNG sequences and multi-sheet exports: PNGs are already compressed.

use wasm_bindgen::prelude::*;

fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        std::array::from_fn(|n| {
            (0..8).fold(n as u32, |c, _| if c & 1 == 1 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 })
        })
    });
    !data.iter().fold(!0u32, |c, &b| table[((c ^ b as u32) & 255) as usize] ^ (c >> 8))
}

/// Add files one at a time, then `finish`.
#[wasm_bindgen]
pub struct ZipWriter {
    out: Vec<u8>,
    central: Vec<u8>,
    count: u16,
    time: u16,
    date: u16,
}

fn put16(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn put32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}

#[wasm_bindgen]
impl ZipWriter {
    /// `time` and `date` in MS-DOS form, stamped on every file.
    #[wasm_bindgen(constructor)]
    pub fn new(time: u16, date: u16) -> ZipWriter {
        ZipWriter { out: Vec::new(), central: Vec::new(), count: 0, time, date }
    }

    pub fn add(&mut self, name: &str, data: &[u8]) {
        let offset = self.out.len() as u32;
        let (crc, size, name) = (crc32(data), data.len() as u32, name.as_bytes());
        // The shared run of fields: version, flags (UTF-8 names), method (stored), time, date, CRC, sizes, name length.
        let common = |v: &mut Vec<u8>, time: u16, date: u16| {
            put16(v, 20);
            put16(v, 0x0800);
            put16(v, 0);
            put16(v, time);
            put16(v, date);
            put32(v, crc);
            put32(v, size);
            put32(v, size);
            put16(v, name.len() as u16);
            put16(v, 0);
        };
        put32(&mut self.out, 0x0403_4b50);
        common(&mut self.out, self.time, self.date);
        self.out.extend_from_slice(name);
        self.out.extend_from_slice(data);

        put32(&mut self.central, 0x0201_4b50);
        put16(&mut self.central, 20);
        common(&mut self.central, self.time, self.date);
        // Comment length, disk, internal and external attributes.
        put16(&mut self.central, 0);
        put16(&mut self.central, 0);
        put16(&mut self.central, 0);
        put32(&mut self.central, 0);
        put32(&mut self.central, offset);
        self.central.extend_from_slice(name);
        self.count += 1;
    }

    pub fn finish(mut self) -> Vec<u8> {
        let (offset, size) = (self.out.len() as u32, self.central.len() as u32);
        self.out.append(&mut self.central);
        put32(&mut self.out, 0x0605_4b50);
        put16(&mut self.out, 0);
        put16(&mut self.out, 0);
        put16(&mut self.out, self.count);
        put16(&mut self.out, self.count);
        put32(&mut self.out, size);
        put32(&mut self.out, offset);
        put16(&mut self.out, 0);
        self.out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_crc() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn has_both_directories() {
        let mut z = ZipWriter::new(0, 0x21);
        z.add("a.txt", b"hello");
        let bytes = z.finish();
        assert_eq!(&bytes[..4], b"PK\x03\x04");
        assert_eq!(&bytes[bytes.len() - 22..bytes.len() - 18], b"PK\x05\x06");
        assert_eq!(bytes.len(), 30 + 5 + 5 + 46 + 5 + 22);
    }
}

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

/// Add files one at a time (`take` what is ready now and then, so nothing large is ever held), then `finish`. Any number
/// of files and any total size: past 65,535 files or 4 GB the ZIP64 records are written too.
#[wasm_bindgen]
pub struct ZipWriter {
    out: Vec<u8>,
    /// Bytes already handed out.
    sent: u64,
    central: Vec<u8>,
    count: u64,
    time: u16,
    date: u16,
}

fn put16(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn put32(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn put64(v: &mut Vec<u8>, x: u64) {
    v.extend_from_slice(&x.to_le_bytes());
}
/// The value, or the mark that says it is in the ZIP64 record.
fn short(x: u64) -> u32 {
    x.min(u32::MAX as u64) as u32
}

#[wasm_bindgen]
impl ZipWriter {
    /// `time` and `date` in MS-DOS form, stamped on every file.
    #[wasm_bindgen(constructor)]
    pub fn new(time: u16, date: u16) -> ZipWriter {
        ZipWriter { out: Vec::new(), sent: 0, central: Vec::new(), count: 0, time, date }
    }

    pub fn add(&mut self, name: &str, data: &[u8]) {
        let offset = self.sent + self.out.len() as u64;
        let far = offset >= u32::MAX as u64;
        let (crc, size, name) = (crc32(data), data.len() as u32, name.as_bytes());
        // The shared run of fields: version, flags (UTF-8 names), method (stored), time, date, CRC, sizes, name length.
        let common = |v: &mut Vec<u8>, time: u16, date: u16, extra: u16| {
            put16(v, if extra > 0 { 45 } else { 20 });
            put16(v, 0x0800);
            put16(v, 0);
            put16(v, time);
            put16(v, date);
            put32(v, crc);
            put32(v, size);
            put32(v, size);
            put16(v, name.len() as u16);
            put16(v, extra);
        };
        put32(&mut self.out, 0x0403_4b50);
        common(&mut self.out, self.time, self.date, 0);
        self.out.extend_from_slice(name);
        self.out.extend_from_slice(data);

        put32(&mut self.central, 0x0201_4b50);
        put16(&mut self.central, 20);
        common(&mut self.central, self.time, self.date, if far { 12 } else { 0 });
        // Comment length, disk, internal and external attributes.
        put16(&mut self.central, 0);
        put16(&mut self.central, 0);
        put16(&mut self.central, 0);
        put32(&mut self.central, 0);
        put32(&mut self.central, short(offset));
        self.central.extend_from_slice(name);
        if far {
            put16(&mut self.central, 1);
            put16(&mut self.central, 8);
            put64(&mut self.central, offset);
        }
        self.count += 1;
    }

    /// What is written so far, handed over.
    pub fn take(&mut self) -> Vec<u8> {
        self.sent += self.out.len() as u64;
        std::mem::take(&mut self.out)
    }

    /// The rest of the file.
    pub fn finish(mut self) -> Vec<u8> {
        let (offset, size) = (self.sent + self.out.len() as u64, self.central.len() as u64);
        self.out.append(&mut self.central);
        if self.count >= u16::MAX as u64 || offset >= u32::MAX as u64 {
            let at = offset + size;
            put32(&mut self.out, 0x0606_4b50);
            put64(&mut self.out, 44);
            put16(&mut self.out, 45);
            put16(&mut self.out, 45);
            put32(&mut self.out, 0);
            put32(&mut self.out, 0);
            for v in [self.count, self.count, size, offset] {
                put64(&mut self.out, v);
            }
            put32(&mut self.out, 0x0706_4b50);
            put32(&mut self.out, 0);
            put64(&mut self.out, at);
            put32(&mut self.out, 1);
        }
        let count = self.count.min(u16::MAX as u64) as u16;
        put32(&mut self.out, 0x0605_4b50);
        put16(&mut self.out, 0);
        put16(&mut self.out, 0);
        put16(&mut self.out, count);
        put16(&mut self.out, count);
        put32(&mut self.out, short(size));
        put32(&mut self.out, short(offset));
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

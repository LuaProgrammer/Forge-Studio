//! Recording sound: a microphone and the desktop's own sound (what the speakers or headset play, "loopback"), each to its
//! own WAV file (32-bit float), started together so they line up. The page drives it through the `record` job:
//! `do=devices` lists the devices, `do=start` (`mic`, `desktop`: device names, empty for none; `dir`, `name`) starts,
//! `do=level` gives the loudest sample of each since the last call, `do=stop` finishes the files and says where they are.
//!
//! The desktop sound comes in the device's own layout: a headset with virtual 7.1 (a Logitech G733, for one) hands over 8
//! channels. Everything above stereo is folded down to stereo here (the usual ITU mix: center and surrounds at −3 dB, the
//! LFE left out), so the file is an ordinary stereo one. Windows sends no loopback sound at all while nothing plays: those
//! silences are filled in by the clock, so the desktop file stays as long as the microphone's and in step with it.
//!
//! Windows only (WASAPI through cpal). Anywhere, `FORGE_FAKE_AUDIO=1` records a test microphone (a 440 Hz tone) and test
//! 8-channel speakers (a tone in front left and right, with a silence in the middle), through the same writing, folding
//! and filling, so the whole path can be tested without Windows.
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{BufWriter, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread::JoinHandle,
    time::Instant,
};

pub type Query = std::collections::HashMap<String, String>;

/// The `record` job.
pub fn job(q: &Query, _data: Vec<u8>) -> Result<Vec<u8>, String> {
    let v = match q.get("do").map(String::as_str) {
        Some("devices") => devices()?,
        Some("start") => start(q)?,
        Some("level") => level(),
        Some("stop") => stop()?,
        other => return Err(format!("record: no such step {other:?}")),
    };
    Ok(v.to_string().into_bytes())
}

// ───────────────────────── writing: WAV files, folding channels down, filling silences

/// A WAV file of 32-bit float samples; its sizes are written when it is finished.
pub struct Wav { f: BufWriter<File>, frames: u64, channels: u16 }
impl Wav {
    pub fn create(path: &Path, rate: u32, channels: u16) -> std::io::Result<Wav> {
        let mut f = BufWriter::with_capacity(1 << 20, File::create(path)?);
        let block = channels as u32 * 4;
        f.write_all(b"RIFF\0\0\0\0WAVEfmt ")?;
        f.write_all(&16u32.to_le_bytes())?;
        f.write_all(&3u16.to_le_bytes())?; // IEEE float
        f.write_all(&channels.to_le_bytes())?;
        f.write_all(&rate.to_le_bytes())?;
        f.write_all(&(rate * block).to_le_bytes())?;
        f.write_all(&(block as u16).to_le_bytes())?;
        f.write_all(&32u16.to_le_bytes())?;
        f.write_all(b"data\0\0\0\0")?;
        Ok(Wav { f, frames: 0, channels })
    }
    /// Interleaved samples, `channels` per frame.
    pub fn write(&mut self, s: &[f32]) -> std::io::Result<()> {
        for v in s { self.f.write_all(&v.to_le_bytes())?; }
        self.frames += (s.len() / self.channels as usize) as u64;
        Ok(())
    }
    pub fn silence(&mut self, frames: u64) -> std::io::Result<()> {
        let zero = vec![0u8; 4 * self.channels as usize * 4096];
        let mut left = frames;
        while left > 0 { let n = left.min(4096); self.f.write_all(&zero[..(n as usize) * 4 * self.channels as usize])?; left -= n; }
        self.frames += frames;
        Ok(())
    }
    pub fn finish(mut self) -> std::io::Result<u64> {
        let data = self.frames * self.channels as u64 * 4;
        let (riff, data32) = ((36 + data).min(u32::MAX as u64) as u32, data.min(u32::MAX as u64) as u32);
        self.f.flush()?;
        let mut f = self.f.into_inner().map_err(|e| e.into_error())?;
        f.seek(SeekFrom::Start(4))?; f.write_all(&riff.to_le_bytes())?;
        f.seek(SeekFrom::Start(40))?; f.write_all(&data32.to_le_bytes())?;
        f.flush()?;
        Ok(self.frames)
    }
}

const MINUS_3DB: f32 = std::f32::consts::FRAC_1_SQRT_2;
/// One frame of `n` channels (Windows' usual order: front left, front right, center, LFE, back left, back right, side left,
/// side right) folded to stereo; mono and stereo stay as they are. Loud mixes are kept inside −1…1.
pub fn fold(frame: &[f32], out: &mut Vec<f32>) {
    match frame.len() {
        0 => {}
        1 | 2 => out.extend_from_slice(frame),
        3 => { out.push(frame[0] + MINUS_3DB * frame[2]); out.push(frame[1] + MINUS_3DB * frame[2]); clamp_last(out); }
        4 => { out.push(frame[0] + MINUS_3DB * frame[2]); out.push(frame[1] + MINUS_3DB * frame[3]); clamp_last(out); } // quad: FL FR BL BR
        n => {
            let c = frame[2] * MINUS_3DB;
            let (mut l, mut r) = (frame[0] + c, frame[1] + c);
            if n >= 6 { l += MINUS_3DB * frame[4]; r += MINUS_3DB * frame[5]; }
            if n >= 8 { l += MINUS_3DB * frame[6]; r += MINUS_3DB * frame[7]; }
            out.push(l); out.push(r); clamp_last(out);
        }
    }
}
fn clamp_last(out: &mut [f32]) { let n = out.len(); for v in &mut out[n - 2..] { *v = v.clamp(-1.0, 1.0); } }
pub fn out_channels(n: u16) -> u16 { n.min(2).max(1) }

/// What is known about a track while it records (the page asks for it).
#[derive(Default)]
pub struct Shown { pub kind: String, pub path: PathBuf, pub rate: u32, pub channels: u16, pub frames: u64, pub peak: f32, pub error: Option<String> }

/// A packet of interleaved samples, `channels` each, and when it arrived.
pub struct Packet { pub data: Vec<f32>, pub channels: usize, pub at: Instant }

/// Write packets to a file until the sender goes away. Silences (no packets) longer than 100 ms are filled in by the
/// clock from `t0`, and the first packet is placed where its first sample was heard, so tracks started together line up.
pub fn writer(rx: mpsc::Receiver<Packet>, mut wav: Wav, rate: u32, t0: Instant, shown: Arc<Mutex<Shown>>) -> JoinHandle<()> {
    std::thread::spawn(move || {
        let due = |at: Instant| (at.saturating_duration_since(t0).as_secs_f64() * rate as f64) as i64;
        let (mut first, mut buf) = (true, Vec::<f32>::new());
        let fail = |e: std::io::Error, shown: &Arc<Mutex<Shown>>| { shown.lock().unwrap().error = Some(e.to_string()); };
        while let Ok(p) = rx.recv() {
            let n = (p.data.len() / p.channels.max(1)) as i64;
            let behind = due(p.at) - n - wav.frames as i64;
            if behind > 0 && (first || behind > rate as i64 / 10) { if let Err(e) = wav.silence(behind as u64) { fail(e, &shown); break; } }
            first = false;
            buf.clear();
            let mut peak = 0f32;
            for fr in p.data.chunks(p.channels.max(1)) { fold(fr, &mut buf); }
            for v in &buf { peak = peak.max(v.abs()); }
            if let Err(e) = wav.write(&buf) { fail(e, &shown); break; }
            let mut s = shown.lock().unwrap(); s.frames = wav.frames; s.peak = s.peak.max(peak);
        }
        // Stopped: silence up to now (desktop sound that ended before the recording did).
        let behind = due(Instant::now()) - wav.frames as i64;
        if behind > rate as i64 / 10 { let _ = wav.silence(behind as u64); }
        match wav.finish() { Ok(f) => shown.lock().unwrap().frames = f, Err(e) => fail(e, &shown) }
    })
}

// ───────────────────────── a recording session

struct Session { stop: mpsc::Sender<()>, owner: JoinHandle<()>, writers: Vec<JoinHandle<()>>, tracks: Vec<Arc<Mutex<Shown>>>, t0: Instant }
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

/// A source the session reads: a device by name (empty: none), as microphone or loopback.
#[derive(Clone)]
struct Want { kind: &'static str, device: String }

fn fake() -> bool { std::env::var_os("FORGE_FAKE_AUDIO").is_some() }

fn devices() -> Result<Value, String> {
    if fake() { return Ok(json!({ "inputs": [{ "name": "Test microphone", "channels": 1, "default": true }], "outputs": [{ "name": "Test speakers (8 channels)", "channels": 8, "default": true }] })); }
    native::devices()
}

fn start(q: &Query) -> Result<Value, String> {
    let mut slot = SESSION.lock().unwrap();
    if slot.is_some() { return Err("Already recording".into()); }
    let dir = PathBuf::from(q.get("dir").ok_or("No folder for the recording")?);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Can’t make the folder {}: {e}", dir.display()))?;
    let base = q.get("name").cloned().unwrap_or_else(|| "Recording".into());
    let mut wants = vec![];
    if let Some(m) = q.get("mic").filter(|s| !s.is_empty()) { wants.push(Want { kind: "mic", device: m.clone() }); }
    if let Some(d) = q.get("desktop").filter(|s| !s.is_empty()) { wants.push(Want { kind: "desktop", device: d.clone() }); }
    if wants.is_empty() { return Err("Pick a microphone or the desktop sound to record".into()); }
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<Vec<(Want, u32, u16, mpsc::Sender<Packet>)>, String>>();
    let (send_tx, send_rx) = mpsc::channel::<Vec<(Want, u32, u16, mpsc::Sender<Packet>)>>();
    // The thread that owns the devices' streams (they must stay on the thread that made them) until Stop.
    let wants2 = wants.clone();
    let owner = std::thread::spawn(move || {
        if fake() { fake_capture(wants2, ready_tx, send_rx, stop_rx) } else { native::capture(wants2, ready_tx, send_rx, stop_rx) }
    });
    let opened = ready_rx.recv().map_err(|_| "The recording stopped before it started".to_string())??;
    let t0 = Instant::now();
    let (mut writers, mut tracks, mut senders) = (vec![], vec![], vec![]);
    for (w, rate, ch) in opened.iter().map(|(w, r, c, _)| (w.clone(), *r, *c)) {
        let path = free_name(&dir, &format!("{base} {}", if w.kind == "mic" { "mic" } else { "desktop" }));
        let wav = Wav::create(&path, rate, out_channels(ch)).map_err(|e| format!("Can’t write {}: {e}", path.display()))?;
        let shown = Arc::new(Mutex::new(Shown { kind: w.kind.into(), path: path.clone(), rate, channels: out_channels(ch), ..Default::default() }));
        let (tx, rx) = mpsc::channel::<Packet>();
        writers.push(writer(rx, wav, rate, t0, shown.clone()));
        tracks.push(shown); senders.push((w, rate, ch, tx));
    }
    let _ = send_tx.send(senders);
    let files: Vec<Value> = tracks.iter().map(|t| { let t = t.lock().unwrap(); json!({ "kind": t.kind, "path": t.path, "rate": t.rate, "channels": t.channels }) }).collect();
    *slot = Some(Session { stop: stop_tx, owner, writers, tracks, t0 });
    Ok(json!({ "files": files, "from": opened.iter().map(|(w, r, c, _)| json!({ "kind": w.kind, "device": w.device, "rate": r, "channels": c })).collect::<Vec<_>>() }))
}

fn free_name(dir: &Path, base: &str) -> PathBuf {
    let mut p = dir.join(format!("{base}.wav"));
    let mut i = 2;
    while p.exists() { p = dir.join(format!("{base} {i}.wav")); i += 1; }
    p
}

fn level() -> Value {
    let slot = SESSION.lock().unwrap();
    let Some(s) = slot.as_ref() else { return json!({ "recording": false }) };
    let tracks: Vec<Value> = s.tracks.iter().map(|t| { let mut t = t.lock().unwrap(); let p = t.peak; t.peak = 0.0; json!({ "kind": t.kind, "peak": p, "seconds": t.frames as f64 / t.rate.max(1) as f64, "error": t.error }) }).collect();
    json!({ "recording": true, "seconds": s.t0.elapsed().as_secs_f64(), "tracks": tracks })
}

fn stop() -> Result<Value, String> {
    let s = SESSION.lock().unwrap().take().ok_or("Not recording")?;
    let _ = s.stop.send(());
    let _ = s.owner.join();
    for w in s.writers { let _ = w.join(); }
    let files: Vec<Value> = s.tracks.iter().map(|t| { let t = t.lock().unwrap(); json!({ "kind": t.kind, "path": t.path, "seconds": t.frames as f64 / t.rate.max(1) as f64, "rate": t.rate, "channels": t.channels, "error": t.error }) }).collect();
    Ok(json!({ "files": files }))
}

type Opened = Vec<(Want, u32, u16, mpsc::Sender<Packet>)>;

/// The test devices: a mono microphone with a 440 Hz tone, and 8-channel speakers with a 660 Hz tone in front left and
/// right (and a little in the surrounds) that go quiet — send nothing, as Windows does — from 0.3 s to 0.6 s.
fn fake_capture(wants: Vec<Want>, ready: mpsc::Sender<Result<Opened, String>>, get: mpsc::Receiver<Opened>, stop: mpsc::Receiver<()>) {
    let placeholder: Opened = wants.iter().map(|w| (w.clone(), 48000, if w.kind == "mic" { 1 } else { 8 }, mpsc::channel().0)).collect();
    if ready.send(Ok(placeholder)).is_err() { return; }
    let Ok(opened) = get.recv() else { return };
    let t0 = Instant::now();
    let mut sent = vec![0u64; opened.len()];
    loop {
        if stop.recv_timeout(std::time::Duration::from_millis(10)).is_ok() { return; }
        let now = Instant::now();
        let due = (now.duration_since(t0).as_secs_f64() * 48000.0) as u64;
        for (i, (w, _, ch, tx)) in opened.iter().enumerate() {
            let n = due - sent[i];
            let quiet = w.kind == "desktop" && (14400..28800).contains(&sent[i]);
            if !quiet {
                let mut data = Vec::with_capacity(n as usize * *ch as usize);
                for k in 0..n {
                    let t = (sent[i] + k) as f32 / 48000.0;
                    if *ch == 1 { data.push(0.5 * (t * 440.0 * std::f32::consts::TAU).sin()); }
                    else { let v = 0.4 * (t * 660.0 * std::f32::consts::TAU).sin(); data.extend_from_slice(&[v, v, 0.0, 0.3, 0.2 * v, 0.2 * v, 0.0, 0.0]); }
                }
                let _ = tx.send(Packet { data, channels: *ch as usize, at: now });
            }
            sent[i] = due;
        }
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

    pub fn devices() -> Result<Value, String> {
        let host = cpal::default_host();
        let (di, doo) = (host.default_input_device().and_then(|d| d.name().ok()), host.default_output_device().and_then(|d| d.name().ok()));
        let list = |it: Result<Box<dyn Iterator<Item = cpal::Device>>, String>, def: &Option<String>, input: bool| -> Vec<Value> {
            it.map(|ds| ds.filter_map(|d| { let n = d.name().ok()?; let ch = if input { d.default_input_config().ok()?.channels() } else { d.default_output_config().ok()?.channels() }; Some(json!({ "name": n, "channels": ch, "default": Some(&n) == def.as_ref() })) }).collect()).unwrap_or_default()
        };
        let ins = list(host.input_devices().map(|d| Box::new(d) as Box<dyn Iterator<Item = cpal::Device>>).map_err(|e| e.to_string()), &di, true);
        let outs = list(host.output_devices().map(|d| Box::new(d) as Box<dyn Iterator<Item = cpal::Device>>).map_err(|e| e.to_string()), &doo, false);
        Ok(json!({ "inputs": ins, "outputs": outs }))
    }

    fn find(w: &Want) -> Result<(cpal::Device, cpal::SupportedStreamConfig), String> {
        let host = cpal::default_host();
        let mic = w.kind == "mic";
        let dev = if w.device == "default" { if mic { host.default_input_device() } else { host.default_output_device() } }
            else { (if mic { host.input_devices() } else { host.output_devices() }).map_err(|e| e.to_string())?.find(|d| d.name().ok().as_deref() == Some(&w.device)) };
        let dev = dev.ok_or_else(|| format!("Can’t find {}", w.device))?;
        // The desktop sound is read from the output device itself (WASAPI loopback), in its own format.
        let cfg = if mic { dev.default_input_config() } else { dev.default_output_config() }.map_err(|e| format!("{}: {e}", w.device))?;
        Ok((dev, cfg))
    }

    pub fn capture(wants: Vec<Want>, ready: mpsc::Sender<Result<Opened, String>>, get: mpsc::Receiver<Opened>, stop: mpsc::Receiver<()>) {
        let mut found = vec![];
        for w in &wants { match find(w) { Ok(f) => found.push((w.clone(), f)), Err(e) => { let _ = ready.send(Err(e)); return; } } }
        let placeholder: Opened = found.iter().map(|(w, (_, c))| (w.clone(), c.sample_rate().0, c.channels(), mpsc::channel().0)).collect();
        if ready.send(Ok(placeholder)).is_err() { return; }
        let Ok(opened) = get.recv() else { return };
        let mut streams = vec![];
        for ((_, (dev, cfg)), (w, _, ch, tx)) in found.into_iter().zip(opened.into_iter()) {
            let ch = ch as usize;
            let err = { let k = w.kind; move |e: cpal::StreamError| eprintln!("record {k}: {e}") };
            let sc: cpal::StreamConfig = cfg.config();
            let s = match cfg.sample_format() {
                cpal::SampleFormat::F32 => { let tx = tx.clone(); dev.build_input_stream(&sc, move |d: &[f32], _: &_| { let _ = tx.send(Packet { data: d.to_vec(), channels: ch, at: Instant::now() }); }, err, None) }
                cpal::SampleFormat::I16 => { let tx = tx.clone(); dev.build_input_stream(&sc, move |d: &[i16], _: &_| { let _ = tx.send(Packet { data: d.iter().map(|v| *v as f32 / 32768.0).collect(), channels: ch, at: Instant::now() }); }, err, None) }
                cpal::SampleFormat::I32 => { let tx = tx.clone(); dev.build_input_stream(&sc, move |d: &[i32], _: &_| { let _ = tx.send(Packet { data: d.iter().map(|v| *v as f32 / 2147483648.0).collect(), channels: ch, at: Instant::now() }); }, err, None) }
                f => { eprintln!("record: {f:?} samples aren’t read"); continue; }
            };
            match s { Ok(s) => { let _ = s.play(); streams.push(s); } Err(e) => eprintln!("record {}: {e}", w.device) }
        }
        let _ = stop.recv();
        drop(streams);
    }
}

#[cfg(not(windows))]
mod native {
    use super::*;
    pub fn devices() -> Result<Value, String> { Err("Recording sound needs ClipForge on Windows".into()) }
    pub fn capture(_: Vec<Want>, ready: mpsc::Sender<Result<Opened, String>>, _: mpsc::Receiver<Opened>, _: mpsc::Receiver<()>) { let _ = ready.send(Err("Recording sound needs ClipForge on Windows".into())); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folds_7_1_to_stereo() {
        let mut out = vec![];
        fold(&[0.2, 0.1, 0.0, 0.9, 0.0, 0.0, 0.0, 0.0], &mut out);
        assert_eq!(out, vec![0.2, 0.1]); // the LFE is left out
        out.clear(); fold(&[0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0], &mut out);
        assert!((out[0] - 0.5 * MINUS_3DB).abs() < 1e-6 && (out[1] - out[0]).abs() < 1e-6); // center in both
        out.clear(); fold(&[1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0], &mut out);
        assert_eq!(out[0], 1.0); // kept inside −1…1
        out.clear(); fold(&[0.3], &mut out); assert_eq!(out, vec![0.3]);
    }
    #[test]
    fn writes_wav_and_fills_silences() {
        let dir = std::env::temp_dir().join(format!("cfrec{}", std::process::id())); std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.wav");
        let shown = Arc::new(Mutex::new(Shown::default()));
        let t0 = Instant::now() - std::time::Duration::from_millis(500);
        let (tx, rx) = mpsc::channel();
        let h = writer(rx, Wav::create(&path, 1000, 2).unwrap(), 1000, t0, shown.clone());
        // 8-channel packet of 100 frames arriving 500 ms after t0: 400 frames of silence go first.
        tx.send(Packet { data: vec![0.25; 800], channels: 8, at: t0 + std::time::Duration::from_millis(500) }).unwrap();
        drop(tx); h.join().unwrap();
        let b = std::fs::read(&path).unwrap();
        assert_eq!(&b[0..4], b"RIFF"); assert_eq!(u16::from_le_bytes([b[22], b[23]]), 2); assert_eq!(u16::from_le_bytes([b[20], b[21]]), 3);
        let frames = u32::from_le_bytes([b[40], b[41], b[42], b[43]]) as usize / 8;
        assert!(frames >= 500, "{frames}");
        let s = |i: usize| f32::from_le_bytes([b[44 + i * 4], b[45 + i * 4], b[46 + i * 4], b[47 + i * 4]]);
        assert_eq!(s(0), 0.0); assert_eq!(s(399 * 2), 0.0);
        assert!((s(400 * 2) - (0.25 + 0.25 * MINUS_3DB * 3.0).min(1.0)).abs() < 1e-5, "{}", s(800));
        std::fs::remove_dir_all(dir).ok();
    }
}

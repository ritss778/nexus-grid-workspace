//! One C entry point for every product: `gf_call(json) -> json`. C# (shell), Python (dashboard) and Kotlin (Android) all use it.
//! Long work carries a `job` number: `gf_progress(job)` tells how far it is and `gf_cancel(job)` stops it.
//! The caller decides which paths a person may touch and checks that BEFORE it calls; this library has no idea of people.
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::UNIX_EPOCH;

use anyhow::{Context, Result, bail};
use rf_archive::{CompressOptions, Format, Options, PasswordError, Place, Progress, Taken};
use rf_core::{filediff, panecompare, rename, treecompare, treemap};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

static EN: LazyLock<HashMap<String, String>> = LazyLock::new(|| serde_json::from_str(include_str!("en.json")).unwrap_or_default());
fn english(t: &'static str) -> &'static str { EN.get(t).map_or(t, |s| s.as_str()) }

#[derive(Default)]
struct Job { stop: AtomicBool, done: AtomicU64, total: AtomicU64, now: Mutex<String> }
static JOBS: LazyLock<Mutex<HashMap<u64, Arc<Job>>>> = LazyLock::new(Default::default);
struct Running(u64, Arc<Job>);
impl Running {
    fn start(id: u64) -> Self { let j = Arc::new(Job::default()); if id != 0 { JOBS.lock().unwrap().insert(id, j.clone()); } Running(id, j) }
    fn stopped(&self) -> bool { self.1.stop.load(Ordering::Relaxed) }
    fn tell(&self, p: Progress) { self.1.done.store(p.done_bytes, Ordering::Relaxed); self.1.total.store(p.total_bytes, Ordering::Relaxed); *self.1.now.lock().unwrap() = p.current; }
}
impl Drop for Running { fn drop(&mut self) { if self.0 != 0 { JOBS.lock().unwrap().remove(&self.0); } } }

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Call {
    Version,
    /// What an archive holds. `limit` cuts very long lists.
    ArcList { path: PathBuf, #[serde(default)] password: Option<String>, #[serde(default)] limit: usize },
    /// Unpacks everything, or only the entries in `only`. A single top folder is not wrapped in a second one.
    ArcExtract { path: PathBuf, to: PathBuf, #[serde(default)] only: Vec<String>, #[serde(default)] password: Option<String>, #[serde(default)] max_bytes: Option<u64>, #[serde(default)] flat: bool, #[serde(default)] clash: Clash, #[serde(default)] job: u64 },
    ArcCreate { sources: Vec<PathBuf>, to: PathBuf, #[serde(default)] format: String, #[serde(default)] level: Option<u32>, #[serde(default)] password: Option<String>, #[serde(default)] volume: Option<u64>, #[serde(default)] job: u64 },
    ArcAdd { path: PathBuf, sources: Vec<PathBuf>, #[serde(default)] dir: String, #[serde(default)] password: Option<String>, #[serde(default)] job: u64 },
    ArcDelete { path: PathBuf, names: Vec<String>, #[serde(default)] password: Option<String>, #[serde(default)] job: u64 },
    ArcRename { path: PathBuf, from: String, to: String, #[serde(default)] password: Option<String>, #[serde(default)] job: u64 },
    ArcMkdir { path: PathBuf, #[serde(default)] dir: String, name: String, #[serde(default)] password: Option<String>, #[serde(default)] job: u64 },
    /// New names for many files, with the reason where a name can't be used, and the safe order to rename them in.
    Rename { items: Vec<Item>, how: How, #[serde(default)] with_ext: bool, #[serde(default)] existing: Vec<String> },
    /// What two folders do not have in common, subfolders included.
    Compare { left: PathBuf, right: PathBuf, #[serde(default)] contents: bool, #[serde(default)] limit: usize, #[serde(default)] job: u64 },
    DiffText { left: String, right: String },
    /// Where the space goes: the folders and files of one folder, biggest first, each with its place in a w x h treemap.
    Usage { path: PathBuf, w: f32, h: f32, #[serde(default)] limit: usize, #[serde(default)] job: u64 },
    /// Files with the same contents, biggest waste first.
    Duplicates { path: PathBuf, #[serde(default)] min: u64, #[serde(default)] job: u64 },
}
#[derive(Deserialize, Default, Clone, Copy)] #[serde(rename_all = "snake_case")] enum Clash { #[default] Keep, Replace, Skip }
#[derive(Deserialize)] struct Item { name: String, #[serde(default)] dir: bool, #[serde(default)] modified: i64, #[serde(default)] created: i64 }
#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case")]
enum How { Replace { find: String, #[serde(default)] with: String, #[serde(default)] ignore_case: bool, #[serde(default)] regex: bool }, Pattern { pattern: String, #[serde(default = "one")] start: i64, #[serde(default = "one")] step: i64 }, Lower, Upper, Title, Around { #[serde(default)] before: String, #[serde(default)] after: String } }
fn one() -> i64 { 1 }

fn ms(m: &std::fs::Metadata) -> i64 { m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64) }
fn opts(password: Option<String>, only: Vec<String>, max_bytes: Option<u64>) -> Options { Options { password, only, max_bytes, ..Default::default() } }
fn level(f: Format, l: Option<u32>) -> u32 { l.unwrap_or(if matches!(f, Format::TarZst) { 3 } else { 5 }) }

struct Disk { l: PathBuf, r: PathBuf }
impl treecompare::TreeSource for Disk {
    fn list(&mut self, side: treecompare::Side, rel: &str) -> std::io::Result<Vec<treecompare::TreeItem>> {
        let root = if matches!(side, treecompare::Side::Left) { &self.l } else { &self.r };
        let mut v = Vec::new();
        for e in std::fs::read_dir(root.join(rel))? { let e = e?; let link = e.file_type()?.is_symlink(); let m = e.metadata()?; v.push(treecompare::TreeItem { name: e.file_name().to_string_lossy().into_owned(), dir: m.is_dir(), size: m.len(), modified_ms: ms(&m), link }); }
        Ok(v)
    }
    fn same_content(&mut self, left: &str, right: &str, _p: &panecompare::ContentPair) -> std::io::Result<Option<bool>> {
        let (mut a, mut b) = (std::fs::File::open(self.l.join(left))?, std::fs::File::open(self.r.join(right))?);
        Ok(filediff::first_difference(&mut a, &mut b, &|| false)?.is_none().into())
    }
}
fn mark(m: Option<panecompare::Mark>) -> &'static str { use panecompare::Mark::*; match m { None => "", Some(Unique) => "only", Some(Newer) => "newer", Some(Older) => "older", Some(Differs) => "size", Some(KindDiffers) => "kind", Some(ContentDiffers) => "content", Some(DiffersInside) => "inside" } }

/// Size and number of files below a folder; links are not followed.
fn weigh(p: &Path, run: &Running) -> (u64, u64) {
    let (mut size, mut files, mut todo) = (0, 0, vec![p.to_path_buf()]);
    while let Some(d) = todo.pop() {
        if run.stopped() { break; }
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() { let Ok(t) = e.file_type() else { continue }; if t.is_symlink() { continue; } if t.is_dir() { todo.push(e.path()); } else if let Ok(m) = e.metadata() { size += m.len(); files += 1; run.1.done.fetch_add(1, Ordering::Relaxed); } }
    }
    (size, files)
}
fn hash(p: &Path, max: u64, run: &Running) -> std::io::Result<[u8; 32]> {
    let mut f = std::fs::File::open(p)?.take(max); let mut h = Sha256::new(); let mut b = vec![0u8; 1 << 18];
    loop { if run.stopped() { return Err(std::io::ErrorKind::Interrupted.into()); } let n = f.read(&mut b)?; if n == 0 { break; } h.update(&b[..n]); }
    Ok(h.finalize().into())
}

fn answer(c: Call) -> Result<Value> {
    Ok(match c {
        Call::Version => json!({ "name": "nexus-files", "version": env!("CARGO_PKG_VERSION"), "archives": rf_archive::formats() }),
        Call::ArcList { path, password, limit } => {
            let l = rf_archive::list_with(&path, &opts(password, vec![], None))?; let n = l.len(); let size: u64 = l.iter().map(|e| e.size).sum(); let cut = if limit == 0 { n } else { limit };
            json!({ "count": n, "size": size, "editable": rf_archive::is_editable(&path), "entries": l.into_iter().take(cut).map(|e| json!({ "path": e.path, "dir": e.is_dir, "size": e.size, "packed": e.packed, "modified": e.modified_ms, "locked": e.encrypted })).collect::<Vec<_>>() })
        }
        Call::ArcExtract { path, to, only, password, max_bytes, flat, clash, job } => {
            let run = Running::start(job); let place = if flat { Place::Folder } else { Place::Smart };
            let (s, at) = rf_archive::extract_asking(&path, &to, place, &opts(password, only, max_bytes), &mut |f| Some(vec![match clash { Clash::Keep => Taken::KeepBoth, Clash::Replace => Taken::Replace, Clash::Skip => Taken::Skip }; f.len()]), &mut |p| run.tell(p), &|| run.stopped())?;
            json!({ "to": at, "files": s.files, "dirs": s.dirs, "bytes": s.bytes, "skipped": s.skipped })
        }
        Call::ArcCreate { sources, to, format, level: l, password, volume, job } => {
            let run = Running::start(job); let f = match format.as_str() { "" | "zip" => Format::Zip, "7z" => Format::SevenZ, "tar" => Format::Tar, "tar.gz" => Format::TarGz, "tar.zst" => Format::TarZst, o => bail!("Unknown archive type: {o}") };
            if password.is_some() && !f.encrypts() { bail!("Only ZIP and 7z archives can have a password."); }
            if to.exists() { bail!("A file with this name already exists."); }
            let s = rf_archive::compress_with(&sources, &to, f, level(f, l), &CompressOptions { password, volume_size: volume, ..Default::default() }, &mut |p| run.tell(p), &|| run.stopped())?;
            json!({ "to": s.path, "files": s.files, "bytes": s.bytes, "size": s.archive_bytes })
        }
        Call::ArcAdd { path, sources, dir, password, job } => { let run = Running::start(job); rf_archive::add(&path, &sources, &dir, &opts(password, vec![], None), &mut |p| run.tell(p), &|| run.stopped())?; json!({}) }
        Call::ArcDelete { path, names, password, job } => { let run = Running::start(job); rf_archive::delete(&path, &names, &opts(password, vec![], None), &mut |p| run.tell(p), &|| run.stopped())?; json!({}) }
        Call::ArcRename { path, from, to, password, job } => { rename::validate(&to)?; let run = Running::start(job); rf_archive::rename(&path, &from, &to, &opts(password, vec![], None), &mut |p| run.tell(p), &|| run.stopped())?; json!({}) }
        Call::ArcMkdir { path, dir, name, password, job } => { rename::validate(&name)?; let run = Running::start(job); rf_archive::create_dir(&path, &dir, &name, &opts(password, vec![], None), &mut |p| run.tell(p), &|| run.stopped())?; json!({}) }
        Call::Rename { items, how, with_ext, existing } => {
            let it: Vec<_> = items.iter().map(|i| rename::RenameItem::new(&i.name, i.dir, i.modified).with_created(i.created)).collect();
            let mode = match how { How::Replace { find, with, ignore_case, regex } => rename::Mode::FindReplace { find, replace: with, case_insensitive: ignore_case, regex }, How::Pattern { pattern, start, step } => rename::Mode::Pattern { pattern, start, step }, How::Lower => rename::Mode::Case(rename::CaseKind::Lower), How::Upper => rename::Mode::Case(rename::CaseKind::Upper), How::Title => rename::Mode::Case(rename::CaseKind::Title), How::Around { before, after } => rename::Mode::PrefixSuffix { prefix: before, suffix: after } };
            let mut spec = rename::RenameSpec::new(mode); spec.include_ext = with_ext; spec.existing = existing; let out = rename::compute(&it, &spec); let ok = out.iter().all(|r| r.is_ok());
            let steps = if ok { let pairs: Vec<_> = items.iter().zip(&out).map(|(a, b)| (a.name.clone(), b.as_ref().unwrap().clone())).collect(); rename::plan(&pairs, |i| format!(".nexus-rename-{}-{i}", std::process::id())) } else { vec![] };
            json!({ "ok": ok, "names": out.iter().map(|r| match r { Ok(n) => json!({ "name": n }), Err(e) => json!({ "error": e.to_string() }) }).collect::<Vec<_>>(), "steps": steps.iter().map(|s| json!([s.from, s.to])).collect::<Vec<_>>() })
        }
        Call::Compare { left, right, contents, limit, job } => {
            let run = Running::start(job); let mut v = Vec::new(); let cut = if limit == 0 { 5000 } else { limit }; let mut n = 0usize;
            let o = treecompare::walk(&mut Disk { l: left, r: right }, &treecompare::Options { contents, ..Default::default() }, &|| run.stopped(), &mut |f| { n += 1; if v.len() < cut { v.push(json!({ "path": f.left.or(f.right).unwrap_or(f.key), "left": mark(f.left_mark), "right": mark(f.right_mark), "in_left": f.left.is_some(), "in_right": f.right.is_some() })); } });
            json!({ "same": !o.differs && o.complete(), "count": n, "items": v, "seen": o.items_seen, "unreadable": o.unreadable_count, "stopped": o.cancelled })
        }
        Call::DiffText { left, right } => {
            let (a, b) = (filediff::split_lines(&left), filediff::split_lines(&right)); let d = filediff::diff_lines(&a, &b, &|| false).context("Stopped")?;
            json!({ "same": d.is_same(), "added": d.added, "removed": d.removed, "rows": d.rows.iter().map(|r| json!([match r.kind { filediff::RowKind::Same => "=", filediff::RowKind::Changed => "~", filediff::RowKind::Removed => "-", filediff::RowKind::Added => "+" }, r.left, r.right])).collect::<Vec<_>>() })
        }
        Call::Usage { path, w, h, limit, job } => {
            let run = Running::start(job); let mut v = Vec::new();
            for e in std::fs::read_dir(&path)?.flatten() { if run.stopped() { bail!("Stopped"); } let t = e.file_type()?; if t.is_symlink() { continue; } let name = e.file_name().to_string_lossy().into_owned(); *run.1.now.lock().unwrap() = name.clone(); let (s, n) = if t.is_dir() { weigh(&e.path(), &run) } else { (e.metadata().map_or(0, |m| m.len()), 1) }; v.push((name, t.is_dir(), s, n)); }
            v.sort_by(|a, b| b.2.cmp(&a.2)); let total: u64 = v.iter().map(|x| x.2).sum(); let files: u64 = v.iter().map(|x| x.3).sum(); let cut = if limit == 0 { 200 } else { limit };
            let shown: Vec<_> = v.iter().take(cut).filter(|x| x.2 > 0).collect(); let r = treemap::squarify(&shown.iter().map(|x| x.2).collect::<Vec<_>>(), treemap::Rect::new(0., 0., w, h));
            json!({ "size": total, "files": files, "items": shown.iter().zip(r).map(|(x, r)| json!({ "name": x.0, "dir": x.1, "size": x.2, "files": x.3, "r": [r.x, r.y, r.w, r.h] })).collect::<Vec<_>>() })
        }
        Call::Duplicates { path, min, job } => {
            let run = Running::start(job); let mut by: HashMap<u64, Vec<PathBuf>> = HashMap::new(); let mut todo = vec![path];
            while let Some(d) = todo.pop() { if run.stopped() { bail!("Stopped"); } for e in std::fs::read_dir(&d).into_iter().flatten().flatten() { let Ok(t) = e.file_type() else { continue }; if t.is_symlink() { continue; } if t.is_dir() { todo.push(e.path()); } else if let Ok(m) = e.metadata() { if m.len() > min.max(1) { by.entry(m.len()).or_default().push(e.path()); } } } }
            by.retain(|_, v| v.len() > 1); run.1.total.store(by.iter().map(|(s, v)| s * v.len() as u64).sum(), Ordering::Relaxed); let mut out = Vec::new();
            for (size, v) in by {
                let mut head: HashMap<[u8; 32], Vec<PathBuf>> = HashMap::new(); for p in v { *run.1.now.lock().unwrap() = p.file_name().unwrap_or_default().to_string_lossy().into_owned(); if let Ok(h) = hash(&p, 65536, &run) { head.entry(h).or_default().push(p); } if run.stopped() { bail!("Stopped"); } }
                for g in head.into_values().filter(|g| g.len() > 1) { let mut full: HashMap<[u8; 32], Vec<PathBuf>> = HashMap::new(); for p in g { let h = hash(&p, u64::MAX, &run); if run.stopped() { bail!("Stopped"); } run.1.done.fetch_add(size, Ordering::Relaxed); if let Ok(h) = h { full.entry(h).or_default().push(p); } } for mut s in full.into_values().filter(|s| s.len() > 1) { s.sort(); out.push((size, s)); } }
            }
            out.sort_by_key(|(s, v)| std::cmp::Reverse(s * (v.len() as u64 - 1))); json!({ "waste": out.iter().map(|(s, v)| s * (v.len() as u64 - 1)).sum::<u64>(), "groups": out.iter().take(500).map(|(s, v)| json!({ "size": s, "paths": v })).collect::<Vec<_>>() })
        }
    })
}

/// Runs one call. Always answers with JSON: `{"ok":true,"data":...}` or `{"ok":false,"error":"...","password":"required|wrong"}`.
pub fn call(input: &str) -> String {
    rf_archive::tr::set_translator(english); rf_core::tr::set_translator(english);
    let r = std::panic::catch_unwind(|| serde_json::from_str::<Call>(input).context("Bad request").and_then(answer));
    match r {
        Ok(Ok(v)) => json!({ "ok": true, "data": v }),
        Ok(Err(e)) => { let pw = e.downcast_ref::<PasswordError>().map(|p| if matches!(p, PasswordError::Wrong) { "wrong" } else { "required" }); let stop = e.downcast_ref::<rf_archive::Cancelled>().is_some(); json!({ "ok": false, "error": if stop { "Stopped".into() } else { format!("{e:#}") }, "password": pw, "stopped": stop }) }
        Err(_) => json!({ "ok": false, "error": "This file could not be read. It may be damaged." }),
    }.to_string()
}

/// # Safety
/// `input` is a NUL-terminated UTF-8 text; the answer has to go back to `gf_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gf_call(input: *const c_char) -> *mut c_char {
    let s = if input.is_null() { "" } else { unsafe { CStr::from_ptr(input) }.to_str().unwrap_or("") };
    CString::new(call(s)).unwrap_or_default().into_raw()
}
/// # Safety
/// `p` came from this library and is freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gf_free(p: *mut c_char) { if !p.is_null() { drop(unsafe { CString::from_raw(p) }); } }
#[unsafe(no_mangle)]
pub extern "C" fn gf_cancel(job: u64) { if let Some(j) = JOBS.lock().unwrap().get(&job) { j.stop.store(true, Ordering::Relaxed); } }
#[unsafe(no_mangle)]
pub extern "C" fn gf_progress(job: u64) -> *mut c_char {
    let j = JOBS.lock().unwrap().get(&job).cloned(); let v = match j { Some(j) => json!({ "done": j.done.load(Ordering::Relaxed), "total": j.total.load(Ordering::Relaxed), "now": *j.now.lock().unwrap() }), None => Value::Null };
    CString::new(v.to_string()).unwrap_or_default().into_raw()
}

/// The same three calls for Android (Kotlin object `filecore.FileCore`).
#[cfg(target_os = "android")]
mod android {
    use jni::{JNIEnv, objects::{JClass, JString}, sys::{jlong, jstring}};
    use std::ffi::{CStr, CString};
    fn out(env: &mut JNIEnv, s: &str) -> jstring { env.new_string(s).map(|j| j.into_raw()).unwrap_or(std::ptr::null_mut()) }
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_filecore_FileCore_call(mut env: JNIEnv, _: JClass, input: JString) -> jstring {
        let s: String = env.get_string(&input).map(|x| x.into()).unwrap_or_default(); let r = super::call(&s); out(&mut env, &r)
    }
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_filecore_FileCore_cancel(_: JNIEnv, _: JClass, job: jlong) { super::gf_cancel(job as u64) }
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_filecore_FileCore_progress(mut env: JNIEnv, _: JClass, job: jlong) -> jstring {
        let p = super::gf_progress(job as u64); let s = unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned(); drop(unsafe { CString::from_raw(p) }); out(&mut env, &s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn go(v: Value) -> Value { let r: Value = serde_json::from_str(&call(&v.to_string())).unwrap(); r }
    fn dir(n: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("gf-{}-{n}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

    #[test] fn zip_and_7z_with_password_round_trip() {
        let d = dir("arc"); std::fs::create_dir_all(d.join("in/sub")).unwrap(); std::fs::write(d.join("in/a.txt"), "hello").unwrap(); std::fs::write(d.join("in/sub/ü.txt"), vec![7u8; 100_000]).unwrap();
        for f in ["zip", "7z"] {
            let a = d.join(format!("x.{f}")); let r = go(json!({"op":"arc_create","sources":[d.join("in")],"to":a,"format":f,"password":"s3cret"})); assert_eq!(r["ok"], true, "{r}");
            let r = go(json!({"op":"arc_extract","path":a,"to":d.join(format!("out-{f}"))})); assert_eq!(r["ok"], false, "{r}"); assert_eq!(r["password"], "required", "{r}");
            let r = go(json!({"op":"arc_extract","path":a,"to":d.join(format!("out-{f}")),"password":"nope"})); assert_eq!(r["password"], "wrong", "{r}");
            let o = d.join(format!("ok-{f}")); let r = go(json!({"op":"arc_extract","path":a,"to":o,"password":"s3cret"})); assert_eq!(r["ok"], true, "{r}"); assert_eq!(std::fs::read(o.join("in/sub/ü.txt")).unwrap().len(), 100_000);
        }
    }
    #[test] fn archive_can_be_edited_and_listed() {
        let d = dir("edit"); std::fs::write(d.join("a.txt"), "1").unwrap(); std::fs::write(d.join("b.txt"), "2").unwrap(); let a = d.join("x.zip");
        assert_eq!(go(json!({"op":"arc_create","sources":[d.join("a.txt")],"to":a}))["ok"], true); assert_eq!(go(json!({"op":"arc_add","path":a,"sources":[d.join("b.txt")],"dir":"new"}))["ok"], true);
        assert_eq!(go(json!({"op":"arc_rename","path":a,"from":"a.txt","to":"c.txt"}))["ok"], true); assert_eq!(go(json!({"op":"arc_rename","path":a,"from":"c.txt","to":"../c.txt"}))["ok"], false);
        let r = go(json!({"op":"arc_list","path":a})); let n: Vec<_> = r["data"]["entries"].as_array().unwrap().iter().map(|e| e["path"].as_str().unwrap().to_owned()).collect(); assert!(n.iter().any(|x| x == "c.txt") && n.iter().any(|x| x == "new/b.txt"), "{n:?}");
    }
    #[test] fn unpacking_stops_at_the_limit() {
        let d = dir("bomb"); std::fs::write(d.join("z"), vec![0u8; 5_000_000]).unwrap(); let a = d.join("z.zip"); go(json!({"op":"arc_create","sources":[d.join("z")],"to":a}));
        let r = go(json!({"op":"arc_extract","path":a,"to":d.join("o"),"max_bytes":1_000_000})); assert_eq!(r["ok"], false, "{r}");
    }
    #[test] fn renaming_is_safe() {
        let r = go(json!({"op":"rename","items":[{"name":"a.txt"},{"name":"b.txt"}],"how":{"kind":"replace","find":"b","with":"a"}})); assert_eq!(r["data"]["ok"], false); assert!(r["data"]["names"][0]["error"].as_str().unwrap().is_ascii(), "{r}");
        let r = go(json!({"op":"rename","items":[{"name":"x y.TXT"}],"how":{"kind":"title"}})); assert_eq!(r["data"]["names"][0]["name"], "X Y.TXT"); // the ending is left alone unless with_ext says so
        let r = go(json!({"op":"rename","items":[{"name":"x y.TXT"}],"how":{"kind":"title"},"with_ext":true})); assert_eq!(r["data"]["names"][0]["name"], "X Y.txt");
    }
    #[test] fn compare_usage_duplicates() {
        let d = dir("cmp"); for s in ["l", "r"] { std::fs::create_dir_all(d.join(s).join("in")).unwrap(); std::fs::write(d.join(s).join("same"), "same").unwrap(); } std::fs::write(d.join("l/in/only"), "x").unwrap();
        let r = go(json!({"op":"compare","left":d.join("l"),"right":d.join("r"),"contents":true})); assert_eq!(r["data"]["same"], false); assert!(r["data"]["items"].as_array().unwrap().iter().any(|i| i["left"] == "only"), "{r}");
        let r = go(json!({"op":"duplicates","path":d})); assert_eq!(r["data"]["groups"].as_array().unwrap().len(), 1, "{r}"); assert_eq!(r["data"]["waste"], 4);
        let r = go(json!({"op":"usage","path":d,"w":100,"h":50})); assert_eq!(r["data"]["size"], 9, "{r}");
        let r = go(json!({"op":"diff_text","left":"a\nb","right":"a\nc"})); assert_eq!(r["data"]["same"], false);
    }
    #[test] fn nonsense_is_answered() { assert_eq!(go(json!({"op":"what"}))["ok"], false); assert_eq!(go(json!({"op":"arc_list","path":"/nope.zip"}))["ok"], false); }
}

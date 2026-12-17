//! Paragraph dedup for dataset sources (`datasets/io/sources.ts`): split on blank lines, drop paragraphs whose normalized text was seen before, rejoin with one blank line.
//! `seen` lives across the samples of one source, so it is a handle the caller keeps.
use crate::bpe::is_ws;
use std::collections::HashSet;

/// `/\n\s*\n/`: a newline, whitespace, and a newline again (the greedy `\s*` backs off to the last newline of the whitespace run).
fn split(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let (mut out, mut start, mut i) = (Vec::new(), 0, 0);
    while i < b.len() {
        if b[i] != b'\n' { i += 1; continue; }
        let mut last = None;
        for (k, c) in s[i + 1..].char_indices() {
            if !is_ws(c) { break; }
            if c == '\n' { last = Some(i + 1 + k); }
        }
        match last { Some(l) => { out.push(&s[start..i]); start = l + 1; i = l + 1; } None => i += 1 }
    }
    out.push(&s[start..]);
    out
}

/// `.toLowerCase().replace(/\s+/g, " ").trim()`
fn norm(p: &str) -> String {
    let mut out = String::with_capacity(p.len());
    let mut gap = false;
    for c in p.to_lowercase().chars() {
        if is_ws(c) { gap = true; continue; }
        if gap && !out.is_empty() { out.push(' '); }
        gap = false;
        out.push(c);
    }
    out
}

#[no_mangle]
pub extern "C" fn jb_dedup_new() -> *mut HashSet<String> { Box::into_raw(Box::default()) }

/// # Safety
/// `h` came from `jb_dedup_new` and is not used again.
#[no_mangle]
pub unsafe extern "C" fn jb_dedup_free(h: *mut HashSet<String>) { drop(Box::from_raw(h)); }

/// Buffer: one status byte (0 = every paragraph dropped, 1 = kept some), then the kept paragraphs joined by a blank line.
///
/// # Safety
/// `h` is a live handle; `text` holds `len` bytes of UTF-8.
#[no_mangle]
pub unsafe extern "C" fn jb_dedup(h: *mut HashSet<String>, text: *const u8, len: u32) -> *mut Vec<u8> {
    let seen = &mut *h;
    let s = String::from_utf8_lossy(std::slice::from_raw_parts(text, len as usize)).into_owned();
    let mut out = vec![0u8];
    let mut kept = 0;
    for p in split(&s) {
        let k = norm(p);
        if !k.is_empty() && !seen.insert(k) { continue; }
        if kept > 0 { out.extend_from_slice(b"\n\n"); }
        out.extend_from_slice(p.as_bytes());
        kept += 1;
    }
    out[0] = (kept > 0) as u8;
    Box::into_raw(Box::new(out))
}

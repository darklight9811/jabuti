//! Byte-level BPE encoding (GPT-2 layout), the same function as `BPE.encode` in `tokenizers/app/text/bpe.ts`: pre-tokenise with the GPT-2 pattern, then merge by rank.
//! Large texts are cut at whitespace that follows a non-space ASCII byte, which no token can span, and encoded across the pool.
use crate::par::P;
use rayon::prelude::*;
use regex::Regex;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

pub struct Bpe {
    byte_id: [u32; 256],
    ranks: HashMap<(u32, u32), (u32, u32)>, // (left, right) -> (rank, merged token)
    cache: Vec<Mutex<HashMap<Vec<u8>, Box<[i32]>>>>, // words already merged, in shards so the pool rarely waits on a lock
}

/// JavaScript's `\s`, spelled out: it differs from Unicode White_Space (it has U+FEFF, lacks U+0085), and the TypeScript tokenizer is the reference.
pub(crate) fn is_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\x0B' | '\x0C' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn pattern() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        let ws = r"\t\n\x0B\x0C\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}";
        // the GPT-2 pattern minus its two whitespace alternatives, which need a lookahead and are done by hand in `pretokenize`
        Regex::new(&format!(r"^(?:'s|'t|'re|'ve|'m|'ll|'d| ?\p{{L}}+| ?\p{{N}}+| ?[^{ws}\p{{L}}\p{{N}}]+)")).unwrap()
    })
}

/// Split like /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu.
fn pretokenize<'a>(text: &'a str, mut emit: impl FnMut(&'a str)) {
    let re = pattern();
    let mut pos = 0;
    while pos < text.len() {
        let rest = &text[pos..];
        let c0 = rest.chars().next().unwrap();
        let space_then_word = c0 == ' ' && rest[1..].chars().next().is_some_and(|n| !is_ws(n));
        if is_ws(c0) && !space_then_word {
            let (mut end, mut last) = (pos, pos);
            for (i, ch) in rest.char_indices() {
                if !is_ws(ch) { break; }
                last = pos + i;
                end = pos + i + ch.len_utf8();
            }
            // `\s+(?!\S)` gives back the last space when a word follows (it belongs to that word); a lone space takes the plain `\s+`
            let stop = if end < text.len() && last > pos { last } else { end };
            emit(&text[pos..stop]);
            pos = stop;
        } else {
            let m = re.find(rest).map_or(c0.len_utf8(), |m| m.end());
            emit(&text[pos..pos + m]);
            pos += m;
        }
    }
}

impl Bpe {
    fn word(&self, w: &[u8], out: &mut Vec<i32>) {
        let shard = &self.cache[w.iter().fold(0xcbf29ce484222325u64, |h, &b| (h ^ b as u64).wrapping_mul(0x100000001b3)) as usize % self.cache.len()];
        if let Some(v) = shard.lock().unwrap().get(w) { return out.extend_from_slice(v); }
        let mut s: Vec<u32> = w.iter().map(|&b| self.byte_id[b as usize]).collect();
        while s.len() > 1 {
            let mut best = (u32::MAX, 0usize, 0u32);
            for i in 0..s.len() - 1 {
                if let Some(&(r, m)) = self.ranks.get(&(s[i], s[i + 1])) { if r < best.0 { best = (r, i, m); } }
            }
            if best.0 == u32::MAX { break; }
            s[best.1] = best.2;
            s.remove(best.1 + 1);
        }
        let ids: Vec<i32> = s.iter().map(|&t| t as i32).collect();
        out.extend_from_slice(&ids);
        let mut c = shard.lock().unwrap();
        if c.len() > 4_000 { c.clear(); }
        c.insert(w.to_vec(), ids.into_boxed_slice());
    }

    fn encode(&self, text: &str) -> Vec<i32> {
        let mut out = Vec::with_capacity(text.len() / 3);
        pretokenize(text, |w| self.word(w.as_bytes(), &mut out));
        out
    }
}

/// Build an encoder. `vocab` is "token id" per line, `merges` "left right" per line (no header), `byte_ids` the 256 token ids of the single-byte tokens.
/// Returns null when a merge produces a token that is not in the vocab, which this id-based merge cannot represent: the caller falls back to TypeScript.
///
/// # Safety
/// The buffers must be valid for their lengths; `byte_ids` holds 256 i32.
#[no_mangle]
pub unsafe extern "C" fn jb_bpe_new(vocab: *const u8, vlen: u32, merges: *const u8, mlen: u32, byte_ids: *const i32) -> *mut Bpe {
    let (vocab, merges) = (std::slice::from_raw_parts(vocab, vlen as usize), std::slice::from_raw_parts(merges, mlen as usize));
    let ids: HashMap<&str, u32> = std::str::from_utf8(vocab).unwrap_or("").lines().filter_map(|l| { let (t, i) = l.rsplit_once(' ')?; Some((t, i.parse().ok()?)) }).collect();
    let mut bpe = Bpe { byte_id: [0; 256], ranks: HashMap::new(), cache: (0..64).map(|_| Mutex::new(HashMap::new())).collect() };
    for (b, slot) in bpe.byte_id.iter_mut().enumerate() { *slot = *byte_ids.add(b) as u32; }
    for (rank, line) in std::str::from_utf8(merges).unwrap_or("").lines().enumerate() {
        let Some((a, b)) = line.split_once(' ') else { return std::ptr::null_mut() };
        let (Some(&ia), Some(&ib), Some(&im)) = (ids.get(a), ids.get(b), ids.get(format!("{a}{b}").as_str())) else { return std::ptr::null_mut() };
        bpe.ranks.insert((ia, ib), (rank as u32, im)); // a later duplicate of a pair wins, as in the TypeScript map
    }
    Box::into_raw(Box::new(bpe))
}

/// # Safety
/// `h` comes from `jb_bpe_new` and is not used afterwards.
#[no_mangle]
pub unsafe extern "C" fn jb_bpe_free(h: *mut Bpe) { if !h.is_null() { drop(Box::from_raw(h)); } }

/// Encode UTF-8 `text` into `out` (capacity at least `len`, since a token is at least one byte); returns the number of ids.
///
/// # Safety
/// `h` is live, `text` holds `len` bytes of valid UTF-8, `out` holds `len` i32.
#[no_mangle]
pub unsafe extern "C" fn jb_bpe_encode(h: *const Bpe, text: *const u8, len: u32, out: *mut i32) -> u32 {
    let bpe = &*h;
    let bytes = std::slice::from_raw_parts(text, len as usize);
    let text = std::str::from_utf8_unchecked(bytes);
    // cut points: an ASCII space/newline right after an ASCII non-space byte, about every 256 KB
    let mut cuts = vec![0usize];
    let mut at = 1usize << 18;
    while at < bytes.len() {
        match (at..bytes.len().min(at + (1 << 16))).find(|&i| matches!(bytes[i], b' ' | b'\n') && (0x21..0x7f).contains(&bytes[i - 1])) {
            Some(i) => { cuts.push(i); at = i + (1 << 18); }
            None => at += 1 << 16,
        }
    }
    cuts.push(bytes.len());
    let parts: Vec<Vec<i32>> = cuts.windows(2).collect::<Vec<_>>().into_par_iter().map(|w| bpe.encode(&text[w[0]..w[1]])).collect();
    let o = P(out);
    let mut n = 0;
    for p in &parts { std::ptr::copy_nonoverlapping(p.as_ptr(), o.ptr().add(n), p.len()); n += p.len(); }
    n as u32
}

/// Multiply-shift hash for u64 keys: the pair counts are rebuilt on every merge, so SipHash dominated the loop.
#[derive(Default)]
struct Fx(u64);
impl std::hash::Hasher for Fx {
    fn finish(&self) -> u64 { self.0 ^ (self.0 >> 32) }
    fn write(&mut self, _: &[u8]) { unreachable!() }
    fn write_u64(&mut self, v: u64) { self.0 = (v ^ (v >> 29)).wrapping_mul(0x9E3779B97F4A7C15); }
}

/// Greedy BPE merge loop, exactly as the TypeScript trainer runs it: count adjacent pairs over all words (summed in word order, so float weights add up the same), take the most frequent pair above 1
/// (ties: smallest `a b` text), skip pairs whose merged string is already a token, merge it everywhere.
/// Input text: line 1 = every existing token, space separated; then one word per line, `count tok tok ...`. Output: the merges in order, `a b` per line.
/// Token strings are byte-level alphabet characters, never whitespace, and all in the BMP, so comparing UTF-8 bytes orders them like JavaScript's UTF-16 compare.
///
/// # Safety
/// `inp` holds `len` bytes of UTF-8.
#[no_mangle]
pub unsafe extern "C" fn jb_bpe_train(inp: *const u8, len: u32, target: u32) -> *mut Vec<u8> {
    let text = std::str::from_utf8(std::slice::from_raw_parts(inp, len as usize)).expect("utf-8");
    let mut lines = text.split('\n');
    let mut toks: Vec<&str> = Vec::new();
    let mut id: HashMap<String, u32> = HashMap::new();
    for t in lines.next().unwrap_or("").split(' ').filter(|t| !t.is_empty()) { id.insert(t.to_string(), toks.len() as u32); toks.push(t); }
    let mut name: Vec<String> = toks.iter().map(|t| t.to_string()).collect();
    let mut words: Vec<(Vec<u32>, f64)> = lines
        .filter(|l| !l.is_empty())
        .map(|l| { let mut p = l.split(' '); let n: f64 = p.next().unwrap().parse().unwrap(); (p.map(|t| id[t]).collect(), n) })
        .collect();
    let mut banned: std::collections::HashSet<(u32, u32)> = Default::default();
    let mut out = Vec::new();
    while name.len() < target as usize {
        let mut pairs: HashMap<u64, f64, std::hash::BuildHasherDefault<Fx>> = Default::default();
        for (s, n) in &words { for w in s.windows(2) { *pairs.entry((w[0] as u64) << 32 | w[1] as u64).or_insert(0.0) += n; } }
        let mut best: Option<(u32, u32)> = None;
        let mut bn = 1.0;
        for (&k, &n) in &pairs {
            let k = ((k >> 32) as u32, k as u32);
            if banned.contains(&k) { continue; }
            if n > bn || (n == bn && best.is_some_and(|b| (&name[k.0 as usize], &name[k.1 as usize]) < (&name[b.0 as usize], &name[b.1 as usize]))) { best = Some(k); bn = n; }
        }
        let Some((a, b)) = best else { break };
        let m = format!("{}{}", name[a as usize], name[b as usize]);
        if id.contains_key(&m) { banned.insert((a, b)); continue; }
        out.extend_from_slice(format!("{} {}\n", name[a as usize], name[b as usize]).as_bytes());
        let mid = name.len() as u32;
        id.insert(m.clone(), mid);
        name.push(m);
        for (s, _) in words.iter_mut() {
            if s.len() < 2 { continue; }
            let (mut r, mut i) = (0, 0);
            while i < s.len() { if i + 1 < s.len() && s[i] == a && s[i + 1] == b { s[r] = mid; i += 2 } else { s[r] = s[i]; i += 1 } r += 1; }
            s.truncate(r);
        }
    }
    Box::into_raw(Box::new(out))
}

/// # Safety
/// `h` came from `jb_bpe_train` and is not yet freed.
#[no_mangle]
pub unsafe extern "C" fn jb_buf_len(h: *const Vec<u8>) -> u32 { (*h).len() as u32 }

/// Copy the buffer out and free it.
///
/// # Safety
/// `h` came from `jb_bpe_train`; `out` holds `jb_buf_len` bytes.
#[no_mangle]
pub unsafe extern "C" fn jb_buf_take(h: *mut Vec<u8>, out: *mut u8) {
    let b = Box::from_raw(h);
    std::ptr::copy_nonoverlapping(b.as_ptr(), out, b.len());
}

//! PII scan + redact for governance (`governance/helpers/pii.ts`): the same four detectors in the same order, matching what the JavaScript regexes match.
//! The patterns need lookbehind/lookahead and JavaScript's `\d`/`\w` (ASCII) and `\s` (Unicode list), so they are written out by hand over UTF-8 bytes.
//! Only `\s` in the phone pattern can be non-ASCII; everything else is ASCII, so byte positions are safe to step through.

type Span = (usize, usize, u8); // start, end, detector

fn digit(b: &[u8], p: usize) -> bool { p < b.len() && b[p].is_ascii_digit() }
fn word(c: u8) -> bool { c.is_ascii_alphanumeric() || c == b'_' }

/// Byte length of the JavaScript-`\s` character at `p`, or 0.
fn ws(b: &[u8], p: usize) -> usize {
    let Some(&c) = b.get(p) else { return 0 };
    if matches!(c, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ') { return 1; }
    let t = |n: usize| b.get(p..p + n);
    match c {
        0xC2 if t(2) == Some(&[0xC2, 0xA0]) => 2,
        0xE1 if t(3) == Some(&[0xE1, 0x9A, 0x80]) => 3,
        0xE2 => match t(3) { Some([0xE2, 0x80, x]) if matches!(x, 0x80..=0x8A | 0xA8 | 0xA9 | 0xAF) => 3, Some([0xE2, 0x81, 0x9F]) => 3, _ => 0 },
        0xE3 if t(3) == Some(&[0xE3, 0x80, 0x80]) => 3,
        0xEF if t(3) == Some(&[0xEF, 0xBB, 0xBF]) => 3,
        _ => 0,
    }
}

fn run(b: &[u8], p: usize, n: usize) -> Option<usize> { (p + n <= b.len() && b[p..p + n].iter().all(u8::is_ascii_digit)).then_some(p + n) }
fn opt(b: &[u8], p: usize, c: u8) -> usize { if b.get(p) == Some(&c) { p + 1 } else { p } }

/// `\d{a}\.?\d{b}\.?\d{c}<sep>?\d{d}-?\d{e}(?!\d)` with the separators forced (none of them can be skipped when present).
fn grouped(b: &[u8], i: usize, g: [usize; 5], sep3: u8) -> Option<usize> {
    let mut p = run(b, i, g[0])?;
    p = run(b, opt(b, p, b'.'), g[1])?;
    p = run(b, opt(b, p, b'.'), g[2])?;
    p = opt(b, p, sep3);
    p = run(b, p, g[3])?;
    p = run(b, opt(b, p, b'-'), g[4])?;
    (!digit(b, p)).then_some(p)
}

fn cnpj_ok(d: &[u8; 14]) -> bool {
    if d.iter().all(|&x| x == d[0]) { return false; }
    let calc = |w: &[u32]| { let r = w.iter().zip(d).map(|(w, &x)| w * x as u32).sum::<u32>() % 11; if r < 2 { 0 } else { 11 - r } };
    calc(&[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) == d[12] as u32 && calc(&[6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) == d[13] as u32
}
fn cpf_ok(d: &[u8; 11]) -> bool {
    if d.iter().all(|&x| x == d[0]) { return false; }
    let dv = |n: usize| ((d[..n].iter().enumerate().map(|(i, &x)| x as usize * (n + 1 - i)).sum::<usize>() * 10) % 11) % 10;
    dv(9) == d[9] as usize && dv(10) == d[10] as usize
}
fn digits<const N: usize>(s: &[u8]) -> [u8; N] { let mut o = [0u8; N]; let mut k = 0; for &c in s { if c.is_ascii_digit() { o[k] = c - b'0'; k += 1; } } o }

/// `(?:\+55\s?)?(?:\(\d{2}\)|\d{2})\s?9?\d{4}[-\s]?\d{4}(?!\d)`, backtracking over the optional prefix and the optional 9.
fn phone_at(b: &[u8], i: usize) -> Option<usize> {
    let body = |p: usize| -> Option<usize> {
        let mut p = if b.get(p) == Some(&b'(') { run(b, p + 1, 2).filter(|&q| b.get(q) == Some(&b')')).map(|q| q + 1)? } else { run(b, p, 2)? };
        p += ws(b, p);
        for with9 in [true, false] {
            let q = if with9 { if b.get(p) != Some(&b'9') { continue } p + 1 } else { p };
            let Some(mut q) = run(b, q, 4) else { continue };
            q += if b.get(q) == Some(&b'-') { 1 } else { ws(b, q) };
            if let Some(e) = run(b, q, 4) { if !digit(b, e) { return Some(e); } }
        }
        None
    };
    if b[i..].starts_with(b"+55") {
        let p = i + 3;
        let w = ws(b, p);
        if w > 0 { if let Some(e) = body(p + w) { return Some(e); } }
        if let Some(e) = body(p) { return Some(e); }
        return None; // without the prefix the match would have to start at '+', which no body accepts
    }
    body(i)
}

/// Domain after '@': `[\w-]+(?:\.[\w-]+)+`; returns where it ends.
fn domain(b: &[u8], mut p: usize) -> Option<usize> {
    let seg = |p: usize| { let mut q = p; while q < b.len() && (word(b[q]) || b[q] == b'-') { q += 1 } q };
    let mut q = seg(p);
    if q == p { return None; }
    let mut groups = 0;
    loop {
        if b.get(q) != Some(&b'.') { break; }
        let r = seg(q + 1);
        if r == q + 1 { break; }
        q = r; groups += 1;
    }
    p = q;
    (groups > 0).then_some(p)
}

/// Every match of detector `d` over the text, as the global regex would produce them: leftmost, non-overlapping, consumed even when the checksum then rejects them. Rejected ones are dropped here.
fn matches(b: &[u8], d: u8) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let ok_start = !(i > 0 && b[i - 1].is_ascii_digit());
        let m: Option<(usize, bool)> = match d {
            0 if ok_start => grouped(b, i, [2, 3, 3, 4, 2], b'/').map(|e| (e, cnpj_ok(&digits::<14>(&b[i..e])))),
            1 if ok_start => cpf_at(b, i),
            2 => {
                let mut j = i;
                while j < b.len() && (word(b[j]) || matches!(b[j], b'.' | b'+' | b'-')) { j += 1 }
                if j > i {
                    // every start inside this run sees the same '@' and domain: a failure here is a failure for the whole run
                    match (b.get(j) == Some(&b'@')).then(|| domain(b, j + 1)).flatten() { Some(e) => { out.push((i, e)); i = e; continue } None => { i = j; continue } }
                }
                None
            }
            3 if ok_start => phone_at(b, i).map(|e| (e, true)),
            _ => None,
        };
        match m { Some((e, ok)) => { if ok { out.push((i, e)); } i = e } None => i += 1 }
    }
    out
}

fn cpf_at(b: &[u8], i: usize) -> Option<(usize, bool)> {
    let mut p = run(b, i, 3)?;
    p = run(b, opt(b, p, b'.'), 3)?;
    p = run(b, opt(b, p, b'.'), 3)?;
    p = run(b, opt(b, p, b'-'), 2)?;
    (!digit(b, p)).then(|| (p, cpf_ok(&digits::<11>(&b[i..p]))))
}

/// Findings in start order after earlier detectors claimed their spans.
fn scan(b: &[u8]) -> Vec<Span> {
    let mut acc: Vec<Span> = Vec::new();
    for d in 0..4u8 {
        let mut add = Vec::new();
        for (s, e) in matches(b, d) {
            let k = acc.partition_point(|a| a.0 < e);
            if k == 0 || acc[k - 1].1 <= s { add.push((s, e, d)); }
        }
        acc.extend(add);
        acc.sort_by_key(|a| a.0);
    }
    acc
}

/// Count and redacted text: 4 bytes LE count, then (only when count > 0) the text with each finding replaced by `[CPF]`, `[CNPJ]`, `[EMAIL]` or `[PHONE]`.
///
/// # Safety
/// `text` holds `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn jb_pii(text: *const u8, len: u32) -> *mut Vec<u8> {
    let b = std::slice::from_raw_parts(text, len as usize);
    let f = scan(b);
    let mut out = (f.len() as u32).to_le_bytes().to_vec();
    if !f.is_empty() {
        let mut at = 0;
        for (s, e, d) in f { out.extend_from_slice(&b[at..s]); out.extend_from_slice([&b"[CNPJ]"[..], b"[CPF]", b"[EMAIL]", b"[PHONE]"][d as usize]); at = e; }
        out.extend_from_slice(&b[at..]);
    }
    Box::into_raw(Box::new(out))
}

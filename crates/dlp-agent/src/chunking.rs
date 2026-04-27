use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chunk {
    /// Byte offset of this chunk's first character within the original text.
    pub start: usize,
    pub text: String,
}

/// Split `text` into overlapping chunks of approximately `chunk_chars` bytes.
/// Boundaries are snapped to a soft break (paragraph / line / sentence / word)
/// within a small window before the hard cut so we don't split entities
/// mid-token unnecessarily. UTF-8-safe.
///
/// `overlap_chars` is the *minimum* overlap between adjacent chunks. The actual
/// overlap may be slightly larger when the boundary snaps backwards.
pub fn chunk_text(text: &str, chunk_chars: usize, overlap_chars: usize) -> Vec<Chunk> {
    if chunk_chars == 0 || text.is_empty() {
        return vec![Chunk {
            start: 0,
            text: text.to_string(),
        }];
    }
    if text.len() <= chunk_chars {
        return vec![Chunk {
            start: 0,
            text: text.to_string(),
        }];
    }
    let overlap = overlap_chars.min(chunk_chars.saturating_sub(1));

    let mut chunks = Vec::new();
    let mut cursor = 0usize;

    while cursor < text.len() {
        let target_end = (cursor + chunk_chars).min(text.len());
        let end = if target_end == text.len() {
            text.len()
        } else {
            // Snap backwards within the last ~chunk/4 chars to a natural break.
            // The floor is "at least half a chunk's worth of forward progress"
            // — guarantees termination, but is loose enough that paragraph
            // breaks within the back half of the window are still reachable.
            let snap_floor = cursor + chunk_chars / 2;
            let snap_window_start = target_end
                .saturating_sub(snap_window(chunk_chars))
                .max(snap_floor);
            find_soft_break(text, snap_window_start, target_end).unwrap_or(target_end)
        };
        let end = ceil_boundary(text, end);
        let start = floor_boundary(text, cursor);
        chunks.push(Chunk {
            start,
            text: text[start..end].to_string(),
        });
        if end >= text.len() {
            break;
        }
        cursor = floor_boundary(text, end.saturating_sub(overlap).max(start + 1));
    }
    chunks
}

fn snap_window(chunk_chars: usize) -> usize {
    (chunk_chars / 4).clamp(64, 400)
}

/// Find the position immediately after the *latest* preferred break inside
/// `text[lo..hi]`. Returns the absolute byte index. Tries paragraph → line →
/// sentence-end → word-end → none.
fn find_soft_break(text: &str, lo: usize, hi: usize) -> Option<usize> {
    let lo = ceil_boundary(text, lo);
    let hi = floor_boundary(text, hi);
    if hi <= lo {
        return None;
    }
    let slice = &text[lo..hi];
    for pat in &["\n\n", "\n", ". ", "? ", "! ", ", ", " "] {
        if let Some(pos) = slice.rfind(pat) {
            return Some(lo + pos + pat.len());
        }
    }
    None
}

fn floor_boundary(text: &str, idx: usize) -> usize {
    let mut i = idx.min(text.len());
    while i > 0 && !text.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn ceil_boundary(text: &str, idx: usize) -> usize {
    let mut i = idx.min(text.len());
    while i < text.len() && !text.is_char_boundary(i) {
        i += 1;
    }
    i
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_text_yields_single_chunk() {
        let chunks = chunk_text("hello world", 100, 10);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].start, 0);
        assert_eq!(chunks[0].text, "hello world");
    }

    #[test]
    fn covers_full_text_with_overlap() {
        let text: String = (0..50).map(|_| "abcdefghij ").collect(); // 550 chars
        let chunks = chunk_text(&text, 100, 20);
        assert!(chunks.len() > 1);
        // Each chunk's start + len should reach at least the next chunk's start
        for win in chunks.windows(2) {
            let prev_end = win[0].start + win[0].text.len();
            assert!(prev_end >= win[1].start, "gap between chunks");
            assert!(win[1].start > win[0].start, "chunks must advance");
        }
        // The final chunk must cover the end of the text.
        let last = chunks.last().unwrap();
        assert_eq!(last.start + last.text.len(), text.len());
    }

    #[test]
    fn snaps_to_paragraph_break() {
        let text = "Para one with words.\n\nPara two starts here and continues for a while to exceed the chunk.";
        let chunks = chunk_text(text, 30, 5);
        // First chunk should end at the paragraph break, not mid-word.
        assert!(
            chunks[0].text.ends_with("\n\n"),
            "first chunk = {:?}",
            chunks[0].text
        );
    }

    #[test]
    fn utf8_safe() {
        // Multi-byte characters must not be split mid-codepoint.
        let text = "héllo wörld 🌍 ".repeat(20);
        let chunks = chunk_text(&text, 25, 5);
        for c in &chunks {
            assert!(text.is_char_boundary(c.start));
            assert!(text.is_char_boundary(c.start + c.text.len()));
        }
    }

    #[test]
    fn entity_at_boundary_appears_in_overlap() {
        // The point of overlap: an entity straddling a chunk cut should appear
        // in at least one chunk in full.
        let text = "lorem ipsum dolor sit amet ".repeat(10) + "ALERT_TOKEN_HERE_xyz123";
        let chunks = chunk_text(&text, 80, 30);
        // The token must be wholly inside some chunk.
        let token = "ALERT_TOKEN_HERE_xyz123";
        let any_contains = chunks.iter().any(|c| c.text.contains(token));
        assert!(any_contains, "token straddled all chunks: {:?}", chunks);
    }
}

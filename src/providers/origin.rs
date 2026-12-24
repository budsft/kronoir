//! Recognises Korean and Chinese animation.
//!
//! MyAnimeList has no country field, so the origin is inferred from the native
//! title and the companies. Being right matters more than finding every case:
//! whatever is ambiguous counts as Japanese.

use std::{collections::HashSet, sync::LazyLock};

use crate::domain::media::Origin;

/// Characters that only simplified Chinese uses: in GB 2312, but not in the
/// Japanese code page 932. Generated with Python:
///
/// ```python
/// "".join(sorted(c for hi in range(0xB0, 0xF8) for lo in range(0xA1, 0xFF)
///     for c in [bytes([hi, lo]).decode("gb2312", "ignore")] if c and not c.encode("cp932", "ignore")))
/// ```
static SIMPLIFIED_ONLY: LazyLock<HashSet<char>> =
    LazyLock::new(|| include_str!("simplified-only.txt").chars().collect());

const CHINESE_COMPANIES: &[&str] = &[
    "bilibili",
    "cctv animation group",
    "china literature limited",
    "enlight pictures",
    "glowing & unit",
    "iqiyi",
    "kuaikan manhua",
    "maoyan movie",
    "mihoyoanime",
    "shanghai animation film studio",
    "tencent animation & comics",
    "tencent video",
    "youku",
];

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{1100}'..='\u{11ff}' | '\u{3130}'..='\u{318f}' | '\u{ac00}'..='\u{d7af}')
}

fn is_kana(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{31f0}'..='\u{31ff}' | '\u{ff66}'..='\u{ff9f}')
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}')
}

/// Chinese numbers its seasons as 第2季, Japanese as 第2期.
fn has_chinese_season(title: &str) -> bool {
    title.split('第').skip(1).any(|rest| {
        let number: usize = rest
            .chars()
            .take_while(|c| {
                c.is_ascii_digit() || ('０'..='９').contains(c) || "一二三四五六七八九十百".contains(*c)
            })
            .map(char::len_utf8)
            .sum();
        number > 0 && rest[number..].starts_with('季')
    })
}

pub fn infer<'a>(native_title: &str, companies: impl IntoIterator<Item = &'a str>) -> Option<Origin> {
    if native_title.chars().any(is_hangul) {
        return Some(Origin::Korean);
    }
    if !native_title.chars().any(is_han) || native_title.chars().any(is_kana) {
        return None;
    }
    let chinese = has_chinese_season(native_title)
        || native_title.chars().any(|c| SIMPLIFIED_ONLY.contains(&c))
        || companies.into_iter().any(|name| CHINESE_COMPANIES.contains(&name.to_lowercase().as_str()));
    chinese.then_some(Origin::Chinese)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn korean_and_chinese_titles_are_recognised() {
        assert_eq!(infer("프린세스 캐치! 티니핑", []), Some(Origin::Korean));
        assert_eq!(infer("武动乾坤 第6季", []), Some(Origin::Chinese));
        assert_eq!(infer("神墓 第二季", []), Some(Origin::Chinese));
        assert_eq!(infer("仙逆", ["Tencent Video"]), Some(Origin::Chinese));
        assert_eq!(infer("天官賜福 貳", ["bilibili"]), Some(Origin::Chinese));
    }

    #[test]
    fn japanese_titles_stay_unmarked_even_without_kana() {
        for title in
            ["葬送のフリーレン", "呪術廻戦", "怪獣8号 第2期", "闇芝居 十五期", "魔王2099", "", "第"]
        {
            assert_eq!(infer(title, []), None, "{title}");
        }
        assert_eq!(infer("異修羅", ["Tencent Japan"]), None);
    }
}

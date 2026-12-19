//! Разбор меток времени строк транскрипта Claude Code.
//! Формат: ISO-8601 в UTC, например "2026-12-18T19:41:56.559Z".

/// Метка времени строки транскрипта в миллисекундах UNIX-эпохи.
pub fn parse_timestamp_ms(value: &str) -> Option<i64> {
    let value = value.trim();
    let (date_part, time_part) = value.split_once('T')?;
    let time_part = time_part.strip_suffix('Z')?;
    let mut date = date_part.split('-');
    let year: i64 = date.next()?.parse().ok()?;
    let month: i64 = date.next()?.parse().ok()?;
    let day: i64 = date.next()?.parse().ok()?;
    if date.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let (clock, fraction) = match time_part.split_once('.') {
        Some((clock, fraction)) => (clock, fraction),
        None => (time_part, ""),
    };
    let mut time = clock.split(':');
    let hour: i64 = time.next()?.parse().ok()?;
    let minute: i64 = time.next()?.parse().ok()?;
    let second: i64 = time.next()?.parse().ok()?;
    if time.next().is_some() || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let millis: i64 = if fraction.is_empty() {
        0
    } else {
        let digits: String = fraction.chars().take(3).collect();
        format!("{digits:0<3}").parse().ok()?
    };
    let days = days_from_civil(year, month, day);
    Some((days * 86_400 + hour * 3_600 + minute * 60 + second) * 1000 + millis)
}

/// Дни от 1970-01-01 по гражданской дате (алгоритм Говарда Хиннанта).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
mod tests {
    use super::parse_timestamp_ms;

    #[test]
    fn parses_utc_with_milliseconds() {
        assert_eq!(parse_timestamp_ms("2026-12-18T19:41:56.559Z"), Some(1_797_622_916_559));
        assert_eq!(parse_timestamp_ms("2025-03-09T05:04:03.007Z"), Some(1_741_496_643_007));
    }

    #[test]
    fn parses_epoch_and_whole_seconds() {
        assert_eq!(parse_timestamp_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_timestamp_ms("2026-12-18T19:41:56Z"), Some(1_797_622_916_000));
    }

    #[test]
    fn rejects_garbage() {
        assert_eq!(parse_timestamp_ms("not-a-date"), None);
        assert_eq!(parse_timestamp_ms("2026-12-18 19:41:56"), None);
        assert_eq!(parse_timestamp_ms("2026-13-18T19:41:56Z"), None);
    }
}

//! Counterpart of `packages/contracts/src/when/when-lexer.ts`.

use super::WhenSyntaxError;

#[derive(Debug, Clone, PartialEq)]
pub(super) enum Token {
    Identifier(String),
    Text,
    Number(f64),
    Bool(bool),
    Operator(&'static str),
    End,
}

/// Longest operators first, so that `<=` is not read as `<` and `=`.
const OPERATORS: [&str; 14] = [
    "==", "!=", "<=", ">=", "&&", "||", "<", ">", "!", "(", ")", "[", "]", ",",
];

/// Splits a clause into tokens with their positions; the last one is the end.
pub(super) fn tokenize(source: &str) -> Result<Vec<(Token, usize)>, WhenSyntaxError> {
    let mut tokens = Vec::new();
    let mut rest = source;
    let mut position = 0;
    while let Some(first) = rest.chars().next() {
        let (token, length) = match first {
            ' ' | '\t' | '\n' | '\r' => (None, 1),
            '\'' | '"' => (Some(Token::Text), text_length(rest, first, position)?),
            _ => {
                let (token, length) = number(rest)
                    .or_else(|| word(rest))
                    .or_else(|| operator(rest))
                    .ok_or_else(|| unexpected(first, position))?;
                (Some(token), length)
            }
        };
        let (read, after) = rest.split_at(length);
        tokens.extend(token.map(|token| (token, position)));
        position += read.encode_utf16().count();
        rest = after;
    }
    tokens.push((Token::End, position));
    Ok(tokens)
}

/// JavaScript sees one UTF-16 unit here: a character outside the BMP is half of a pair.
fn unexpected(character: char, position: usize) -> WhenSyntaxError {
    let shown = if character.len_utf16() > 1 {
        char::REPLACEMENT_CHARACTER
    } else {
        character
    };
    WhenSyntaxError::new(format!("Unexpected character '{shown}'"), position)
}

/// The bytes of a quoted text; `\\`, `\'` and `\"` are the only escapes.
fn text_length(rest: &str, quote: char, position: usize) -> Result<usize, WhenSyntaxError> {
    let mut characters = rest.char_indices().skip(1);
    let mut units = 1;
    while let Some((at, character)) = characters.next() {
        if character == quote {
            return Ok(at + 1);
        }
        if character == '\\' {
            if !matches!(characters.next(), Some((_, '\\' | '\'' | '"'))) {
                let message = "Unknown escape in string (only \\\\, \\' and \\\" are allowed)";
                return Err(WhenSyntaxError::new(message, position + units));
            }
            units += 1;
        }
        units += character.len_utf16();
    }
    Err(WhenSyntaxError::new("Unterminated string", position))
}

/// `-?(0|[1-9][0-9]*)(\.[0-9]+)?`
fn number(rest: &str) -> Option<(Token, usize)> {
    let digits = |text: &str| text.bytes().take_while(u8::is_ascii_digit).count();
    let sign = usize::from(rest.starts_with('-'));
    let whole = rest.get(sign..)?;
    let whole = if whole.starts_with('0') {
        1
    } else {
        digits(whole)
    };
    if whole == 0 {
        return None;
    }
    let mut length = sign + whole;
    let fraction = rest
        .get(length..)
        .and_then(|rest| rest.strip_prefix('.'))
        .map_or(0, digits);
    if fraction > 0 {
        length += 1 + fraction;
    }
    let value = rest.get(..length)?.parse().ok()?;
    Some((Token::Number(value), length))
}

fn word(rest: &str) -> Option<(Token, usize)> {
    let is_part = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
    let length = rest.bytes().take_while(is_part).count();
    let word = rest.get(..length).filter(|word| !word.is_empty())?;
    let token = match word {
        "true" => Token::Bool(true),
        "false" => Token::Bool(false),
        "in" => Token::Operator("in"),
        _ => Token::Identifier(word.to_owned()),
    };
    Some((token, length))
}

fn operator(rest: &str) -> Option<(Token, usize)> {
    let operator = OPERATORS
        .into_iter()
        .find(|operator| rest.starts_with(operator))?;
    Some((Token::Operator(operator), operator.len()))
}

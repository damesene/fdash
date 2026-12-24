//! Counterpart of `packages/contracts/src/when/when-parser.ts`, which has the grammar. It keeps only the
//! keys of a clause: nothing in the core evaluates one.

use super::WhenSyntaxError;
use super::lexer::{Token, tokenize};
use crate::generated::{MAX_WHEN_DEPTH, MAX_WHEN_LENGTH};
use crate::schema::number_text;

const COMPARISONS: [&str; 6] = ["==", "!=", "<", "<=", ">", ">="];

type Parsed = Result<(), WhenSyntaxError>;

/// The context keys a clause reads, once each, in order of appearance.
pub(super) fn keys(source: &str) -> Result<Vec<String>, WhenSyntaxError> {
    let longest = usize::try_from(MAX_WHEN_LENGTH).unwrap_or(usize::MAX);
    if source.encode_utf16().count() > longest {
        let message = format!("A when clause has at most {longest} characters");
        return Err(WhenSyntaxError::new(message, longest));
    }
    let mut parser = Parser {
        tokens: tokenize(source)?,
        next: 0,
        keys: Vec::new(),
    };
    parser.or(0)?;
    match parser.peek() {
        (Token::End, _) => Ok(parser.keys),
        (token, position) => Err(unexpected(token, position)),
    }
}

struct Parser {
    tokens: Vec<(Token, usize)>,
    next: usize,
    keys: Vec<String>,
}

impl Parser {
    fn peek(&self) -> (&Token, usize) {
        // The list always ends with the end, and the parser never moves past it.
        self.tokens
            .get(self.next)
            .map_or((&Token::End, 0), |(token, position)| (token, *position))
    }

    fn step(&mut self) {
        if *self.peek().0 != Token::End {
            self.next += 1;
        }
    }

    /// Moves past the operator when it comes next.
    fn took(&mut self, operator: &str) -> bool {
        let found = matches!(self.peek().0, Token::Operator(next) if *next == operator);
        if found {
            self.step();
        }
        found
    }

    fn error<T>(&self, message: impl Into<String>) -> Result<T, WhenSyntaxError> {
        Err(WhenSyntaxError::new(message, self.peek().1))
    }

    fn or(&mut self, depth: u64) -> Parsed {
        self.and(depth)?;
        while self.took("||") {
            self.and(depth)?;
        }
        Ok(())
    }

    fn and(&mut self, depth: u64) -> Parsed {
        self.unary(depth)?;
        while self.took("&&") {
            self.unary(depth)?;
        }
        Ok(())
    }

    fn unary(&mut self, depth: u64) -> Parsed {
        if depth > MAX_WHEN_DEPTH {
            return self.error(format!(
                "A when clause nests at most {MAX_WHEN_DEPTH} levels"
            ));
        }
        if self.took("!") {
            return self.unary(depth + 1);
        }
        self.comparison(depth)
    }

    fn comparison(&mut self, depth: u64) -> Parsed {
        self.operand(depth)?;
        if self.took("in") {
            if !matches!(self.peek().0, Token::Operator("[")) {
                return self.error("Expected a list after 'in'");
            }
            return self.list();
        }
        if !self.at_comparison() {
            return Ok(());
        }
        self.step();
        self.operand(depth)?;
        if self.at_comparison() || matches!(self.peek().0, Token::Operator("in")) {
            return self.error("Comparisons do not chain; use '&&' or parentheses");
        }
        Ok(())
    }

    fn at_comparison(&self) -> bool {
        matches!(self.peek().0, Token::Operator(operator) if COMPARISONS.contains(operator))
    }

    fn operand(&mut self, depth: u64) -> Parsed {
        match self.peek() {
            (Token::Text | Token::Number(_) | Token::Bool(_), _) => self.step(),
            (Token::Identifier(name), _) => {
                let name = name.clone();
                if !self.keys.contains(&name) {
                    self.keys.push(name);
                }
                self.step();
            }
            (Token::Operator("["), _) => return self.list(),
            (Token::Operator("("), _) => {
                self.step();
                self.or(depth + 1)?;
                if !self.took(")") {
                    return self.error("Expected ')'");
                }
            }
            (Token::End, position) => {
                return Err(WhenSyntaxError::new(
                    "Unexpected end of the clause",
                    position,
                ));
            }
            (token @ Token::Operator(_), position) => return Err(unexpected(token, position)),
        }
        Ok(())
    }

    /// `[` literal, ... `]`; only literals, so a list is a constant.
    fn list(&mut self) -> Parsed {
        self.step();
        if self.took("]") {
            return Ok(());
        }
        loop {
            if !matches!(
                self.peek().0,
                Token::Text | Token::Number(_) | Token::Bool(_)
            ) {
                return self.error("A list holds only strings, numbers and booleans");
            }
            self.step();
            if self.took("]") {
                return Ok(());
            }
            if !self.took(",") {
                return self.error("Expected ',' or ']'");
            }
        }
    }
}

fn unexpected(token: &Token, position: usize) -> WhenSyntaxError {
    let named = match token {
        Token::Identifier(name) => format!("'{name}'"),
        Token::Operator(operator) => format!("'{operator}'"),
        Token::Number(number) => format!("'{}'", number_text(*number)),
        Token::Bool(value) => format!("'{value}'"),
        Token::Text => "string".to_owned(),
        Token::End => "end of the clause".to_owned(),
    };
    WhenSyntaxError::new(format!("Unexpected {named}"), position)
}

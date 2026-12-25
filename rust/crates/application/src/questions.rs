//! The questions a running job asks its user, and the answers.

use fdash_domain::{ConflictResolution, EntryName, NameProblem, VfsPath};
use fdash_json::WireText;

/// A question a running job asks the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobQuestion {
    pub question_id: String,
    pub about: Question,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Question {
    Conflict(ConflictQuestion),
    InvalidName(InvalidNameQuestion),
    Choice(ChoiceQuestion),
}

/// An item exists where a copy or move would write.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConflictQuestion {
    pub source: VfsPath,
    pub target: VfsPath,
    // Facts that help the user decide; sizes in bytes, times in ms since the epoch.
    pub source_size: Option<u64>,
    pub target_size: Option<u64>,
    pub source_mtime_ms: Option<i64>,
    pub target_mtime_ms: Option<i64>,
}

/// A copy or move would write a name the target root cannot store (G45), found in the scan phase
/// before any byte is written. Answered with [`Answer::Conflict`] of `Skip` or `Rename` (to
/// `suggested_name`); `apply_to_all` answers every other such name of the job the same way.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InvalidNameQuestion {
    pub source: VfsPath,
    /// Where the item would go, with the name the root refuses.
    pub target: VfsPath,
    pub problem: NameProblem,
    pub suggested_name: EntryName,
}

/// A plugin task asks the user to pick one of a few choices (WIT `job.ask`, M5).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChoiceQuestion {
    pub title: WireText,
    pub message: WireText,
    pub choices: Vec<Choice>,
    pub default_choice: Option<WireText>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Choice {
    pub id: WireText,
    pub label: WireText,
}

/// The user's answer to a [`JobQuestion`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobAnswer {
    pub question_id: String,
    pub answer: Answer,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Conflict {
        resolution: ConflictResolution,
        /// Apply the same resolution to every remaining conflict of the job.
        apply_to_all: bool,
    },
    /// The id of one of the question's choices.
    Choice(WireText),
}

impl Answer {
    /// Whether it fits the question it answers (its kind and, for a choice, an offered id).
    pub fn fits(&self, question: &Question) -> bool {
        match (question, self) {
            (Question::Conflict(_), Self::Conflict { .. }) => true,
            (Question::InvalidName(_), Self::Conflict { resolution, .. }) => {
                *resolution != ConflictResolution::Overwrite
            }
            (Question::Choice(question), Self::Choice(chosen)) => {
                question.choices.iter().any(|choice| choice.id == *chosen)
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use fdash_domain::{ConflictResolution, EntryName, NameProblem, VfsPath};

    use super::{Answer, Choice, ChoiceQuestion, InvalidNameQuestion, Question};

    #[test]
    fn an_answer_fits_only_its_kind_of_question_and_what_it_offers() {
        let resolve = |resolution| Answer::Conflict {
            resolution,
            apply_to_all: false,
        };
        let path = VfsPath::parse_text("/media/a").unwrap();
        let name = Question::InvalidName(InvalidNameQuestion {
            source: path.clone(),
            target: path,
            problem: NameProblem::TooLong,
            suggested_name: EntryName::parse("b").unwrap(),
        });
        assert!(resolve(ConflictResolution::Rename).fits(&name));
        assert!(!resolve(ConflictResolution::Overwrite).fits(&name));
        assert!(!Answer::Choice("yes".into()).fits(&name));

        let choice = Question::Choice(ChoiceQuestion {
            title: "t".into(),
            message: "m".into(),
            choices: vec![Choice {
                id: "yes".into(),
                label: "Yes".into(),
            }],
            default_choice: None,
        });
        assert!(Answer::Choice("yes".into()).fits(&choice));
        assert!(!Answer::Choice("no".into()).fits(&choice));
        assert!(!resolve(ConflictResolution::Skip).fits(&choice));
    }
}

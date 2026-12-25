//! The personal settings of a user, their defaults and a change of them.

use fdash_domain::{ConflictPolicy, VfsPath, text_enum};
use fdash_json::{Record, WireText};

text_enum! {
    Theme {
        System = "system",
        Light = "light",
        Dark = "dark",
    }
}

text_enum! {
    DateFormat {
        Locale = "locale",
        Iso = "iso",
    }
}

text_enum! {
    SizeFormat {
        Binary = "binary",
        Decimal = "decimal",
    }
}

text_enum! {
    /// Where a new tab starts.
    NewTabLocation {
        Home = "home",
        /// A copy of the current folder.
        Current = "current",
    }
}

text_enum! {
    ViewMode {
        Details = "details",
        Compact = "compact",
    }
}

text_enum! {
    SortKey {
        Name = "name",
        Ext = "ext",
        Size = "size",
        Mtime = "mtime",
    }
}

text_enum! {
    SortDirection {
        Asc = "asc",
        Desc = "desc",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sort {
    pub key: SortKey,
    pub dir: SortDirection,
}

/// The phone's action bar as the user ordered it: command ids for browsing and for selection mode; an
/// empty list is the default order. The web app interprets the ids.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ActionBarOrder {
    pub browsing: Vec<WireText>,
    pub selection: Vec<WireText>,
}

/// Personal settings of one user. Layout and input overrides are per device and live in browser
/// storage, not here.
#[derive(Debug, Clone, PartialEq)]
pub struct UserSettings {
    pub theme: Theme,
    pub date_format: DateFormat,
    pub size_format: SizeFormat,
    /// Keymap overrides: command id to key chords. Commands not listed use the default keymap.
    pub keymap: Record<Vec<WireText>>,
    pub default_conflict_policy: ConflictPolicy,
    pub new_tab_location: NewTabLocation,
    pub default_view_mode: ViewMode,
    pub default_sort: Sort,
    pub show_hidden: bool,
    /// Home folder; when absent the first root is used.
    pub home_folder: Option<VfsPath>,
    pub action_bar: ActionBarOrder,
    /// The viewer chosen per extension (`.log` to a viewer id); the web app interprets the ids.
    pub default_viewers: Record<WireText>,
}

impl Default for UserSettings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            date_format: DateFormat::Locale,
            size_format: SizeFormat::Binary,
            keymap: Record::default(),
            default_conflict_policy: ConflictPolicy::Ask,
            new_tab_location: NewTabLocation::Home,
            default_view_mode: ViewMode::Details,
            default_sort: Sort {
                key: SortKey::Name,
                dir: SortDirection::Asc,
            },
            show_hidden: false,
            home_folder: None,
            action_bar: ActionBarOrder::default(),
            default_viewers: Record::default(),
        }
    }
}

/// Settings to change: each given one replaces the stored one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UserSettingsPatch {
    pub theme: Option<Theme>,
    pub date_format: Option<DateFormat>,
    pub size_format: Option<SizeFormat>,
    pub keymap: Option<Record<Vec<WireText>>>,
    pub default_conflict_policy: Option<ConflictPolicy>,
    pub new_tab_location: Option<NewTabLocation>,
    pub default_view_mode: Option<ViewMode>,
    pub default_sort: Option<Sort>,
    pub show_hidden: Option<bool>,
    pub home_folder: HomeFolderChange,
    pub action_bar: Option<ActionBarOrder>,
    pub default_viewers: Option<Record<WireText>>,
}

/// What a patch does with the home folder (`null` on the wire removes it, API 5.2.0).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum HomeFolderChange {
    #[default]
    Keep,
    Remove,
    Set(VfsPath),
}

impl UserSettings {
    /// The settings after a change.
    #[must_use]
    pub fn with(self, patch: &UserSettingsPatch) -> Self {
        let patch = patch.clone();
        Self {
            theme: patch.theme.unwrap_or(self.theme),
            date_format: patch.date_format.unwrap_or(self.date_format),
            size_format: patch.size_format.unwrap_or(self.size_format),
            keymap: patch.keymap.unwrap_or(self.keymap),
            default_conflict_policy: patch
                .default_conflict_policy
                .unwrap_or(self.default_conflict_policy),
            new_tab_location: patch.new_tab_location.unwrap_or(self.new_tab_location),
            default_view_mode: patch.default_view_mode.unwrap_or(self.default_view_mode),
            default_sort: patch.default_sort.unwrap_or(self.default_sort),
            show_hidden: patch.show_hidden.unwrap_or(self.show_hidden),
            home_folder: match patch.home_folder {
                HomeFolderChange::Keep => self.home_folder,
                HomeFolderChange::Remove => None,
                HomeFolderChange::Set(folder) => Some(folder),
            },
            action_bar: patch.action_bar.unwrap_or(self.action_bar),
            default_viewers: patch.default_viewers.unwrap_or(self.default_viewers),
        }
    }
}

/// User data with its revision (D2, ADR-0019). The revision grows by one on every change; a change
/// names the revision it was based on and fails with `CONFLICT` when the data changed meanwhile, so
/// two devices never overwrite each other silently. 0 means "never stored" (defaults).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Revisioned<T> {
    pub value: T,
    pub revision: u64,
}

#[cfg(test)]
mod tests {
    use fdash_domain::VfsPath;

    use super::{HomeFolderChange, Theme, UserSettings, UserSettingsPatch};

    #[test]
    fn a_patch_changes_what_it_gives_and_can_remove_the_home_folder() {
        let home = VfsPath::parse_text("/media/home").unwrap();
        let set = UserSettingsPatch {
            theme: Some(Theme::Dark),
            home_folder: HomeFolderChange::Set(home.clone()),
            ..UserSettingsPatch::default()
        };
        let settings = UserSettings::default().with(&set);
        assert_eq!(settings.theme, Theme::Dark);
        assert_eq!(settings.home_folder, Some(home));

        let kept = settings.clone().with(&UserSettingsPatch::default());
        assert_eq!(kept, settings);
        let remove = UserSettingsPatch {
            home_folder: HomeFolderChange::Remove,
            ..UserSettingsPatch::default()
        };
        assert_eq!(settings.with(&remove).home_folder, None);
    }
}

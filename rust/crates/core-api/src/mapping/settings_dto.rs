//! Personal settings to and from the API.

use fdash_application::Revisioned;
use fdash_application::{
    ActionBarOrder, DateFormat, HomeFolderChange, NewTabLocation, SizeFormat, Sort, SortDirection,
    SortKey, Theme, UserSettings, UserSettingsPatch, ViewMode,
};
use fdash_contracts as dto;
use fdash_contracts::Contract as _;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, Record};

use super::values::map_values;
use crate::wire::{conflict_policy_from_dto, conflict_policy_to_dto, from_path_dto, to_path_dto};

/// The two directions: an answer and a patch have types of their own in the contracts.
macro_rules! setting {
    ($to:ident, $from:ident: $name:ident, $answer:ident, $patch:ident { $($variant:ident),+ }) => {
        use dto::{$answer, $patch};
        map_values!($to: $name => $answer { $($variant),+ });
        map_values!($from: $patch => $name { $($variant),+ });
    };
}

setting!(theme_to_dto, theme_from_dto:
    Theme, UserSettingsTheme, UserSettingsPatchTheme { System, Light, Dark });
setting!(date_format_to_dto, date_format_from_dto:
    DateFormat, UserSettingsDateFormat, UserSettingsPatchDateFormat { Locale, Iso });
setting!(size_format_to_dto, size_format_from_dto:
    SizeFormat, UserSettingsSizeFormat, UserSettingsPatchSizeFormat { Binary, Decimal });
setting!(new_tab_to_dto, new_tab_from_dto:
    NewTabLocation, UserSettingsNewTabLocation, UserSettingsPatchNewTabLocation { Home, Current });
setting!(view_mode_to_dto, view_mode_from_dto:
    ViewMode, UserSettingsDefaultViewMode, UserSettingsPatchDefaultViewMode { Details, Compact });
setting!(sort_key_to_dto, sort_key_from_dto:
    SortKey, UserSettingsDefaultSortKey, UserSettingsPatchDefaultSortKey { Name, Ext, Size, Mtime });
setting!(sort_dir_to_dto, sort_dir_from_dto:
    SortDirection, UserSettingsDefaultSortDir, UserSettingsPatchDefaultSortDir { Asc, Desc });

/// Personal settings as `GET` and `PATCH /me/settings` answer them (brief 13).
pub(crate) fn to_settings_response(
    settings: Revisioned<UserSettings>,
) -> Result<dto::UserSettingsResponse, DomainError> {
    let Revisioned { revision, value } = settings;
    let viewers = value.default_viewers.iter();
    Ok(dto::UserSettingsResponse {
        revision,
        settings: dto::UserSettingsDto {
            theme: theme_to_dto(value.theme),
            date_format: date_format_to_dto(value.date_format),
            size_format: size_format_to_dto(value.size_format),
            keymap: value.keymap,
            default_conflict_policy: conflict_policy_to_dto(value.default_conflict_policy),
            new_tab_location: new_tab_to_dto(value.new_tab_location),
            default_view_mode: view_mode_to_dto(value.default_view_mode),
            default_sort: dto::UserSettingsDefaultSort {
                key: sort_key_to_dto(value.default_sort.key),
                dir: sort_dir_to_dto(value.default_sort.dir),
            },
            show_hidden: value.show_hidden,
            home_folder: value.home_folder.as_ref().map(to_path_dto),
            action_bar: dto::ActionBarOrderDto {
                browsing: value.action_bar.browsing,
                selection: value.action_bar.selection,
            },
            default_viewers: viewers
                .filter_map(|(extension, viewer)| {
                    Some((extension.clone(), viewer.as_str()?.to_owned()))
                })
                .collect(),
            ..defaults()?
        },
        sets: dto::UserSettingsResponseSets {
            phone: dto::UserSettingsSetDto::parse(Json::Object(Record::default()))
                .map_err(|_| not_stored())?,
        },
    })
}

fn defaults() -> Result<dto::UserSettingsDto, DomainError> {
    let defaults = Json::parse(dto::USER_SETTINGS_DEFAULTS).map_err(|_| not_stored())?;
    dto::UserSettingsDto::parse(defaults).map_err(|_| not_stored())
}

/// Sets and the settings of API 6.3.0 are answered and not stored yet (ADR-0053).
pub(crate) fn not_stored() -> DomainError {
    DomainError::new(
        DomainErrorCode::Unsupported,
        "This setting is not stored yet",
    )
}

/// The settings a `PATCH /me/settings` body changes; `homeFolder: null` removes the home folder.
pub(crate) fn to_settings_patch(
    body: dto::UserSettingsPatch,
) -> Result<UserSettingsPatch, DomainError> {
    let is_new = body.layout.is_some()
        || body.input.is_some()
        || body.density.is_some()
        || body.mouse_selection.is_some()
        || body.right_button.is_some()
        || body.new_tab_start.is_some()
        || body.touch_drop.is_some()
        || body.modules.is_some();
    if is_new {
        return Err(not_stored());
    }
    let home_folder = match &body.home_folder {
        None => HomeFolderChange::Keep,
        Some(None) => HomeFolderChange::Remove,
        Some(Some(path)) => HomeFolderChange::Set(from_path_dto(path)?),
    };
    let viewers = |viewers: Record<String>| {
        let viewers = viewers.iter();
        viewers
            .map(|(extension, viewer)| (extension.clone(), viewer.as_str().into()))
            .collect()
    };
    Ok(UserSettingsPatch {
        theme: body
            .theme
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(theme_from_dto),
        date_format: body
            .date_format
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(date_format_from_dto),
        size_format: body
            .size_format
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(size_format_from_dto),
        keymap: body
            .keymap
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?,
        default_conflict_policy: body
            .default_conflict_policy
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(conflict_policy_from_dto),
        new_tab_location: body
            .new_tab_location
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(new_tab_from_dto),
        default_view_mode: body
            .default_view_mode
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(view_mode_from_dto),
        default_sort: body
            .default_sort
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(|sort| Sort {
                key: sort_key_from_dto(sort.key),
                dir: sort_dir_from_dto(sort.dir),
            }),
        show_hidden: body
            .show_hidden
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?,
        home_folder,
        action_bar: body
            .action_bar
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(|order| ActionBarOrder {
                browsing: order.browsing,
                selection: order.selection,
            }),
        default_viewers: body
            .default_viewers
            .map(|value| value.ok_or_else(not_stored))
            .transpose()?
            .map(viewers),
    })
}

#[cfg(test)]
mod tests {
    use fdash_application::{HomeFolderChange, Theme};
    use fdash_contracts::{Contract as _, UserSettingsPatch};
    use fdash_json::Json;

    use super::to_settings_patch;

    fn patch(body: &str) -> fdash_application::UserSettingsPatch {
        let body = UserSettingsPatch::parse(Json::parse(body).unwrap()).unwrap();
        to_settings_patch(body).unwrap()
    }

    #[test]
    fn changes_only_what_a_patch_names() {
        let changed = patch(r#"{"theme":"dark"}"#);
        assert_eq!(changed.theme, Some(Theme::Dark));
        assert_eq!(changed.show_hidden, None);
        assert_eq!(changed.home_folder, HomeFolderChange::Keep);
    }

    #[test]
    fn removes_the_home_folder_with_null() {
        let removed = patch(r#"{"homeFolder":null}"#);
        assert_eq!(removed.home_folder, HomeFolderChange::Remove);
        let set = patch(r#"{"homeFolder":{"rootId":"media","segments":["a"]}}"#);
        assert!(
            matches!(set.home_folder, HomeFolderChange::Set(path) if path.to_string() == "/media/a")
        );
    }
}

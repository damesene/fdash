//! Counterpart of the reports in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_application::plugins::{ColumnType, ReportCell, ReportColumn, ReportTable};
use fdash_contracts::plugin_runtime::{ColumnKind, Report};
use fdash_domain::DomainError;
use fdash_json::{Json, Record};

use super::errors::plugin_error;

/// A report a task returned. `rows` is free JSON in the interface: each row must be an object with
/// scalar cells; cells of unknown columns are dropped.
pub(crate) fn from_runtime_report(
    report: Report,
    plugin_id: &str,
) -> Result<ReportTable, DomainError> {
    let Json::List(rows) = report.rows else {
        return Err(plugin_error("A report's rows must be a list", plugin_id));
    };
    let columns: Vec<ReportColumn> = report
        .columns
        .into_iter()
        .map(|column| ReportColumn {
            id: column.id,
            title: column.title,
            kind: column_type(column.kind),
        })
        .collect();
    let rows = rows.into_iter().map(|row| read_row(row, &columns));
    let rows = rows
        .collect::<Result<_, _>>()
        .map_err(|problem| plugin_error(problem, plugin_id))?;
    Ok(ReportTable {
        title: report.title,
        columns,
        rows,
    })
}

fn read_row(row: Json, columns: &[ReportColumn]) -> Result<Record<ReportCell>, &'static str> {
    let Json::Object(cells) = row else {
        return Err("A report row must be an object");
    };
    let mut found = Vec::new();
    for column in columns {
        let cell = cells.iter().find(|(key, _)| *key == column.id);
        if let Some((_, cell)) = cell {
            found.push((column.id.clone(), read_cell(cell)?));
        }
    }
    Ok(found.into_iter().collect())
}

fn read_cell(cell: &Json) -> Result<ReportCell, &'static str> {
    match cell {
        Json::Null => Ok(ReportCell::Null),
        Json::Bool(value) => Ok(ReportCell::Boolean(*value)),
        Json::Number(value) => Ok(ReportCell::Number(*value)),
        Json::Text(value) => Ok(ReportCell::Text(value.clone())),
        Json::List(_) | Json::Object(_) => Err("A report cell must be text, a number or a boolean"),
    }
}

fn column_type(kind: ColumnKind) -> ColumnType {
    match kind {
        ColumnKind::Text => ColumnType::Text,
        ColumnKind::Number => ColumnType::Number,
        ColumnKind::Date => ColumnType::Date,
        ColumnKind::Badge => ColumnType::Badge,
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Contract as _;

    use super::*;

    fn read(rows: &str) -> Result<ReportTable, DomainError> {
        let report = format!(
            r#"{{"columns":[{{"id":"name","title":"Name","kind":"text"}}],"rows":{rows}}}"#
        );
        from_runtime_report(Report::parse(Json::parse(&report).unwrap()).unwrap(), "p")
    }

    #[test]
    fn cells_of_the_declared_columns_are_kept_and_nested_cells_refused() {
        let report = read(r#"[{"name":"a","extra":1},{}]"#).unwrap();
        let expected = [("name", ReportCell::Text("a".into()))];
        assert_eq!(
            report.rows,
            [expected.into_iter().collect(), Record::default()]
        );
        assert_eq!(report.columns.len(), 1);
        for rows in [r#"[{"name":{"deep":1}}]"#, r#""nope""#, "[1]"] {
            assert!(read(rows).is_err(), "{rows}");
        }
    }
}

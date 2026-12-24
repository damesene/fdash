//! Counterpart of the report in `packages/adapters-node/src/persistence/sqlite/job-codec.ts`: the
//! `report_json` column of `job_reports`.

use fdash_application::plugins::{ColumnType, ReportCell, ReportColumn, ReportTable};
use fdash_contracts::{Contract, JsonSink, ReadError, Schema, Wire};
use fdash_json::{Json, Record, WireText};

use crate::server::storage::stored::{Named, StoredName, TEXT, list};
use crate::server::storage::versioned_format::VersionedFormat;

stored_names!(ColumnType);

stored_object! {
    struct StoredColumn {
        required id "id": WireText = &TEXT,
        required title "title": WireText = &TEXT,
        required kind "kind": Named<ColumnType> = ColumnType::SCHEMA,
    }
}

#[derive(Debug, Clone, PartialEq)]
struct StoredCell(ReportCell);

impl Wire for StoredCell {
    fn read(json: Json) -> Result<Self, ReadError> {
        Ok(Self(match json {
            Json::Text(text) => ReportCell::Text(text),
            Json::Number(number) => ReportCell::Number(number),
            Json::Bool(value) => ReportCell::Boolean(value),
            Json::Null => ReportCell::Null,
            Json::List(_) | Json::Object(_) => {
                return Err(ReadError {
                    expected: "a cell of a report",
                });
            }
        }))
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match &self.0 {
            ReportCell::Text(text) => text.write(sink),
            ReportCell::Number(number) => number.write(sink),
            ReportCell::Boolean(value) => value.write(sink),
            ReportCell::Null => ().write(sink),
        }
    }
}

static ROW: Schema = Schema::Record {
    key: &TEXT,
    value: &Schema::Union(&[
        &TEXT,
        &Schema::Number {
            whole: false,
            checks: &[],
        },
        &Schema::Bool,
        &Schema::Null,
    ]),
};

stored_object! {
    struct StoredReport {
        optional title "title": WireText = &TEXT,
        required columns "columns": Vec<StoredColumn> = &list(StoredColumn::SCHEMA),
        required rows "rows": Vec<Record<StoredCell>> = &list(&ROW),
    }
}

static FORMAT: VersionedFormat = VersionedFormat {
    name: "job-report",
    schema: StoredReport::SCHEMA,
    current_version: 1,
    migrations: &[],
};

pub(super) fn report_to_column(report: &ReportTable) -> String {
    let columns = report.columns.iter().map(|column| StoredColumn {
        id: column.id.clone(),
        title: column.title.clone(),
        kind: Named(column.kind),
    });
    let rows = report.rows.iter().cloned().map(|row| {
        let cells = row.into_iter().map(|(id, cell)| (id, StoredCell(cell)));
        cells.collect()
    });
    FORMAT.encode_text(&StoredReport {
        title: report.title.clone(),
        columns: columns.collect(),
        rows: rows.collect(),
    })
}

/// The stored report, or why it cannot be read.
pub(super) fn report_from_column(text: &str) -> Result<ReportTable, String> {
    let stored: StoredReport = FORMAT.decode_text(text)?;
    let columns = stored.columns.into_iter().map(|column| ReportColumn {
        id: column.id,
        title: column.title,
        kind: column.kind.0,
    });
    let rows = stored.rows.into_iter().map(|row| {
        let cells = row.into_iter().map(|(id, cell)| (id, cell.0));
        cells.collect()
    });
    Ok(ReportTable {
        title: stored.title,
        columns: columns.collect(),
        rows: rows.collect(),
    })
}

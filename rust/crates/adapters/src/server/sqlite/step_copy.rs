//! Counterpart of `copyRecordedSteps` in
//! `packages/adapters-node/src/persistence/sqlite/sqlite-job-repository.ts`.

use fdash_domain::JobId;

use super::database::{SqliteDatabase, SqliteError};
use super::migrations::recorded_step;

pub(super) async fn copy_steps(
    database: &SqliteDatabase,
    from: &JobId,
    to: &JobId,
) -> Result<(), SqliteError> {
    let (from, to) = (from.clone(), to.clone());
    let copy = database.transaction(move |transaction| {
    let mut insert = transaction.prepare_cached(concat!(
        "INSERT INTO job_steps (job_id, seq, ref, operation_index, source, target, status, bytes,
           error_code, intent_json)
         SELECT ?2, seq, ref, operation_index, source, target, status, bytes, error_code, intent_json
         FROM job_steps WHERE job_id = ?1 AND ",
        recorded_step!()
    ))?;
    insert.execute([from.as_str(), to.as_str()])
    });
    copy.await.map(drop)
}

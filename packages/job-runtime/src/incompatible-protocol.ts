import {
  incompatibleWorkerProtocolDetails,
  WORKER_PROTOCOL_VERSION,
  type WorkerToSupervisor,
} from "@fdash-app/contracts";
import { errorToDto } from "@fdash-app/core-api/wire";
import { domainError } from "@fdash-app/domain";

/** The result a worker answers a server of another protocol version with, so the job says why (G19). */
export function incompatibleProtocolResult(server: unknown): WorkerToSupervisor {
  return {
    type: "result",
    status: "failed",
    error: errorToDto(
      domainError(
        "UNSUPPORTED",
        "Incompatible worker protocol",
        incompatibleWorkerProtocolDetails({ worker: WORKER_PROTOCOL_VERSION, server }),
      ),
    ),
  };
}

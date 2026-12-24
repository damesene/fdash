/**
 * Versions the server announces so clients notice a skew (C3, ADR-0015).
 *
 * - `API_VERSION` is the semantic version of the HTTP and WebSocket contracts. A different major
 *   version is incompatible: the client reloads itself. A newer minor or patch is compatible.
 * - The build version identifies the deployed application; when it differs from the build the
 *   client was loaded from, the client asks the user to reload (its code is stale, not broken).
 *
 * Both travel in every HTTP response (headers below) and in the WebSocket `welcome` message.
 */
export const API_VERSION = "6.0.0";
export const API_VERSION_HEADER = "x-fdash-api-version";
export const BUILD_VERSION_HEADER = "x-fdash-build";

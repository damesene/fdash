import type { RouteResponse, routes } from "@fdash-app/contracts";

/** The user's settings as the core answers them: Everywhere (`settings`) and what differs elsewhere (`sets`). */
export type StoredUserSettings = RouteResponse<typeof routes.getSettings>;

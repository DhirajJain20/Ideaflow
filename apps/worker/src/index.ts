import { ROLES, type Role } from "@mirro/shared";

export const WORKER_ROLES: readonly Role[] = ROLES;

console.log(`[mirro/worker] Placeholder ready (known roles: ${WORKER_ROLES.join(", ")})`);

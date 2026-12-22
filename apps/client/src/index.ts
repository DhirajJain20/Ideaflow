import { BOARD_OBJECT_TYPES, type BoardObjectType, type Role } from "@mirro/shared";

export const DEFAULT_ROLE: Role = "viewer";
export const SUPPORTED_OBJECT_TYPES: readonly BoardObjectType[] = BOARD_OBJECT_TYPES;

export function getClientInfo(): { app: string; objectTypes: readonly BoardObjectType[] } {
  return {
    app: "mirro/client",
    objectTypes: SUPPORTED_OBJECT_TYPES,
  };
}

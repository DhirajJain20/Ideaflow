import type { Role } from "@mirro/shared";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
      };
      boardRole?: Role;
    }
  }
}

export {};

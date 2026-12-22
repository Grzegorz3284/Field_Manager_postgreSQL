import type { RequestContext } from "./utils/context";

declare global {
   
  namespace Express {
    interface Request {
      ctx: RequestContext;
    }
  }
}

export {};

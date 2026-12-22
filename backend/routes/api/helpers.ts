// Pomocnicze funkcje wspólne dla tras.
import type { Request } from "express";
import { uuid } from "../../shared";
import { tooMany } from "../../utils/errors";
import { validate } from "../../utils/http";

export const id = (req: Request, name = "id") => validate(uuid, req.params[name]);
export const bool = (v: unknown) => v === "true" || v === "1";
export const limiterHandler = () => {
  throw tooMany("Zbyt wiele prób – spróbuj ponownie za kilka minut");
};

export class RequestError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

type StatusError = { status: number; message: string };

function isStatusError(err: unknown): err is StatusError & Error {
  if (!(err instanceof Error)) return false;
  if (err instanceof RequestError) return true;
  const value = err as { name?: unknown; status?: unknown };
  return value.name === "AccountingError" && typeof value.status === "number";
}

/** Walk error.cause up to 5 layers for RequestError / AccountingError. */
export function unwrapCause(err: unknown): StatusError | null {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (isStatusError(current)) return current;
    if (!(current instanceof Error) || current.cause == null) break;
    current = current.cause;
  }
  return null;
}

export function errorResponse(err: unknown): { status: number; message: string } {
  const unwrapped = unwrapCause(err);
  if (unwrapped) return { status: unwrapped.status, message: unwrapped.message };
  if (err && typeof err === "object") {
    const value = err as { status?: unknown; statusCode?: unknown; type?: unknown; code?: unknown; name?: unknown; message?: unknown };
    if (value.type === "entity.too.large") return { status: 413, message: "Request body too large" };
    if (value.type === "entity.parse.failed") return { status: 400, message: "Malformed JSON request body" };
    if (value.name === "PrismaClientKnownRequestError") {
      if (value.code === "P2002") return { status: 409, message: "A record with these details already exists" };
      if (value.code === "P2003") return { status: 409, message: "This record is still referenced and cannot be changed" };
      if (value.code === "P2025") return { status: 404, message: "Record not found" };
      if (["P2000", "P2006", "P2009", "P2011", "P2012", "P2013", "P2019", "P2020", "P2023", "P2024", "P2029"].includes(String(value.code))) {
        return { status: value.code === "P2024" ? 500 : 400, message: value.code === "P2024" ? "Database temporarily unavailable" : "Invalid request data" };
      }
    }
    if (value.name === "PrismaClientValidationError" || value.name === "RangeError" || value.name === "Invalid Date") {
      return { status: 400, message: "Invalid request data" };
    }
  }
  return { status: 500, message: "Internal server error" };
}

export function globalErrorHandler(err: unknown, _req: import("express").Request, res: import("express").Response, _next: import("express").NextFunction): void {
  const mapped = errorResponse(err);
  if (mapped.status >= 500) console.error(err);
  if (res.headersSent) return;
  if (err instanceof Error && err.name === "NegativeStockWarning" && "shortages" in err) {
    res.status(409).json({
      error: err.message,
      code: "NEGATIVE_STOCK_WARN",
      shortages: (err as Error & { shortages: unknown }).shortages,
    });
    return;
  }
  const details = err instanceof RequestError ? err.details : undefined;
  res.status(mapped.status).json(details !== undefined ? { error: mapped.message, details } : { error: mapped.message });
}

export function oneParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export class RawStockError extends Error {
  constructor(
    public readonly code:
      | "stock_revision_conflict"
      | "stock_check_required"
      | "weight_correction_required"
      | "stock_already_moved"
      | "invalid_request"
      | "not_found",
    public readonly status: 400 | 404 | 409 = 409,
  ) {
    super(code);
  }
}

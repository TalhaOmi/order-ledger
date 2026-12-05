/** A business rule was broken (overpayment, duplicate id, unknown order...). Maps to HTTP 400/404/409. */
export class LedgerError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409 | 422 = 400
  ) {
    super(message);
    this.name = "LedgerError";
  }
}

/** Input could not be parsed or failed schema checks. Carries one message per problem. */
export class ValidationError extends Error {
  constructor(public readonly details: string[]) {
    super(details[0] ?? "Invalid input");
    this.name = "ValidationError";
  }
}

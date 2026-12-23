export class NotFoundError extends Error {
  statusCode = 404;
}

/** Дані порушують правило, назву якого передано. */
export class ValidationError extends Error {
  statusCode = 400;

  constructor(rule) {
    super('Validation error');
    this.rule = rule;
  }
}

export class ConflictError extends Error {
  statusCode = 409;

  constructor(currentVersion) {
    super('Conflict: the record was modified by another user');
    this.currentVersion = currentVersion;
  }
}

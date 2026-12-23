export class NotFoundError extends Error {
  statusCode = 404;
}

export class ConflictError extends Error {
  statusCode = 409;

  constructor(currentVersion) {
    super('Conflict: the record was modified by another user');
    this.currentVersion = currentVersion;
  }
}

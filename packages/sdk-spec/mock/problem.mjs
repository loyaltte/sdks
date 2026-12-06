// An error the mock answers with: the status, the API's error code, a message and optional per-field detail.
export class Problem extends Error {
  constructor(status, code, message, fields) {
    super(message);
    Object.assign(this, { status, code, fields });
  }
}

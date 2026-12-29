/** An error the caller can act on. Its message is safe to show; anything else is a bug. */
export class PlannerError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const invalid = (message) => new PlannerError(400, message);
export const conflict = (message) => new PlannerError(409, message);

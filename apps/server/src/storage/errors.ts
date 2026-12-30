/** An error the API answers with its own status and `{ error: message, ...extra }`. */
export class HubError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

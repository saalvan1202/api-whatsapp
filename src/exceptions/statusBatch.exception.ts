export type StatusSendSummary = {
  total: number;
  sent: number;
  failed: number;
  failedJids: string[];
  reasons: string[];
};

// Thrown when a status (status@broadcast) reached only part of its recipients.
// Carries the summary so the route can answer the frontend with a structured body.
export class StatusBatchError extends Error {
  constructor(public readonly summary: StatusSendSummary) {
    super(
      `Status sent to ${summary.sent}/${summary.total} recipients (${summary.reasons.join('; ') || 'unknown error'})`,
    );
    this.name = 'StatusBatchError';
  }
}

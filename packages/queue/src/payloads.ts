import { z } from "zod";

// Payload for the `analysis.run` job. Validated on enqueue (here) and again on
// the consume side in Unit 07 (Invariant 9).
export const AnalysisRunPayloadSchema = z.object({
  requestId: z.string(), // AnalysisRequest.id (canonical id)
  jobId: z.string(), // AnalysisJob.id (so the worker can update the exact row)
  // AnalysisJob.attempts at the moment this run was (re)queued by a human
  // retry. The worker's automatic retry budget counts attempts above this, so
  // a manual retry of an exhausted job still gets its own fair retries.
  // Absent = 0 (a fresh analysis).
  attemptBase: z.number().int().min(0).optional(),
});

export type AnalysisRunPayload = z.infer<typeof AnalysisRunPayloadSchema>;

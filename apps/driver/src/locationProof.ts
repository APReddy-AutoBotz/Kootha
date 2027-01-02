import type {
  AdWorkExecutionDayStatus,
  DriverExecutionAction,
  TrackingHealthStatus,
  TrackingSessionStatus,
} from "@kootha/shared";

export const maxLocationSyncRetries = 5;
export const maxLocationSyncBatchSize = 100;
export const driverApiRequestTimeoutMs = 15_000;

export type BufferedLocationPoint = {
  local_id: string;
  client_point_id: string;
  tracking_session_id: string;
  ad_work_id: string;
  ad_work_day_id: string;
  assignment_id: string;
  driver_id: string;
  vehicle_id: string | null;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  captured_at: string;
  sync_status: "pending" | "sync_failed";
  retry_count: number;
  last_sync_attempt_at: string | null;
};

export type LocationPointScope = {
  trackingSessionId: string;
  adWorkId: string;
  adWorkDayId: string;
  assignmentId: string;
  driverId: string;
  vehicleId: string | null;
};

export type ForegroundLocationContext = {
  locationProofRequired: boolean;
  trackingSessionId: string | null;
  trackingStatus: TrackingSessionStatus;
  executionStatus: AdWorkExecutionDayStatus;
};

export type ForegroundLocationDecision = "capture" | "inactive" | "permission_missing";

export type IdempotencyAttempt = {
  fingerprint: string;
  requestId: string;
};

export class DriverApiError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "DriverApiError";
    this.status = status;
    this.retryable = status === null || isRetryableDriverApiStatus(status);
  }
}

export async function withDriverApiTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = driverApiRequestTimeoutMs,
): Promise<T> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(new DriverApiError("Request timed out. Check connection and retry.", null));
      controller.abort();
    }, Math.max(1, timeoutMs));
  });

  try {
    return await Promise.race([request(controller.signal), timeout]);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isRetryableDriverApiStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function shouldBufferLocationFailure(error: unknown): boolean {
  return !(error instanceof DriverApiError) || error.retryable;
}

export function shouldReconcileWorkMutationFailure(error: unknown): boolean {
  return error instanceof DriverApiError || error instanceof TypeError;
}

export function createClientRequestId(prefix: string): string {
  return prefix
    + "-"
    + Date.now().toString(36)
    + "-"
    + Math.random().toString(36).slice(2, 12).padEnd(10, "0");
}

export function createSubmissionFingerprint(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;

  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    first = Math.imul(first ^ codeUnit, 0x01000193);
    second = Math.imul(second ^ codeUnit ^ (first >>> 16), 0x85ebca6b);
  }

  return (first >>> 0).toString(16).padStart(8, "0")
    + (second >>> 0).toString(16).padStart(8, "0");
}

export function parseIdempotencyAttempt(value: string | null): IdempotencyAttempt | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as Partial<IdempotencyAttempt>;
    if (typeof parsed.fingerprint !== "string"
      || !/^[a-f0-9]{16}$/.test(parsed.fingerprint)
      || typeof parsed.requestId !== "string"
      || parsed.requestId.length < 16
      || parsed.requestId.length > 96
      || !/^[a-z0-9-]+$/.test(parsed.requestId)) {
      return null;
    }

    return {
      fingerprint: parsed.fingerprint,
      requestId: parsed.requestId,
    };
  } catch {
    return null;
  }
}

export function getIdempotencyAttempt(
  current: IdempotencyAttempt | null,
  fingerprint: string,
  createRequestId: () => string,
): IdempotencyAttempt {
  if (current?.fingerprint === fingerprint) {
    return current;
  }

  return {
    fingerprint,
    requestId: createRequestId(),
  };
}

export function getLocationStatusAfterSuccessfulSync(input: {
  executionStatus: AdWorkExecutionDayStatus;
  requestTrackingStatus: TrackingSessionStatus;
  currentTrackingStatus: TrackingSessionStatus;
  failedCount: number;
  acceptedCount: number;
  trackingHealthStatus: TrackingHealthStatus;
}): TrackingSessionStatus {
  if (input.currentTrackingStatus !== input.requestTrackingStatus) {
    return input.currentTrackingStatus;
  }

  const serverConfirmedActive = input.executionStatus === "running"
    && input.failedCount === 0
    && input.acceptedCount > 0
    && input.trackingHealthStatus !== "sync_failed";

  return serverConfirmedActive ? "running" : input.currentTrackingStatus;
}

export function getLocationStatusAfterWorkAction(
  action: DriverExecutionAction,
  currentTrackingStatus: TrackingSessionStatus,
): TrackingSessionStatus {
  if (action === "take_break") {
    return "paused";
  }

  if (action === "end" || action === "issue") {
    return "stopped";
  }

  return currentTrackingStatus;
}

export function getForegroundLocationDecision(
  context: ForegroundLocationContext,
  permissionGranted: boolean,
): ForegroundLocationDecision {
  const active = context.locationProofRequired
    && Boolean(context.trackingSessionId)
    && context.trackingStatus === "running"
    && context.executionStatus === "running";

  if (!active) {
    return "inactive";
  }

  return permissionGranted ? "capture" : "permission_missing";
}

export function parseBufferedLocationPoints(value: string | null): BufferedLocationPoint[] {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value) as unknown;

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((point): point is BufferedLocationPoint => {
      if (!point || typeof point !== "object") {
        return false;
      }

      const candidate = point as Partial<BufferedLocationPoint>;
      return typeof candidate.local_id === "string"
        && typeof candidate.client_point_id === "string"
        && typeof candidate.tracking_session_id === "string"
        && typeof candidate.ad_work_id === "string"
        && typeof candidate.ad_work_day_id === "string"
        && typeof candidate.assignment_id === "string"
        && typeof candidate.driver_id === "string"
        && (candidate.vehicle_id === null || typeof candidate.vehicle_id === "string")
        && isFiniteNumber(candidate.latitude)
        && isFiniteNumber(candidate.longitude)
        && (candidate.accuracy === null || isFiniteNumber(candidate.accuracy))
        && (candidate.speed === null || isFiniteNumber(candidate.speed))
        && (candidate.heading === null || isFiniteNumber(candidate.heading))
        && typeof candidate.captured_at === "string"
        && (candidate.sync_status === "pending" || candidate.sync_status === "sync_failed")
        && typeof candidate.retry_count === "number"
        && Number.isInteger(candidate.retry_count)
        && candidate.retry_count >= 0
        && (candidate.last_sync_attempt_at === null || typeof candidate.last_sync_attempt_at === "string");
    });
  } catch {
    return [];
  }
}

export function isPointForLocationScope(point: BufferedLocationPoint, scope: LocationPointScope): boolean {
  return point.tracking_session_id === scope.trackingSessionId
    && point.ad_work_id === scope.adWorkId
    && point.ad_work_day_id === scope.adWorkDayId
    && point.assignment_id === scope.assignmentId
    && point.driver_id === scope.driverId
    && point.vehicle_id === scope.vehicleId;
}

export function mergeBufferedLocationPoint(
  points: BufferedLocationPoint[],
  point: BufferedLocationPoint,
): BufferedLocationPoint[] {
  if (points.some((existing) => existing.client_point_id === point.client_point_id)) {
    return points;
  }

  return [...points, point];
}

/**
 * Only a refusal by the server counts as a try. Without a signal the places wait, and go
 * out by themselves when it is back, however long that takes.
 */
export function markLocationPointsFailed(
  points: BufferedLocationPoint[],
  clientPointIds: Iterable<string>,
  attemptedAt: string,
  refused = true,
): BufferedLocationPoint[] {
  const failedClientIds = new Set(clientPointIds);
  return points.map((point) => failedClientIds.has(point.client_point_id)
    ? {
        ...point,
        sync_status: "sync_failed",
        retry_count: point.retry_count + (refused ? 1 : 0),
        last_sync_attempt_at: attemptedAt,
      }
    : point);
}

export function removeAcceptedLocationPoints(
  points: BufferedLocationPoint[],
  acceptedClientPointIds: Iterable<string>,
): BufferedLocationPoint[] {
  const accepted = new Set(acceptedClientPointIds);
  return points.filter((point) => !accepted.has(point.client_point_id));
}

export function getUnacceptedLocationPoints(
  points: BufferedLocationPoint[],
  acceptedClientPointIds: Iterable<string>,
): BufferedLocationPoint[] {
  const accepted = new Set(acceptedClientPointIds);
  return points.filter((point) => !accepted.has(point.client_point_id));
}

export function selectLocationPointsForSync(
  points: BufferedLocationPoint[],
  force: boolean,
): BufferedLocationPoint[] {
  return points
    .filter((point) => force || point.retry_count < maxLocationSyncRetries)
    .sort((left, right) => left.retry_count - right.retry_count)
    .slice(0, maxLocationSyncBatchSize);
}

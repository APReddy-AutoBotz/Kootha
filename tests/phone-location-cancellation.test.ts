import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { canStartMobileLocationProof } from "@kootha/shared";
import {
  DriverApiError,
  getForegroundLocationDecision,
  getLocationStatusAfterWorkAction,
  maxLocationSyncRetries,
  shouldBufferLocationFailure,
} from "../apps/driver/src/locationProof";
import { inServerTime } from "../apps/driver/src/phoneClock";

// Execute the actual handlers with controlled async platform boundaries. These
// are software race tests, not Android permission or physical GPS evidence.
const source = ts.createSourceFile(
  "App.tsx", readFileSync("apps/driver/App.tsx", "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX,
);
const handlerNames = [
  "recordCurrentLocationPoint", "refreshBufferedLocationSummary", "handleStartLocationProof",
  "refreshActiveLocationAuthorization", "handleWorkAction",
];
const handlers: string[] = [];
function collect(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name && handlerNames.includes(node.name.text)) {
    handlers.push(node.getText(source));
  }
  ts.forEachChild(node, collect);
}
collect(source);
if (handlers.length !== handlerNames.length) throw new Error("Driver handler test bindings changed.");
const handlerJs = ts.transpileModule(handlers.join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function harness(changes: Record<string, unknown> = {}) {
  const work = {
    ad_work_id: "fake-work", ad_work_day_id: "fake-day", assignment_id: "fake-assignment",
    driver_id: "fake-driver", vehicle_id: "fake-vehicle", mobile_tracking_status: "running",
    mobile_tracking_session_id: "fake-session",
    execution_status: "running", mobile_location_proof_required: true,
  };
  const state = Object.fromEntries([
    "setPendingOfflineCount", "setLastSavedLocationTime", "setLocationHealthStatus",
    "setLocationMessage", "setLocationPointCount", "setLastLocationUpdate", "setLastSyncTime",
    "setLocationStatus", "setIsLocationBusy", "setWorkRows", "setWorkMessage", "setLocationSessionId",
    "setWorkMessageAction", "setIsWorkLoading", "setCompletionNote", "setIssueNote",
  ].map((key) => [key, vi.fn()]));
  const deps = {
    ...state,
    currentWork: work,
    mobileNumber: "9000000000", workCode: "FAKE00",
    locationStatus: "running", locationPointCount: 0,
    locationUnderstanding: true, locationAgreement: true, canStartLocationProof: true,
    workActionInFlight: { current: false }, locationCaptureInFlight: { current: false },
    locationCaptureGeneration: { current: 1 },
    locationCaptureStartedAt: { current: 0 }, locationCaptureAttempt: { current: 0 },
    staleLocationCaptureMs: 120_000,
    locationFixUnavailableMessage: "Could not get this phone's location. Move to an open place and try again.",
    clearLocationFixWarning: vi.fn(),
    toDriverErrorMessage: (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback,
    getForegroundLocationDecision, canStartMobileLocationProof, DriverApiError,
    maxLocationSyncRetries, shouldBufferLocationFailure,
    loadAssignedWork: vi.fn().mockResolvedValue([work]),
    startMobileTracking: vi.fn().mockResolvedValue({ tracking_session_id: "fake-session", status: "running" }),
    Location: {
      Accuracy: { Balanced: 3, High: 4 },
      getForegroundPermissionsAsync: vi.fn().mockResolvedValue({ granted: true }),
      requestForegroundPermissionsAsync: vi.fn().mockResolvedValue({ granted: true }),
      hasServicesEnabledAsync: vi.fn().mockResolvedValue(true),
      getCurrentPositionAsync: vi.fn().mockResolvedValue({
        timestamp: Date.now(), coords: { latitude: 0, longitude: 0, accuracy: 5, speed: null, heading: null },
      }),
    },
    markLocationPermissionMissingOnDevice: vi.fn(),
    askToStayAwake: vi.fn().mockResolvedValue(undefined),
    askToSwitchOnLocation: vi.fn().mockResolvedValue(true),
    locationIsOffMessage: "Location is switched off on this phone. Switch it on and try again.",
    placeOutsideWorkTime: "Location point is outside the active work time",
    inServerTime,
    toFiniteLocationValue: (value: number | null) => value,
    createClientPointId: () => "fake-point",
    lastLocationSavedAt: { current: 0 },
    toBufferedLocationPoint: (position: { timestamp: number }) => ({ client_point_id: "fake-point", captured_at: new Date(position.timestamp).toISOString(), accuracy: 5 }),
    getLocationQualityFromAccuracy: () => "good",
    recordMobileLocationPoint: vi.fn().mockRejectedValue(new TypeError("offline")),
    saveBufferedLocationPoint: vi.fn().mockResolvedValue(undefined),
    pruneBufferedLocationPointsForWork: vi.fn().mockResolvedValue([
      { captured_at: "2026-09-12T00:00:00.000Z", sync_status: "pending", retry_count: 0 },
    ]),
    syncBufferedLocationPointsForWork: vi.fn().mockResolvedValue(undefined),
    completionNote: "", issueNote: "", proofNote: "", proofArea: "", proofType: "other",
    currentStatus: "running", locationSessionId: "fake-session", pendingOfflineCount: 0,
    validateDriverExecutionAction: () => [],
    saveWorkAction: vi.fn().mockResolvedValue(undefined),
    refreshAssignedWork: vi.fn().mockResolvedValue([work]),
    getLocationStatusAfterWorkAction,
    locationGoesOn: { current: false },
    driverLabels: { locationProofStopped: "Location Proof Stopped", workCompleted: "Work Completed", locationSavedOffline: "Location Saved Offline", locationProofRunning: "Location Proof Running" },
  };
  const scope = { ...deps, ...changes };
  const run = new Function(...Object.keys(scope), handlerJs + "\nreturn { " + handlerNames.join(",") + " };")(
    ...Object.values(scope),
  ) as {
    handleWorkAction: (action: string) => Promise<void>;
    recordCurrentLocationPoint: (sessionId: string, showMessage?: boolean, status?: string, position?: unknown) => Promise<boolean>;
    handleStartLocationProof: (hasAgreed?: boolean) => Promise<void>;
  };
  return { deps, state, run };
}

describe("phone capture cancellation across asynchronous storage", () => {
  for (const stage of ["saveBufferedLocationPoint", "pruneBufferedLocationPointsForWork"] as const) {
    it(`does not publish state or request another sync after cancellation during ${stage}`, async () => {
      const { deps, state, run } = harness();
      const entered = deferred();
      const held = deferred();
      deps[stage].mockImplementation(async () => {
        entered.resolve();
        await held.promise;
        return [{ captured_at: "2026-09-12T00:00:00.000Z", sync_status: "pending", retry_count: 0 }];
      });
      const pending = run.recordCurrentLocationPoint("fake-session");
      await entered.promise;
      deps.locationCaptureGeneration.current += 1;
      held.resolve();
      expect(await pending).toBe(false);
      for (const setter of Object.values(state)) expect(setter).not.toHaveBeenCalled();
      expect(deps.syncBufferedLocationPointsForWork).not.toHaveBeenCalled();
      expect(deps.locationCaptureInFlight.current).toBe(false);
    });
  }

  it("starts a fresh capture when an earlier attempt has hung past the stale limit", async () => {
    const { deps, run } = harness();
    const nowSpy = vi.spyOn(Date, "now");
    try {
      nowSpy.mockReturnValue(1_000_000);
      // The first attempt hangs forever on its authorization request.
      deps.loadAssignedWork.mockImplementationOnce(() => new Promise(() => undefined));
      void run.recordCurrentLocationPoint("fake-session");
      await Promise.resolve();
      expect(deps.locationCaptureInFlight.current).toBe(true);

      // Within the limit, a new tick is skipped.
      nowSpy.mockReturnValue(1_000_000 + 60_000);
      expect(await run.recordCurrentLocationPoint("fake-session")).toBe(false);
      expect(deps.loadAssignedWork).toHaveBeenCalledTimes(1);

      // Past the limit, a fresh attempt runs and buffers its point offline.
      nowSpy.mockReturnValue(1_000_000 + 121_000);
      expect(await run.recordCurrentLocationPoint("fake-session")).toBe(true);
      expect(deps.loadAssignedWork).toHaveBeenCalledTimes(2);
      expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
      expect(deps.locationCaptureInFlight.current).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("keeps a place that arrives while the one before is still being sent", async () => {
    const { deps, run } = harness();
    deps.loadAssignedWork.mockImplementationOnce(() => new Promise(() => undefined));
    void run.recordCurrentLocationPoint("fake-session");
    await Promise.resolve();
    const position = { timestamp: Date.now(), coords: {} };
    expect(await run.recordCurrentLocationPoint("fake-session", false, "running", position)).toBe(false);
    expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
    expect(await run.recordCurrentLocationPoint("fake-session", false, "paused", position)).toBe(false);
    expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
  });

  it("saves the place the phone service hands over without asking the phone again", async () => {
    const { deps, run } = harness();
    await run.recordCurrentLocationPoint("fake-session", false, "running", { timestamp: Date.now(), coords: { accuracy: 5 } });
    expect(deps.Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(deps.recordMobileLocationPoint).toHaveBeenCalledOnce();
  });

  it("keeps every place without a signal, also when location was started after the work was opened", async () => {
    const { deps, run } = harness();
    // The loaded work is from before Start Location Proof.
    Object.assign(deps.currentWork, { mobile_tracking_status: "not_started", mobile_tracking_session_id: null });
    deps.loadAssignedWork.mockRejectedValue(new TypeError("Network request timed out"));
    const place = { timestamp: Date.now(), coords: { accuracy: 5 } };
    expect(await run.recordCurrentLocationPoint("fake-session", false, "running", place)).toBe(true);
    expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
    // After Break or Stop nothing is collected.
    expect(await run.recordCurrentLocationPoint("fake-session", false, "paused", place)).toBe(false);
    expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
  });

  it("leaves out a place from just before the start without stopping location", async () => {
    const { deps, state, run } = harness();
    deps.recordMobileLocationPoint.mockRejectedValue(new DriverApiError(deps.placeOutsideWorkTime, 400));
    expect(await run.recordCurrentLocationPoint("fake-session", false)).toBe(true);
    expect(state.setLocationStatus).not.toHaveBeenCalledWith("stopped");
    expect(deps.saveBufferedLocationPoint).not.toHaveBeenCalled();
    // Any other refusal means that the work itself has changed.
    deps.recordMobileLocationPoint.mockRejectedValue(new DriverApiError("Could not save location update.", 400));
    expect(await run.recordCurrentLocationPoint("fake-session", false)).toBe(false);
    expect(state.setLocationStatus).toHaveBeenCalledWith("stopped");
  });

  it("names the cause when the phone gives no place", async () => {
    const { deps, state, run } = harness();
    deps.Location.getCurrentPositionAsync.mockRejectedValue(new Error("Location provider is unavailable"));
    expect(await run.recordCurrentLocationPoint("fake-session", false)).toBe(false);
    expect(state.setLocationMessage).toHaveBeenLastCalledWith(deps.locationFixUnavailableMessage);
    deps.Location.hasServicesEnabledAsync.mockResolvedValue(false);
    expect(await run.recordCurrentLocationPoint("fake-session", false)).toBe(false);
    expect(state.setLocationMessage).toHaveBeenLastCalledWith(deps.locationIsOffMessage);
  });

  it("says so and does not start while Location is switched off in the phone", async () => {
    const { deps, state, run } = harness();
    deps.askToSwitchOnLocation.mockResolvedValue(false);
    await run.handleStartLocationProof();
    expect(deps.askToStayAwake).not.toHaveBeenCalled();
    expect(deps.startMobileTracking).not.toHaveBeenCalled();
    expect(state.setLocationMessage).toHaveBeenLastCalledWith(deps.locationIsOffMessage);
    expect(state.setIsLocationBusy).toHaveBeenLastCalledWith(false);
  });

  it("retains offline saving and pending counts for a still-authorized capture", async () => {
    const { deps, state, run } = harness();
    expect(await run.recordCurrentLocationPoint("fake-session")).toBe(true);
    expect(deps.saveBufferedLocationPoint).toHaveBeenCalledOnce();
    expect(state.setPendingOfflineCount).toHaveBeenCalledWith(1);
    expect(state.setLocationHealthStatus).toHaveBeenLastCalledWith("offline_saving");
    expect(state.setLocationMessage).toHaveBeenCalledWith("Location Saved Offline.");
  });

  it("does not publish a saved message or request another sync after cancellation during sync", async () => {
    const { deps, state, run } = harness();
    const entered = deferred();
    const held = deferred();
    deps.recordMobileLocationPoint.mockResolvedValue({ point_count: 1, tracking_health_status: "healthy" });
    deps.syncBufferedLocationPointsForWork.mockImplementation(async () => {
      entered.resolve();
      await held.promise;
    });
    const pending = run.recordCurrentLocationPoint("fake-session");
    await entered.promise;
    deps.locationCaptureGeneration.current += 1;
    for (const setter of Object.values(state)) setter.mockClear();
    held.resolve();
    expect(await pending).toBe(false);
    for (const setter of Object.values(state)) expect(setter).not.toHaveBeenCalled();
  });

  it("ignores a successful Start response received after a lifecycle cancellation", async () => {
    const { deps, state, run } = harness();
    const entered = deferred();
    const held = deferred();
    deps.startMobileTracking.mockImplementation(async () => {
      entered.resolve();
      await held.promise;
      return { tracking_session_id: "fake-session", status: "running" };
    });
    const pending = run.handleStartLocationProof();
    await entered.promise;
    deps.locationCaptureGeneration.current += 1;
    for (const setter of Object.values(state)) setter.mockClear();
    held.resolve();
    await pending;
    expect(deps.Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(state.setLocationStatus).not.toHaveBeenCalled();
    expect(state.setLocationSessionId).not.toHaveBeenCalled();
    expect(state.setLocationMessage).not.toHaveBeenCalled();
    expect(state.setIsLocationBusy).toHaveBeenLastCalledWith(false);
  });
});

describe("location after a break or a reported problem", () => {
  const askToStart = "Allow Location Proof, then choose Start Location Proof.";

  it.each(["take_break", "issue"])("goes on by itself when it was on before: %s", async (action) => {
    const { deps, state, run } = harness();
    await run.handleWorkAction(action);
    expect(deps.locationGoesOn.current).toBe(true);
    await run.handleWorkAction("resume");
    expect(deps.locationGoesOn.current).toBe(true);
    expect(state.setLocationMessage).not.toHaveBeenCalledWith(askToStart);
  });

  it("stays off when the driver had stopped it, and then the app asks him", async () => {
    const { deps, state, run } = harness({ locationStatus: "stopped" });
    await run.handleWorkAction("take_break");
    await run.handleWorkAction("resume");
    expect(deps.locationGoesOn.current).toBe(false);
    expect(state.setLocationMessage).toHaveBeenLastCalledWith(askToStart);
  });

  it("goes on after the app was closed during the break, but not when he stopped it then", async () => {
    for (const [onPhone, atServer, goesOn] of [["paused", "paused", true], ["stopped", "paused", false], ["paused", "stopped", false]] as const) {
      const { deps, run } = harness({ locationStatus: onPhone });
      deps.currentWork.mobile_tracking_status = atServer;
      await run.handleWorkAction("resume");
      expect(deps.locationGoesOn.current).toBe(goesOn);
    }
  });

  it("is over when the work ends", async () => {
    const { deps, run } = harness();
    deps.locationGoesOn.current = true;
    await run.handleWorkAction("end");
    expect(deps.locationGoesOn.current).toBe(false);
  });

  it("never starts the first time without the driver's agreement", async () => {
    const { deps, state, run } = harness({ locationUnderstanding: true, locationAgreement: false });
    await run.handleStartLocationProof();
    expect(deps.startMobileTracking).not.toHaveBeenCalled();
    expect(state.setLocationMessage).toHaveBeenLastCalledWith("Read and allow Location Proof first.");
    // After a break he has agreed already.
    await run.handleStartLocationProof(true);
    expect(deps.startMobileTracking).toHaveBeenCalledOnce();
  });
});

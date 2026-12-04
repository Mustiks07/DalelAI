// The jury protocol's free choice of a pair (UI test: the API client is a stub that ignores
// abort, so a late answer really arrives after the jury has moved to another pair).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, TrialResult } from "../../src/api/types";
import dataset from "../../public/examples/search-pairs.json";
import type { Dataset } from "../../src/lib/searchPairs";

const pending: { question: string; resolve: (t: TrialResult) => void }[] = [];
const health = { status: "ok", index_ready: true, model: { name: "test-model", ready: true }, snapshot: "436fbad" };
vi.mock("../../src/api/client", async (original) => ({
  ...(await original<typeof import("../../src/api/client")>()),
  api: {
    health: vi.fn(async () => health),
    search: vi.fn(async () => ({ mode: "C", items: [] })),
    trial: vi.fn((question: string) => new Promise<TrialResult>((resolve) => pending.push({ question, resolve }))),
  },
}));
const { api } = await import("../../src/api/client");
const run = await import("../../src/state/juryRun");

const data = dataset as unknown as Dataset;
const pair = (id: string) => data.pairs.find((p) => p.id === id)!;
const trial = (question: string): TrialResult => ({
  trial_id: "t-" + question.length, found: [], sent: [],
  generation: { model: "test-model", digest: "test-double-1", options: {} },
  answer: { question, mode: "C", status: "insufficient", answer: "Жоқ.", claims: [], retrieved: [], citations: [],
    abstain: true, latency_s: 0.1, llm_calls: 1, snapshot: "436fbad" } satisfies Answer,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  pending.length = 0;
  vi.mocked(api.trial).mockClear();
  run.stopJuryRun();
  run.juryRun.set(() => ({ ...run.juryRun.get(), requests: [] }));
  run.resetJuryRun();
  run.changeCase("D-057");
});

describe("free choice of a pair", () => {
  it("starts on the archived D-057 and never calls the model without the jury's click", async () => {
    expect(run.juryRun.get().case_id).toBe("D-057");
    run.changeCase("D-003");
    await run.checkSearch(data);
    expect(api.trial).not.toHaveBeenCalled();
    const report = run.juryReport();
    expect(report.selected_case).toBe("D-003");
    expect(report.answer.saved_answer).toBeNull();
    expect(report.recorded.case_id).toBe("D-057");
  });

  it("drops an answer that arrives after the jury switched to another pair", async () => {
    run.changeCase("D-003");
    const first = run.checkAnswer(data);
    await settle();
    expect(pending.map((p) => p.question)).toEqual([pair("D-003").noisy.question]);
    run.changeCase("D-019");
    pending[0]!.resolve(trial(pending[0]!.question)); // the stub ignores abort: the response still arrives
    await first;
    const state = run.juryRun.get();
    expect(state.case_id).toBe("D-019");
    expect(state.answer).toEqual({ state: "not_run" });
    expect(state.requests).toMatchObject([{ case_id: "D-003", action: "answer", outcome: "cancelled",
      cancel_reason: "case_changed", shown: false, late_result_dropped: true }]);

    run.changeAnswerSource("clean");
    const second = run.checkAnswer(data);
    await settle();
    pending[1]!.resolve(trial(pending[1]!.question));
    await second;
    const report = run.juryReport();
    const observed = report.answer.observation;
    if (observed.state !== "completed" || observed.result.outcome !== "response") throw Error("no answer");
    expect(observed.result.case_id).toBe("D-019");
    expect(observed.result.question).toBe(pair("D-019").clean.question);
    expect(observed.result.question_source).toBe("clean");
    expect(observed.result.question_echo_matches).toBe(true);
    expect(observed.run_id).toBe(report.case_requests[1]!.run_id);
    expect(report.case_requests[1]).toMatchObject({ case_id: "D-019", outcome: "completed", shown: true,
      shown_summary: { model: "test-model", digest: "test-double-1" } });
  });

  it("keeps a repeated answer apart from the earlier one", async () => {
    run.changeCase("D-019");
    for (let i = 0; i < 2; i++) {
      const p = run.checkAnswer(data);
      await settle();
      pending[i]!.resolve(trial(pending[i]!.question));
      await p;
    }
    const { requests, answer } = run.juryRun.get();
    expect(requests).toHaveLength(2);
    expect(new Set(requests.map((r) => r.run_id)).size).toBe(2);
    expect(answer.state === "completed" && answer.run_id).toBe(requests[1]!.run_id);
  });

  it("marks the wording: the dataset's noisy question, or the jury's own", async () => {
    run.changeCase("D-003");
    run.changeVariant("Сенімхат ең көп қанша мерзімге беріледі?");
    run.changeAnswerSource("variant");
    const p = run.checkAnswer(data);
    await settle();
    pending[0]!.resolve(trial(pending[0]!.question));
    await p;
    expect(run.juryReport().case_requests[0]!.questions).toEqual([
      { key: "answer", source: "jury_input", question: "Сенімхат ең көп қанша мерзімге беріледі?" }]);
    // A new wording takes the earlier variant's answer off the screen; the log keeps it.
    run.changeVariant("Басқа жазылу");
    expect(run.juryRun.get().answer).toEqual({ state: "not_run" });
    expect(run.juryRun.get().requests).toHaveLength(1);
  });

  it("D-057 keeps its archive: the saved answer is the recording, never a live request", () => {
    const report = run.juryReport();
    expect(report.answer.saved_answer).toEqual({ kind: "archived_model_response", source: "d057-abc-01/C.json", see: "recorded" });
    expect(report.recorded.kind).toBe("archived_model_response");
  });
});

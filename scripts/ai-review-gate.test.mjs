import assert from "node:assert/strict";
import test from "node:test";
import { evaluateReview, isAutoPublishCandidate, shouldPublishReviewCheck } from "./ai-review-gate.mjs";

const sha = "a".repeat(40);
const review = {
  commit_sha: sha,
  status: "completed",
  has_any_findings: false,
  has_unresolved_findings: false,
};
function summary(code_review = review) {
  return {
    user: { id: 199175422, type: "Bot" },
    performed_via_github_app: { id: 1144995 },
    body: "<!-- codex-review-state:v1 " + JSON.stringify({ code_review }) + " -->",
  };
}

test("accepts a no-findings review from the configured Codex App", () => {
  assert.equal(evaluateReview([summary()], sha), "passed");
});

test("rejects lookalikes and reviews with an unexpected origin", () => {
  assert.equal(evaluateReview([{ ...summary(), user: { id: 42, type: "Bot" } }], sha), "unverified");
  assert.equal(evaluateReview([{ ...summary(), performed_via_github_app: { id: 42 } }], sha), "unverified");
});

test("rejects old, incomplete, ambiguous and malformed results", () => {
  assert.equal(evaluateReview([summary()], "b".repeat(40)), "unverified");
  assert.equal(evaluateReview([summary({ ...review, status: "running" })], sha), "unverified");
  assert.equal(evaluateReview([summary(), summary()], sha), "unverified");
  assert.equal(evaluateReview([{ ...summary(), body: "<!-- codex-review-state:v1 { -->" }], sha), "unverified");
});

test("requires review when findings or inconsistent fields are present", () => {
  assert.equal(evaluateReview([summary({ ...review, has_any_findings: true })], sha), "requires_review");
  assert.equal(evaluateReview([summary({ ...review, has_unresolved_findings: null })], sha), "requires_review");
});

test("automatic publication is restricted to same-repo develop PRs reserved by the owner", () => {
  const candidate = {
    state: "open",
    draft: false,
    base: { ref: "develop" },
    head: { ref: "codex/docs-update", repo: { full_name: "Asami1011/ai-delivery-assistant" } },
    auto_merge: { enabled_by: { id: 67726524 } },
  };
  assert.equal(isAutoPublishCandidate(candidate), true);
  for (const rejected of [
    { base: { ref: "main" } },
    { head: { ref: "codex/docs-update", repo: { full_name: "outside/fork" } } },
    { head: { ...candidate.head, ref: "feature/normal" } },
    { auto_merge: null },
    { auto_merge: { enabled_by: { id: 42 } } },
    { state: "closed" },
    { draft: true },
  ]) {
    assert.equal(isAutoPublishCandidate({ ...candidate, ...rejected }), false);
  }
});

test("invalidates a prior success when review verification is lost", () => {
  assert.equal(shouldPublishReviewCheck("unverified", true), true);
  assert.equal(shouldPublishReviewCheck("unverified", false), false);
  assert.equal(shouldPublishReviewCheck("passed", true), false);
  assert.equal(shouldPublishReviewCheck("passed", false), true);
  assert.equal(shouldPublishReviewCheck("requires_review", true), true);
});

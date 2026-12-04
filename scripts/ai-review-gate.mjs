import { sign } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const repository = "Asami1011/ai-delivery-assistant";
const trustedReviewer = { userId: 199175422, appId: 1144995 };
const stateMarker = /<!-- codex-review-state:v1 ([^\r\n]+) -->/g;

export function evaluateReview(comments, sha) {
  const summaries = comments.filter((comment) =>
    comment.user?.id === trustedReviewer.userId &&
    comment.user?.type === "Bot" &&
    comment.performed_via_github_app?.id === trustedReviewer.appId &&
    comment.body?.includes("<!-- codex-review-state:"),
  );
  if (summaries.length !== 1) return "unverified";

  const markers = [...summaries[0].body.matchAll(stateMarker)];
  if (markers.length !== 1) return "unverified";

  let review;
  try {
    review = JSON.parse(markers[0][1]).code_review;
  } catch {
    return "unverified";
  }

  if (review?.commit_sha !== sha || review.status !== "completed") return "unverified";
  if (review.has_any_findings === false && review.has_unresolved_findings === false) {
    return "passed";
  }
  return "requires_review";
}

class GitHubResponseError extends Error {
  constructor(status) {
    super("GitHub API responded with HTTP " + status);
    this.status = status;
  }
}

async function github(path, token, options = {}) {
  const { method = "GET", body } = options;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch("https://api.github.com" + path, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new GitHubResponseError(response.status);
      return await response.json();
    } catch (error) {
      const transient = !(error instanceof GitHubResponseError) || error.status >= 500 ||
        error.status === 429;
      if (method !== "GET" || !transient || attempt === 2) throw error;
      await delay(1000 * 2 ** attempt);
    }
  }
}

function appJwt(appId, privateKey) {
  if (!/^[0-9]+$/.test(appId ?? "") || !privateKey) {
    throw new Error("GitHub App credentials are not configured.");
  }

  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = [encode({ alg: "RS256", typ: "JWT" }),
    encode({ iat: now - 60, exp: now + 480, iss: appId })].join(".");
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
}

async function issueComments(prUrl, token) {
  const comments = [];
  for (let page = 1; page <= 10; page++) {
    const result = await github(prUrl + "/comments?per_page=100&page=" + page, token);
    comments.push(...result);
    if (result.length < 100) return comments;
  }
  throw new Error("The review conversation exceeds the inspection limit.");
}

function assertEligible(pr, sha) {
  if (pr.state !== "open" || pr.draft || pr.base.ref !== "develop" ||
    pr.head.repo?.full_name !== repository || pr.head.sha !== sha) {
    throw new Error("Expected an open, ready, same-repository develop PR at the requested commit.");
  }
}

export function isAutoPublishCandidate(pr) {
  return pr.state === "open" && !pr.draft && pr.base.ref === "develop" &&
    pr.head.repo?.full_name === repository && pr.head.ref.startsWith("codex/") &&
    pr.auto_merge?.enabled_by?.id === 67726524;
}

export function shouldPublishReviewCheck(result, previousSuccess) {
  if (result === "unverified") return previousSuccess;
  if (result === "passed") return !previousSuccess;
  return true;
}

async function findPublishedCheck(base, sha, token, appId) {
  const checks = await github(base + "/commits/" + sha + "/check-runs?check_name=AI%20Review&filter=latest", token);
  return checks.check_runs.find((check) => check.app?.id === Number(appId) &&
    check.head_sha === sha && Number.isSafeInteger(check.id));
}

async function run() {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_NAME, GITHUB_TOKEN, PR_NUMBER, EXPECTED_SHA,
    PUBLISH, REVIEW_GATE_APP_ID, REVIEW_GATE_PRIVATE_KEY } = process.env;
  const automatic = GITHUB_EVENT_NAME === "issue_comment";

  if (GITHUB_REPOSITORY !== repository || GITHUB_REF !== "refs/heads/main" ||
    !GITHUB_TOKEN || !/^[1-9][0-9]*$/.test(PR_NUMBER ?? "")) {
    throw new Error("Run from trusted main with a pull request number and exact head SHA.");
  }

  const base = "/repos/" + repository;
  const prPath = base + "/pulls/" + PR_NUMBER;
  const pr = await github(prPath, GITHUB_TOKEN);
  if (automatic && !isAutoPublishCandidate(pr)) {
    console.log("Automatic publishing is not enabled for this pull request.");
    return;
  }

  const sha = automatic ? pr.head.sha : EXPECTED_SHA;
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new Error("Invalid pull request head SHA.");
  assertEligible(pr, sha);

  const comments = await issueComments(base + "/issues/" + PR_NUMBER, GITHUB_TOKEN);
  const result = evaluateReview(comments, sha);
  const previousCheck = PUBLISH === "true"
    ? await findPublishedCheck(base, sha, GITHUB_TOKEN, REVIEW_GATE_APP_ID) : undefined;
  if (automatic) {
    const previousSuccess = previousCheck?.status === "completed" && previousCheck.conclusion === "success";
    if (!shouldPublishReviewCheck(result, previousSuccess)) {
      console.log(result === "passed" ? "AI Review is already published for this commit."
        : "Waiting for a verified review of the current commit.");
      return;
    }
  }
  if (PUBLISH !== "true") {
    console.log("AI Review dry run: " + result);
    if (result !== "passed") process.exitCode = 1;
    return;
  }

  const jwt = appJwt(REVIEW_GATE_APP_ID, REVIEW_GATE_PRIVATE_KEY);
  const installation = await github(base + "/installation", jwt);
  const access = await github("/app/installations/" + installation.id + "/access_tokens", jwt, {
    method: "POST",
    body: { repositories: ["ai-delivery-assistant"], permissions: { checks: "write" } },
  });

  const current = await github(prPath, GITHUB_TOKEN);
  assertEligible(current, sha);
  if (automatic && !isAutoPublishCandidate(current)) {
    console.log("Automatic publishing is no longer enabled for this pull request.");
    return;
  }
  const latest = await issueComments(base + "/issues/" + PR_NUMBER, GITHUB_TOKEN);
  const latestResult = evaluateReview(latest, sha);
  const passed = result === "passed" && latestResult === "passed";
  const checkPath = base + "/check-runs" + (previousCheck ? "/" + previousCheck.id : "");
  await github(checkPath, access.token, {
    method: previousCheck ? "PATCH" : "POST",
    body: {
      name: "AI Review",
      ...(previousCheck ? {} : { head_sha: sha }),
      status: "completed",
      conclusion: passed ? "success" : "failure",
      output: {
        title: passed ? "Independent review verified" : "Independent review requires attention",
        summary: passed
          ? "The configured Codex App reported a completed review without findings for this commit."
          : "The current review could not be verified as complete and free of findings.",
      },
    },
  });
  console.log(passed ? "AI Review check passed." : "AI Review check requires attention.");
  if (!passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(error instanceof GitHubResponseError ? error.message : "AI Review could not complete safely.");
    process.exitCode = 1;
  });
}

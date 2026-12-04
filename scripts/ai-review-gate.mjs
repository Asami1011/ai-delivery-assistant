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

async function run() {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_TOKEN, PR_NUMBER, EXPECTED_SHA,
    PUBLISH, REVIEW_GATE_APP_ID, REVIEW_GATE_PRIVATE_KEY } = process.env;

  if (GITHUB_REPOSITORY !== repository || GITHUB_REF !== "refs/heads/main" ||
    !GITHUB_TOKEN || !/^[1-9][0-9]*$/.test(PR_NUMBER ?? "") ||
    !/^[0-9a-f]{40}$/.test(EXPECTED_SHA ?? "")) {
    throw new Error("Run from trusted main with a pull request number and exact head SHA.");
  }

  const base = "/repos/" + repository;
  const prPath = base + "/pulls/" + PR_NUMBER;
  assertEligible(await github(prPath, GITHUB_TOKEN), EXPECTED_SHA);

  const comments = await issueComments(base + "/issues/" + PR_NUMBER, GITHUB_TOKEN);
  const result = evaluateReview(comments, EXPECTED_SHA);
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

  assertEligible(await github(prPath, GITHUB_TOKEN), EXPECTED_SHA);
  const latest = await issueComments(base + "/issues/" + PR_NUMBER, GITHUB_TOKEN);
  const latestResult = evaluateReview(latest, EXPECTED_SHA);
  const passed = result === "passed" && latestResult === "passed";
  await github(base + "/check-runs", access.token, {
    method: "POST",
    body: {
      name: "AI Review",
      head_sha: EXPECTED_SHA,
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

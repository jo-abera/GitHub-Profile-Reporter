"use strict";

// Public GitHub API. No token is required for these read-only requests.
// Unauthenticated calls are limited to 60 per hour per IP address.
const GITHUB_API = "https://api.github.com";

// GitHub rejects requests that omit a User-Agent header.
const USER_AGENT = "GitHubProfileReporter";

/**
 * Thrown when GitHub responds with HTTP 404 for a username.
 * A custom class lets the caller recognize this case with instanceof
 * instead of comparing error message strings.
 */
class GitHubUserNotFoundError extends Error {
  constructor(username) {
    super(`GitHub user not found: ${username}`);
    this.name = "GitHubUserNotFoundError";
    this.username = username;
  }
}

/**
 * Thrown when GitHub refuses the request because the rate limit is used up.
 * This is still a completed HTTP response, so it must not be treated as a
 * network failure, and the request must not be retried in a loop.
 */
class GitHubRateLimitError extends Error {
  constructor() {
    super("GitHub rate limit reached. Try again later.");
    this.name = "GitHubRateLimitError";
  }
}

/**
 * Builds a profile report for one public GitHub user.
 * Each `new GitHubReporter(...)` creates a separate instance. The username
 * lives on that instance as this.username, so one reporter cannot change
 * the username or the report of another.
 */
class GitHubReporter {
  constructor(username) {
    this.username = username;
  }

  /**
   * Fetches the profile and the recent repositories, then returns a plain
   * report object. That object is data only. It is not a GitHubReporter.
   */
  async getReport() {
    const headers = {
      "User-Agent": USER_AGENT,
      Accept: "application/vnd.github+json",
    };

    // encodeURIComponent keeps an unexpected character in the username
    // from breaking the URL.
    const profileUrl = `${GITHUB_API}/users/${encodeURIComponent(this.username)}`;
    const reposUrl = `${profileUrl}/repos?per_page=10&sort=updated`;

    // These two endpoints do not need each other's results, so both requests
    // start together. Promise.all puts the responses back in this same order
    // even when one request finishes first.
    //
    // await fetch() gives the HTTP response (status and headers), not the
    // parsed body. A 404 still fulfills fetch(); it does not reject it.
    const [profileResponse, reposResponse] = await Promise.all([
      fetch(profileUrl, { headers }),
      fetch(reposUrl, { headers }),
    ]);

    throwIfRateLimited(profileResponse);
    throwIfRateLimited(reposResponse);

    if (profileResponse.status === 404 || reposResponse.status === 404) {
      throw new GitHubUserNotFoundError(this.username);
    }

    // response.ok is false for every status outside 200-299. Check it
    // before response.json(), or a failed request could be printed as a report.
    if (!profileResponse.ok || !reposResponse.ok) {
      const status = !profileResponse.ok ? profileResponse.status : reposResponse.status;
      throw new Error(`GitHub returned HTTP ${status} for ${this.username}.`);
    }

    // response.json() is a second promise. It reads the body and parses JSON.
    const profile = await profileResponse.json();
    const repositories = await reposResponse.json();

    if (!Array.isArray(repositories)) {
      throw new Error(`GitHub did not return a repository list for ${this.username}.`);
    }

    return this.buildReport(profile, repositories);
  }

  /**
   * Turns the GitHub payloads into the fields the report displays.
   * Counts here describe only the repositories in this response (at most 10),
   * which can be fewer than profile.public_repos.
   */
  buildReport(profile, repositories) {
    // map() runs this callback immediately, once per repository.
    // A missing language comes back as null, so the report uses a readable label.
    const shownRepositories = repositories.map((repo) => ({
      name: repo.name,
      language: repo.language || "No language listed",
      stars: repo.stargazers_count,
      url: repo.html_url,
    }));

    // reduce() walks the list and keeps a running total. The 0 is the starting sum.
    const totalStars = shownRepositories.reduce((sum, repo) => sum + repo.stars, 0);

    // let, because the variable is replaced when a repository has more stars.
    // The languages array itself is const: we push into it, we do not reassign it.
    let mostStarredRepository = null;
    const languages = [];

    // This forEach callback is synchronous. It runs now, during buildReport,
    // unlike a .then() callback, which runs later when a promise settles.
    shownRepositories.forEach((repo) => {
      if (mostStarredRepository === null || repo.stars > mostStarredRepository.stars) {
        mostStarredRepository = repo;
      }

      const languageIsNew = !languages.includes(repo.language);
      if (repo.language !== "No language listed" && languageIsNew) {
        languages.push(repo.language);
      }
    });

    // Copy the array before sorting so the recently-updated order above stays intact.
    // slice(0, 3) keeps at most three, including when fewer than three were returned.
    const topThree = [...shownRepositories]
      .sort((first, second) => second.stars - first.stars)
      .slice(0, 3);

    return {
      username: profile.login,
      name: profile.name || profile.login,
      bio: profile.bio || "No bio provided",
      followers: profile.followers,
      publicRepos: profile.public_repos,
      repositoriesShown: shownRepositories.length,
      repositories: shownRepositories,
      totalStars,
      mostStarred: mostStarredRepository ? mostStarredRepository.name : "None",
      languages,
      topThree,
    };
  }

  /**
   * Returns the report as text. Printing stays in the calling code so this
   * method can be reused without writing to the console itself.
   */
  formatReport(report) {
    const divider = "============================================";
    const thinDivider = "--------------------------------------------";
    const lines = [
      divider,
      "         GITHUB PROFILE REPORTER",
      divider,
      "",
      `Username: ${report.username}`,
      `Name: ${report.name}`,
      `Bio: ${report.bio}`,
      `Followers: ${report.followers}`,
      `Public repositories on GitHub: ${report.publicRepos}`,
      `Repositories shown: ${report.repositoriesShown}`,
      "The list below includes at most 10 recently updated public repositories.",
      "",
      "RECENTLY UPDATED REPOSITORIES",
      thinDivider,
      "",
    ];

    if (report.repositories.length === 0) {
      lines.push("No public repositories were returned.");
    } else {
      const nameWidth = report.repositories.reduce(
        (width, repo) => Math.max(width, repo.name.length),
        0
      );

      report.repositories.forEach((repo, index) => {
        const position = String(index + 1).padStart(2, " ");
        const name = repo.name.padEnd(nameWidth, " ");
        lines.push(`${position}. ${name} | ${repo.language} | ${formatStarCount(repo.stars)}`);
        lines.push(`    ${repo.url}`);
      });
    }

    lines.push("");
    lines.push(thinDivider);
    lines.push("");
    lines.push(`Total stars in shown repositories: ${report.totalStars}`);
    lines.push(`Most starred shown repository: ${report.mostStarred}`);

    if (report.languages.length === 0) {
      lines.push("Languages in shown repositories: None");
    } else {
      lines.push(`Languages in shown repositories: ${report.languages.join(", ")}`);
    }

    lines.push("");
    lines.push("TOP THREE AMONG THE REPOSITORIES SHOWN");
    lines.push("Ranked by stars in this response only, not the developer's full GitHub account.");

    if (report.topThree.length === 0) {
      lines.push("None");
    } else {
      report.topThree.forEach((repo, index) => {
        lines.push(`${index + 1}. ${repo.name} | ${formatStarCount(repo.stars)}`);
      });
    }

    return lines.join("\n");
  }
}

/**
 * GitHub signals a used-up limit with status 403 or 429 and
 * x-ratelimit-remaining set to 0. Both conditions are required.
 * headers.get() returns a string, so the comparison is "0", not the number 0.
 */
function throwIfRateLimited(response) {
  const remaining = response.headers.get("x-ratelimit-remaining");
  const statusIsLimited = response.status === 403 || response.status === 429;

  if (statusIsLimited && remaining === "0") {
    throw new GitHubRateLimitError();
  }
}

/**
 * A rejected fetch() means the request never completed. Node reports that
 * as a TypeError, often with a network code on error.cause.
 * An HTTP 404 or 403 is not this case: those requests did complete.
 */
function isNetworkFailure(error) {
  if (error instanceof TypeError) {
    return true;
  }

  const code = error && error.cause ? error.cause.code : undefined;
  const networkCodes = [
    "ENOTFOUND",
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
  ];

  return networkCodes.includes(code);
}

// One star reads better than "1 stars". Every other count keeps the plural.
function formatStarCount(stars) {
  if (stars === 1) {
    return "1 star";
  }

  return `${stars} stars`;
}

/**
 * Runs one reporter and always prints a closing line.
 * try handles the successful report. catch prints a useful message and
 * hides the stack trace. finally runs after both success and failure.
 *
 * The "Fetching..." line is printed before await, so it appears while the
 * request is still pending. await pauses this function without blocking
 * the rest of the program in a loop.
 */
async function runReportAttempt(reporter) {
  console.log(`Fetching public GitHub data for ${reporter.username}...`);
  console.log("");

  try {
    const report = await reporter.getReport();
    console.log(reporter.formatReport(report));
  } catch (error) {
    if (error instanceof GitHubUserNotFoundError || error instanceof GitHubRateLimitError) {
      console.log(error.message);
    } else if (isNetworkFailure(error)) {
      console.log("Could not reach GitHub. Check your connection.");
    } else {
      console.log(error.message || "The report could not be completed.");
    }
  } finally {
    console.log("");
    console.log("Report attempt finished.");
    console.log("");
  }
}

/**
 * Starts the program. The two reporters run one after another so the
 * reports stay in a fixed order. Each reporter still fetches its own
 * profile and repositories in parallel.
 *
 * process.argv[0] is node, argv[1] is this file, and argv[2] onward
 * are the usernames typed after `node main.js`.
 */
async function main() {
  const firstUsername = process.argv[2] || "Yohannes";
  const secondUsername = process.argv[3] || "Abel";

  const reporter1 = new GitHubReporter(firstUsername);
  const reporter2 = new GitHubReporter(secondUsername);

  await runReportAttempt(reporter1);
  await runReportAttempt(reporter2);
}

// A rejection that escapes main() would otherwise crash the process.
main().catch(() => {
  console.log("Could not reach GitHub. Check your connection.");
});

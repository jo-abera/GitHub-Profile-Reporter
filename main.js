"use strict";

const GITHUB_API = "https://api.github.com";
const USER_AGENT = "GitHubProfileReporter";

class GitHubUserNotFoundError extends Error {
  constructor(username) {
    super(`GitHub user not found: ${username}`);
    this.name = "GitHubUserNotFoundError";
    this.username = username;
  }
}

class GitHubRateLimitError extends Error {
  constructor() {
    super("GitHub rate limit reached. Try again later.");
    this.name = "GitHubRateLimitError";
  }
}

class GitHubReporter {
  constructor(username) {
    this.username = username;
  }

  async getReport() {
    const headers = {
      "User-Agent": USER_AGENT,
      Accept: "application/vnd.github+json",
    };

    const profileUrl = `${GITHUB_API}/users/${encodeURIComponent(this.username)}`;
    const reposUrl = `${profileUrl}/repos?per_page=10&sort=updated`;

    // The profile and repository endpoints do not depend on each other,
    // so both requests start together. Promise.all keeps the result order
    // aligned with this array even if one response arrives first.
    // fetch() fulfills for an HTTP error such as 404. response.ok is checked
    // below before either body is read with response.json().
    const [profileResponse, reposResponse] = await Promise.all([
      fetch(profileUrl, { headers }),
      fetch(reposUrl, { headers }),
    ]);

    throwIfRateLimited(profileResponse);
    throwIfRateLimited(reposResponse);

    if (profileResponse.status === 404 || reposResponse.status === 404) {
      throw new GitHubUserNotFoundError(this.username);
    }

    if (!profileResponse.ok || !reposResponse.ok) {
      const status = !profileResponse.ok ? profileResponse.status : reposResponse.status;
      throw new Error(`GitHub returned HTTP ${status} for ${this.username}.`);
    }

    const profile = await profileResponse.json();
    const repositories = await reposResponse.json();

    if (!Array.isArray(repositories)) {
      throw new Error(`GitHub did not return a repository list for ${this.username}.`);
    }

    return this.buildReport(profile, repositories);
  }

  buildReport(profile, repositories) {
    const shownRepositories = repositories.map((repo) => ({
      name: repo.name,
      language: repo.language || "No language listed",
      stars: repo.stargazers_count,
      url: repo.html_url,
    }));

    const totalStars = shownRepositories.reduce((sum, repo) => sum + repo.stars, 0);

    let mostStarredRepository = null;
    const languages = [];

    shownRepositories.forEach((repo) => {
      if (mostStarredRepository === null || repo.stars > mostStarredRepository.stars) {
        mostStarredRepository = repo;
      }

      const languageIsNew = !languages.includes(repo.language);
      if (repo.language !== "No language listed" && languageIsNew) {
        languages.push(repo.language);
      }
    });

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

function throwIfRateLimited(response) {
  const remaining = response.headers.get("x-ratelimit-remaining");
  const statusIsLimited = response.status === 403 || response.status === 429;

  if (statusIsLimited && remaining === "0") {
    throw new GitHubRateLimitError();
  }
}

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

function formatStarCount(stars) {
  if (stars === 1) {
    return "1 star";
  }

  return `${stars} stars`;
}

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

async function main() {
  const firstUsername = process.argv[2] || "Yohannes";
  const secondUsername = process.argv[3] || "Abel";

  const reporter1 = new GitHubReporter(firstUsername);
  const reporter2 = new GitHubReporter(secondUsername);

  await runReportAttempt(reporter1);
  await runReportAttempt(reporter2);
}

main().catch(() => {
  console.log("Could not reach GitHub. Check your connection.");
});

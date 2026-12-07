# GitHub Profile Reporter

## About the Project

This console program builds a short activity report for two public GitHub developers. Each developer is handled by a separate `GitHubReporter` instance. The instance fetches that person's public profile and up to ten recently updated public repositories, then summarizes names, languages, and star counts.

The program reads live data from these GitHub REST endpoints:

- `GET https://api.github.com/users/USERNAME`
- `GET https://api.github.com/users/USERNAME/repos?per_page=10&sort=updated`

Both requests send a `User-Agent` header. They do not send an access token. The two reporters run one after another, so the reports stay in order. Inside each reporter, the profile request and the repository request run at the same time with `Promise.all()`.

Star totals, the repository count, and the most-starred repository describe only the repositories returned by that request. A developer can own more public repositories than the ten shown here. The report prints both numbers: `public_repos` from the profile, and the count of repositories in the current response.

## Features

- Reports on two public GitHub users.
- Lists recently updated public repositories.
- Summarizes repository star counts.
- Handles missing users, rate limits, and network errors.
- Accepts the two usernames as command-line arguments.
- Shows each repository's `html_url`.
- Lists the unique languages in the returned repositories.
- Lists the top three returned repositories by stars.

## Technologies Used

- JavaScript
- Node.js 22 or later
- GitHub REST API

## Week 2 Concepts Demonstrated

### Promises

`fetch()` returns a promise for an HTTP response. `response.json()` returns another promise for the parsed body. `getReport()` returns a promise for the finished report object.

In one report attempt:

- **Pending:** the `fetch()` promise is pending while GitHub has not answered. The `Promise.all()` promise stays pending until both requests settle. The `getReport()` promise stays pending until the report object is ready or an error is thrown.
- **Fulfilled:** `fetch()` fulfills with a `Response`. `response.json()` fulfills with the profile object or the repository array. `getReport()` fulfills with the plain report object.
- **Rejected:** `fetch()` rejects when the request cannot reach GitHub. `Promise.all()` rejects if either `fetch()` rejects. `getReport()` also rejects when it throws `GitHubUserNotFoundError` or `GitHubRateLimitError`.

An HTTP 404 does not reject `fetch()`. GitHub answered, and the response status is how the program detects a missing user.

The program can print `Fetching public GitHub data for ...` before a response arrives because `console.log()` runs immediately on the call stack. `await` then pauses `runReportAttempt` and gives control back to the event loop. The event loop continues other work and resumes the function when the network promise settles. The program does not sit in a blocking loop while it waits.

### async/await

`getReport()` is an `async` method. `runReportAttempt()` uses `await reporter.getReport()` so the formatted report is printed only after that user's data arrives. The calling code uses `async/await`. The `.then()` example further down is an alternative illustration, and the program does not call it.

### Promise.all()

The profile endpoint and the repository endpoint do not need each other's results. `getReport()` starts both `fetch()` calls inside one `Promise.all()`.

The result order stays stable when the requests finish at different times because `Promise.all()` places results in the same order as the promises it received. The profile response is always the first element and the repository response is always the second, even if the repository response arrives first.

### try / catch / finally / throw / response.ok

`runReportAttempt()` is the calling boundary:

- `try` waits for the report and prints `formatReport()`'s returned text.
- `catch` prints a specific message for a missing user, a rate limit, or a network failure. It does not print a stack trace.
- `finally` prints `Report attempt finished.` after every attempt, whether the attempt succeeds or fails.
- `getReport()` uses `throw` for a missing user and for a rate limit.
- Both responses are checked with `response.ok`, and with their status codes, before `response.json()` reads the body.

The three failures are different:

- **404:** GitHub was reached and reported that the username does not exist. `fetch()` fulfills. The program throws `GitHubUserNotFoundError` and prints `GitHub user not found: USERNAME`.
- **Rate limit:** GitHub was reached and refused the request. The status is `403` or `429`, and `x-ratelimit-remaining` is `0`. The program throws `GitHubRateLimitError`, prints `GitHub rate limit reached. Try again later.`, and does not retry.
- **Network failure:** `fetch()` rejects, often with a `TypeError`, because the request never completed. The program prints `Could not reach GitHub. Check your connection.`

### A custom error class

`GitHubUserNotFoundError` extends `Error`. A 404 throws that class so the `catch` block can recognize a missing user with `instanceof` and print the username stored on the error.

`GitHubRateLimitError` is a second error class used for the same reason: the `catch` block needs to tell a rate-limit response apart from a connection failure. A rate-limit response is still a completed HTTP response, so it is not treated as a rejected `fetch()`.

### A class with two separate instances

`GitHubReporter` has a constructor, the instance property `this.username`, and the methods `getReport()`, `buildReport()`, and `formatReport()`. `main()` creates two instances:

```javascript
const reporter1 = new GitHubReporter(firstUsername);
const reporter2 = new GitHubReporter(secondUsername);
```

`this.username` is stored on the object that `new` just created. `reporter1.username` is the first developer. `reporter2.username` is the second developer. Assigning a different username on one instance leaves the other instance unchanged.

`reporter1` and `reporter2` are `GitHubReporter` instances, so they have the class methods. The value returned by `getReport()`, and the objects parsed from GitHub, are ordinary JavaScript objects. They hold data such as `login`, `bio`, and `stargazers_count`. They are not `GitHubReporter` instances, and they do not have `getReport()` or `formatReport()`.

### Alternative promise chain

The running program uses `async/await`. The same calling flow can be written with a promise chain. This example is documentation only. Running it would call the API, so it is not part of `main.js`.

```javascript
reporter.getReport()
  .then((report) => {
    console.log(reporter.formatReport(report));
  })
  .catch((error) => {
    if (error instanceof GitHubUserNotFoundError || error instanceof GitHubRateLimitError) {
      console.log(error.message);
    } else {
      console.log("Could not reach GitHub. Check your connection.");
    }
  })
  .finally(() => {
    console.log("Report attempt finished.");
  });
```

`.then()` receives the report when `getReport()` fulfills. `.catch()` receives the error when that promise rejects. `.finally()` runs after either outcome, which is the same role as the `finally` block in `runReportAttempt()`.

## Questions

1. Why can the profile and repository requests run in parallel?

   The username is enough to build both URLs. The profile request does not use the repository list, and the repository request does not use the profile fields. `Promise.all()` can start both `fetch()` calls immediately.

2. Why do you await `response.json()` after awaiting `fetch()`?

   `await fetch()` produces the response object, including the status and headers. The body is not parsed yet. `await response.json()` reads that body and fulfills with a JavaScript object or array. The program does this only after `response.ok` is true, so a 404 or a rate-limit response is never formatted as a successful report.

3. How does an HTTP 404 differ from a rejected `fetch()` request?

   A 404 is a completed response. The promise from `fetch()` is fulfilled, `response.ok` is false, and the status is 404. A rejected `fetch()` means the HTTP conversation did not finish, which is how this program recognizes a network failure.

4. What does `this.username` refer to for each reporter instance?

   It refers to the username saved on that instance by the constructor. Each `GitHubReporter` object has its own `username` property. `getReport()` uses `this.username`, so each report follows the developer that belongs to that object.

5. Which callbacks appear in your program, and when do they run?

   `buildReport()` passes callbacks to `map()`, `reduce()`, and `forEach()`. `map()` copies the fields the report needs. `reduce()` adds the star counts. `forEach()` finds the most-starred returned repository and collects unique languages. `formatReport()` uses `forEach()` again to turn each repository into a line of text, and `reduce()` to measure the longest name.

   Those callbacks run immediately, once per array element, while the array method is executing. They finish before the next line of `buildReport()` or `formatReport()` continues.

   That is different from an asynchronous callback. The function passed to `.then()` in the example above would not run when `.then()` is called. It would run later, after `getReport()` fulfills.

## Week 1 Concepts Demonstrated

The report path uses `const` for values that are not reassigned and `let` for `mostStarredRepository`, which changes as `forEach()` scans the list. Functions such as `formatStarCount()` and `runReportAttempt()` keep the request, summary, and output steps separate. Template literals build the URLs and the report lines. `if` statements fill in a missing name, bio, or language, and they choose the error message. The report itself is an object, and the repository list is an array processed with `map()`, `reduce()`, and `forEach()`.

## Extra Challenges

Command-line arguments, repository links, unique languages, and a top-three list are included. The top-three heading states that the ranking uses only the repositories in the current response.

The two reporters are sequential so their output stays in the chosen order. Inside one reporter the two requests are parallel. A sequential version of `getReport()` would `await` the profile fetch and only then start the repository fetch, so the wait would be the two request times added together. With `Promise.all()`, the wait is about as long as the slower of the two requests. This README does not claim a measured number of milliseconds saved.

## How to Run

1. Install Node.js 22 or later and connect to the internet.
2. Clone or download this repository.
3. From the project folder, run:

   ```bash
   node main.js
   ```

   That uses the default usernames, `Yohannes` and `Abel`.

4. To choose two other public usernames, pass them in order:

   ```bash
   node main.js USERNAME_ONE USERNAME_TWO
   ```

   You can also change the defaults in `main()` inside `main.js`:

   ```javascript
   const firstUsername = process.argv[2] || "Yohannes";
   const secondUsername = process.argv[3] || "Abel";
   ```

The counts below came from a live run. GitHub activity changes, so a later run can show different followers, stars, and repositories.

## Sample Output

Successful run for the first default user:

```text
Fetching public GitHub data for Yohannes...

============================================
         GITHUB PROFILE REPORTER
============================================

Username: yohannes
Name: Yohannes Abera
Bio: ⌘, ☕, >_
Followers: 16
Public repositories on GitHub: 102
Repositories shown: 10
The list below includes at most 10 recently updated public repositories.

RECENTLY UPDATED REPOSITORIES
--------------------------------------------

 1. Thoughtless                  | Swift | 28 stars
    https://github.com/yohannes/Thoughtless
 2. yohannes                     | No language listed | 0 stars
    https://github.com/yohannes/yohannes
 3. kickstart.nvim               | Lua | 0 stars
    https://github.com/yohannes/kickstart.nvim
 4. academic-kickstart           | TeX | 0 stars
    https://github.com/yohannes/academic-kickstart
 5. GrokkingAlgorithmsSolution   | Swift | 1 star
    https://github.com/yohannes/GrokkingAlgorithmsSolution
 6. docs                         | JavaScript | 0 stars
    https://github.com/yohannes/docs
 7. mkdocs                       | No language listed | 0 stars
    https://github.com/yohannes/mkdocs
 8. iOSDevelopmentLearningTracks | No language listed | 4 stars
    https://github.com/yohannes/iOSDevelopmentLearningTracks
 9. til                          | No language listed | 0 stars
    https://github.com/yohannes/til
10. dotfiles_                    | No language listed | 0 stars
    https://github.com/yohannes/dotfiles_

--------------------------------------------

Total stars in shown repositories: 33
Most starred shown repository: Thoughtless
Languages in shown repositories: Swift, Lua, TeX, JavaScript

TOP THREE AMONG THE REPOSITORIES SHOWN
Ranked by stars in this response only, not the developer's full GitHub account.
1. Thoughtless | 28 stars
2. iOSDevelopmentLearningTracks | 4 stars
3. GrokkingAlgorithmsSolution | 1 star

Report attempt finished.
```

The same command then prints a second report for `Abel`. On this run, GitHub had no display name for that account, so the report used the login `abel`. All 10 public repositories were shown, with 9 stars among them. The most-starred repository among those 10 was `gofilter`.

Missing user, from `node main.js made-up-user-123456 still-not-a-real-user-987654`:

```text
Fetching public GitHub data for made-up-user-123456...

GitHub user not found: made-up-user-123456

Report attempt finished.
```

When the rate limit is reached, the attempt prints `GitHub rate limit reached. Try again later.` When the network request fails, the attempt prints `Could not reach GitHub. Check your connection.` Neither failure prints a success report.

## Author

Yohannes Abera

## Project Context

BeXpert — Week 2 Asynchronous JavaScript Fundamentals

import { Effect } from "effect";
import { errorMessage, failure, type Failure } from "../../shared/failure";
import type { NotebookGet } from "./fetch-notebook";

const ORIGIN = "https://read.amazon.co.jp";
// Amazon serves the notebook to browsers; send a browser's User-Agent rather than Bun's default.
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type NotebookRequestError = Failure<"NotebookRequestError">;
const requestError = failure("NotebookRequestError");

/** Amazon redirected to its sign-in page: the session in AMAZON_COOKIE is no longer valid. */
export type SessionExpired = Failure<"SessionExpired">;
const sessionExpired = failure("SessionExpired");

/**
 * GETs notebook pages with the browser session cookie, waiting `intervalMs` before each request
 * so a full sync does not hammer Amazon.
 */
export const notebookHttpGet =
  (cookie: string, intervalMs = 1000): NotebookGet =>
  (path) =>
    Effect.gen(function* () {
      yield* Effect.sleep(intervalMs);
      const failed = (thrown: unknown) => requestError(`Kindle notebook: ${path} failed: ${errorMessage(thrown)}`);
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(`${ORIGIN}${path}`, {
            headers: { cookie, "user-agent": USER_AGENT },
            // Without a valid session Amazon redirects to its sign-in page instead of serving the notebook.
            redirect: "manual",
          }),
        catch: failed,
      });
      if (response.status >= 300 && response.status < 400) {
        return yield* Effect.fail(
          sessionExpired(
            `Kindle notebook: ${path} redirected (HTTP ${response.status}); AMAZON_COOKIE has probably expired`,
          ),
        );
      }
      if (!response.ok) {
        return yield* Effect.fail(requestError(`Kindle notebook: ${path} returned HTTP ${response.status}`));
      }
      return yield* Effect.tryPromise({ try: () => response.text(), catch: failed });
    });

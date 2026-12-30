import { unstable_rethrow } from "next/navigation";

export const CONNECTION_LOST = "The connection dropped, so this may not have gone through. Check your signal and try again.";

/**
 * Runs a server action from the browser. If the connection drops, the answer
 * is a normal `{ error }`; uncaught, it replaces the whole page with the error
 * screen. Redirects still go through.
 */
export async function trySave<T>(action: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await action();
  } catch (e) {
    unstable_rethrow(e);
    console.error(e);
    return { error: CONNECTION_LOST };
  }
}

const fallbackMessage =
  "Niestety, coś poszło nie tak. Skontaktuj się z Konradem lub Kamilem.";

const minifiedReactError = /^Minified React error #\d+\b/u;
const hiddenServerError =
  "An error occurred in the Server Components render. The specific message is omitted in production builds";

export function showActionError(error: unknown): void {
  const message = error instanceof Error ? error.message.trim() : "";
  const useFallback =
    message === "" ||
    minifiedReactError.test(message) ||
    message.startsWith(hiddenServerError);

  // Use the browser's acknowledgment dialog even when the action ran in a modal.
  // eslint-disable-next-line no-alert
  window.alert(useFallback ? fallbackMessage : message);
}
